-- A withdrawal screenshot posted in the Telegram group with a request for "withdraw success" (owner 2026-12-31: everyone
-- in the group is staff, they use it to check the withdrawal system) is approved on the site by Admin Hub.
--
-- The bot keeps every group post as a claim (113). When a post's own words ask for success ("withdraw success",
-- "Successful kore den", "সফল") and the post shows a site withdrawal reference ("Ref: WD-635289", in the screenshot or
-- the text), each reference is queued here and sent to Admin Hub's /api/public/withdraw-approve (same address and token
-- as hub_push, migration 039, with the path swapped). The Hub approves the still-pending withdrawal through the site's
-- own approve_transaction. When the Hub says approved, or that it was already completed, the post gets a 👍.
-- Nothing about deposits, payments, payouts or the claim's matching changes.

create table if not exists public.tg_withdraw_requests (
  id uuid primary key default gen_random_uuid(),
  claim_id uuid not null references public.telegram_claims(id),
  wd_ref text not null check (wd_ref ~ '^WD-[0-9]{4,10}$'),
  status text not null default 'queued' check (status in ('queued','sent','approved','not_pending','not_found','failed')),
  result text,
  site text,
  amount numeric,
  net_id bigint,
  tries int not null default 0,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  done_at timestamptz,
  unique (claim_id, wd_ref)
);
alter table public.tg_withdraw_requests enable row level security;
create policy tg_withdraw_requests_read on public.tg_withdraw_requests for select to authenticated using (public.is_admin());
grant select on public.tg_withdraw_requests to authenticated;

-- The references a post shows, when its words ask for success. Pure.
create or replace function public.tg_withdraw_refs(p_text text, p_ocr text) returns text[]
language sql immutable set search_path = public as $$
  select case when coalesce(p_text, '') ~* '(success|সফল)' then
    array(select distinct 'WD-' || m[1]
            from regexp_matches(upper(coalesce(p_text, '') || ' ' || coalesce(p_ocr, '')), 'WD\s*-?\s*([0-9]{4,10})(?![0-9])', 'g') m
           limit 10)
  else '{}'::text[] end
$$;

-- Admin Hub's address for this, from hub_push (the token is private and stays in the database).
create or replace function public.tg_withdraw_url() returns text
language sql stable security definer set search_path = public as $$
  select replace(url, '/api/public/payment-received', '/api/public/withdraw-approve')
    from public.hub_push where enabled and url like '%/api/public/payment-received%' limit 1
$$;
revoke all on function public.tg_withdraw_url() from public, anon, authenticated;

-- Sends every queued reference (3 tries each) and reads the Hub's answers. Run by the trigger and every minute.
create or replace function public.tg_withdraw_tick() returns void
language plpgsql security definer set search_path = public as $$
declare
  r record;
  resp record;
  res jsonb;
  word text;
  u text := public.tg_withdraw_url();
  refs text[];
  nid bigint;
begin
  -- 1) answers
  for r in select * from public.tg_withdraw_requests where status = 'sent' and net_id is not null for update skip locked loop
    select status_code, content into resp from net._http_response where id = r.net_id;
    if not found then
      if r.sent_at < now() - interval '3 minutes' then
        update public.tg_withdraw_requests set status = case when tries >= 3 then 'failed' else 'queued' end,
               result = 'no answer from Admin Hub', net_id = null, done_at = case when tries >= 3 then now() end where id = r.id;
      end if;
      continue;
    end if;
    res := null;
    begin res := resp.content::jsonb -> 'results' -> r.wd_ref; exception when others then res := null; end;
    if resp.status_code <> 200 or res is null then
      update public.tg_withdraw_requests set status = case when tries >= 3 then 'failed' else 'queued' end,
             result = 'Admin Hub answered ' || coalesce(resp.status_code::text, '?') || ': ' || left(coalesce(resp.content, ''), 120),
             net_id = null, done_at = case when tries >= 3 then now() end where id = r.id;
      continue;
    end if;
    word := coalesce(res->>'result', '');
    update public.tg_withdraw_requests
       set status = case when word = 'approved' then 'approved' when word = 'not_found' then 'not_found'
                         when word like 'failed%' then 'failed' else 'not_pending' end,
           result = word, site = res->>'site', amount = nullif(res->>'amount', '')::numeric, done_at = now()
     where id = r.id;
    if word in ('approved', 'completed') then
      update public.telegram_claims set react_kind = 'up', react_pending = true, reacted_at = null
       where id = r.claim_id and not (react_kind = 'up' and reacted_at is not null);
    end if;
  end loop;

  -- 2) send what waits, one call for all of it
  if u is null then return; end if;
  select array_agg(distinct wd_ref) into refs from public.tg_withdraw_requests where status = 'queued' and tries < 3;
  if refs is null then return; end if;
  select net.http_post(url := u, headers := '{"content-type":"application/json"}'::jsonb,
                       body := jsonb_build_object('refs', to_jsonb(refs[1:10]))) into nid;
  update public.tg_withdraw_requests set status = 'sent', net_id = nid, sent_at = now(), tries = tries + 1
   where status = 'queued' and tries < 3 and wd_ref = any (refs[1:10]);
end $$;
revoke all on function public.tg_withdraw_tick() from public, anon, authenticated;

-- A post (when it is kept, and again when its screenshot has been read).
create or replace function public.tg_withdraw_follow() returns trigger
language plpgsql security definer set search_path = public as $$
declare refs text[];
begin
  begin
    if new.part = 0 then
      refs := public.tg_withdraw_refs(new.text, new.ocr_text);
      if cardinality(refs) > 0 then
        insert into public.tg_withdraw_requests (claim_id, wd_ref)
        select new.id, x from unnest(refs) x on conflict (claim_id, wd_ref) do nothing;
        if found then perform public.tg_withdraw_tick(); end if;
      end if;
    end if;
  exception when others then
    raise warning 'tg_withdraw_follow: %', sqlerrm;
  end;
  return new;
end $$;

create trigger telegram_claims_withdraw after insert or update of text, ocr_text on public.telegram_claims
  for each row execute function public.tg_withdraw_follow();

select cron.schedule('paytrace-telegram-withdraw', '* * * * *',
  $$select public.tg_withdraw_tick() where exists (select 1 from public.tg_withdraw_requests where status in ('queued','sent'))$$);
