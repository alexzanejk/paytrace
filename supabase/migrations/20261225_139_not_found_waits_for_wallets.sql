-- 139: "payment not received" only once every agent wallet of that kind has caught up past the post.
-- Why (owner 2026-12-24, DLO9B7YLID): a real Tk 4,144 Cash Out into rubel's bKash agent wallet came with NO SMS,
-- and the agent transaction list only had it 78 minutes later; the bot answered "not received" after its usual
-- 20 minutes and took it back when the list caught up. Rubel's number is often hours late on the list (20 times
-- over 20 minutes in 7 days, once 12.6 hours), and all 5 wrong replies of that week were his.
-- New rule: every agent wallet of that kind that was in use (an SMS or a list entry in the 3 days before the post)
-- must show something that happened AFTER the post (an SMS from its phone, or an entry of its number on the list)
-- before the bot may say "not received". A wallet that lags or misses SMS therefore holds the reply back.
-- Cost, told to the owner: a fake TrxID is answered only once every busy wallet has moved again (a quiet wallet can
-- delay it for hours; posts older than 24 h are never answered, as before). The rest of 127/128 is unchanged:
-- this is the live tg_not_found_due (md5 84e74e42...) with one new check.

create or replace function public.tg_wallet_moved(p_device uuid, p_number text, p_provider text,
                                                  p_from timestamptz, p_to timestamptz)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.payments p
                  where p.device_id = p_device and p.provider = p_provider
                    and coalesce(p.review_reason, '') <> 'not_ours'
                    and coalesce(p.occurred_at, p.received_at) > p_from
                    and coalesce(p.occurred_at, p.received_at) <= p_to)
      or (p_number is not null and exists (
           select 1 from public.agent_entries e
            where e.agent_number = p_number and e.provider = p_provider and not e.deleted
              and coalesce(e.occurred_at, e.observed_at) > p_from
              and coalesce(e.occurred_at, e.observed_at) <= p_to))
$$;
revoke all on function public.tg_wallet_moved(uuid, text, text, timestamptz, timestamptz) from public, anon, authenticated;

create or replace function public.tg_not_found_due()
 returns table(claim_id uuid, trx text)
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
declare s public.telegram_settings; r record; t text; prov text;
begin
  select * into s from public.telegram_settings ts where ts.id limit 1;
  if s.id is null or not coalesce(s.not_found_reply, true) then return; end if;
  for r in
    select c.id, c.tg_user_id, c.candidates, c.sent_at from public.telegram_claims c
     where c.status = 'unmatched'
       and (c.kind = 'text' or c.ocr_status = 'done')
       and c.sent_at <= now() - make_interval(mins => coalesce(s.not_found_wait_min, 20))
       and c.sent_at >= now() - interval '24 hours'
       and not c.nf_pending and c.nf_sent_at is null and c.nf_message_id is null and c.nf_tries < 3
       -- the TrxID test first, so plain chat never fills the 50 (a busy group writes 300 posts a day)
       and public.tg_clean_trx(c.candidates, c.tg_user_id) is not null
     order by c.sent_at
     limit 50
  loop
    t := public.tg_clean_trx(r.candidates, r.tg_user_id);
    if t is null then continue; end if;
    prov := case when left(t, 2) in (select public.tg_trx_prefixes('bkash')) then 'bkash' else 'nagad' end;
    -- one reply per person + TrxID per day (a reposted fake gets one answer)
    if exists (select 1 from public.telegram_claims c2 where c2.tg_user_id = r.tg_user_id and c2.nf_trx = t
                  and (c2.nf_pending or c2.nf_sent_at > now() - interval '24 hours')) then continue; end if;
    -- nothing anywhere knows it
    if exists (select 1 from public.payments p where upper(p.trx_id) = t) then continue; end if;
    if exists (select 1 from public.app_rows a where upper(a.trx_id) = t) then continue; end if;
    if exists (select 1 from public.orders o where upper(o.claimed_trx_id) = t) then continue; end if;
    if exists (select 1 from public.tg_find_payment(array[t])) then continue; end if;
    if public.tg_trx_near(t) then continue; end if;
    -- the wallets of that kind were listening
    if not exists (select 1 from public.devices d where d.status = 'approved' and d.last_seen_at > now() - interval '3 minutes'
                      and exists (select 1 from jsonb_array_elements(coalesce(d.info->'wallets', '[]'::jsonb)) w
                                   where w->>'provider' = prov and coalesce(w->>'kind', 'agent') = 'agent')) then continue; end if;
    if not exists (select 1 from public.payments p where p.provider = prov and p.received_at > now() - interval '6 hours') then continue; end if;
    -- (139) every agent wallet of that kind that was in use has caught up past the post
    if exists (select 1 from public.devices d
                cross join lateral jsonb_array_elements(coalesce(d.info->'wallets', '[]'::jsonb)) w
                where d.status = 'approved' and d.last_seen_at > now() - interval '24 hours'
                  and w->>'provider' = prov and coalesce(w->>'kind', 'agent') = 'agent'
                  and public.tg_wallet_moved(d.id, w->>'number', prov, r.sent_at - interval '3 days', r.sent_at)
                  and not public.tg_wallet_moved(d.id, w->>'number', prov, r.sent_at, now())) then continue; end if;
    claim_id := r.id; trx := t; return next;
  end loop;
end $function$;
