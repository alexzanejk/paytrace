-- 137: a screenshot misread by two characters is still found in the agent list, and the bot never says
-- "payment not received" about money the agent list shows.
--
-- Why (owner 2026-12-20, @Dadabhai2026's 6:50 PM post): DLK35EH9K3 (Tk 4,366, rubel's bKash agent wallet, 6:46 PM) came
-- with NO SMS; only the agent transaction list had it. The OCR read the photo as "DLK3SEHOKS" (two characters off after
-- the look-alike folding), so 133's step 3 (exact after folding) did not match it, and 127's "not received" rule, which
-- only compared against SMS payments, put a 👎 on the post and replied "payment not received" at 7:16 PM.
--
-- 1. tg_trx_near also counts the agent list (paid entries of the last 30 days), so a word within two misread characters
--    of a listed TrxID is never answered "not received".
-- 2. agent_near_posts(): a post (last 7 days, unmatched/review, the post's own row) whose read word is within TWO
--    folded characters of a listed paid Cash Out of the same length and same first two characters, paid between 6 hours
--    before the post and 5 minutes after it, where exactly ONE listed TrxID fits across all of that post's words, gets
--    the payment made from the entry (if no SMS brought it) and the real TrxID added to its reading, then is judged again
--    like any post (👍, @username, Payout; or duplicate/conflict; the "not received" reply is taken back by the judge).
--    Run from agent_act every minute, after step 3.
-- Checked on the last 7 days before applying: 4 posts fit, each posted 4-11 minutes after its payment, each with one fit.

create or replace function public.tg_trx_near(p_trx text)
 returns boolean
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  with w as (select translate(upper(p_trx), 'OILSBZG', '0115826') as f),
  known as (
    select translate(upper(p.trx_id), 'OILSBZG', '0115826') as f, length(p.trx_id) as n from public.payments p
     where p.received_at > now() - interval '30 days'
       and p.txn_type in ('cash_out', 'send_money_received', 'payment_received')
       and length(p.trx_id) between length(p_trx) - 1 and length(p_trx)
    union all
    -- 137: the agent transaction list knows payments that never came by SMS
    select translate(upper(e.transaction_id), 'OILSBZG', '0115826'), length(e.transaction_id) from public.agent_entries e
     where coalesce(e.occurred_at, e.observed_at) > now() - interval '30 days'
       and public.agent_entry_paid(e)
       and length(e.transaction_id) between length(p_trx) - 1 and length(p_trx)
  )
  select exists (
    select 1 from known r, w
     where (r.n = length(w.f) and (select count(*) from generate_series(1, length(w.f)) i where substr(w.f, i, 1) <> substr(r.f, i, 1)) <= 2)
        or (r.n = length(w.f) - 1 and exists (select 1 from generate_series(1, length(w.f)) i where overlay(w.f placing '' from i for 1) = r.f)));
$function$;

create or replace function public.agent_near_posts()
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare c record; pid uuid; posts jsonb := '[]';
begin
  for c in
    with hits as (
      select cl.id, e.entry_id, e.transaction_id, e.provider
        from public.telegram_claims cl
        cross join lateral unnest(cl.candidates) u(w)
        join public.agent_entries e on length(e.trx_norm) = length(u.w)
             and left(e.trx_norm, 2) = left(public.hub_trx_norm(u.w), 2)
       where cl.status in ('unmatched', 'review') and cl.parent_claim_id is null
         and cl.created_at > now() - interval '7 days'
         and length(u.w) in (8, 10) and u.w <> 'CANDIDATES'
         and public.agent_entry_paid(e)
         and coalesce(e.occurred_at, e.observed_at) between cl.sent_at - interval '6 hours' and cl.sent_at + interval '5 minutes'
         and coalesce(e.occurred_at, e.observed_at) < now() - interval '3 minutes' -- the SMS gets its chance first
         and (select count(*) from generate_series(1, length(e.trx_norm)) i
               where substr(public.agent_fold(e.trx_norm), i, 1) <> substr(public.agent_fold(u.w), i, 1)) <= 2
    )
    select h.id, (array_agg(h.entry_id))[1] as entry_id, min(h.transaction_id) as transaction_id, min(h.provider) as provider
      from hits h
     group by h.id
    having count(distinct h.transaction_id) = 1 -- exactly one listed TrxID fits the whole post
  loop
    continue when exists (select 1 from public.telegram_claims x
                           where x.id = c.id and position('[found in agent list] ' || c.transaction_id in coalesce(x.ocr_text, '')) > 0
                             and exists (select 1 from public.payments q where q.provider = c.provider and q.trx_id = c.transaction_id));
    if not exists (select 1 from public.payments q where q.provider = c.provider and q.trx_id = c.transaction_id) then
      pid := public.agent_payment_from_entry(c.entry_id, null);
      if pid is not null then perform public.reconcile_payment(pid); end if;
    else
      pid := null;
    end if;
    update public.telegram_claims set ocr_text = concat_ws(E'\n', ocr_text, '[found in agent list] ' || c.transaction_id)
     where id = c.id and position('[found in agent list] ' || c.transaction_id in coalesce(ocr_text, '')) = 0;
    perform public.tg_claim_judge2(c.id);
    insert into public.events (kind, provider, payment_id, detail)
      values ('agent_near_post', c.provider, pid, jsonb_build_object('claim_id', c.id, 'trx_id', c.transaction_id));
    posts := posts || jsonb_build_object('payment_id', pid, 'claim_id', c.id, 'trx_id', c.transaction_id, 'near', true);
  end loop;
  return posts;
end $function$;

revoke all on function public.agent_near_posts() from public, anon, authenticated;

-- agent_act runs it right after step 3 (exact after folding).
do $patch$
declare d text; n text;
begin
  select pg_get_functiondef('public.agent_act()'::regprocedure) into d;
  if md5(d) <> '7969b7310438e3c9027a4ce45b0b1d5f' then raise exception 'agent_act changed since 135, re-read it'; end if;
  n := replace(d, '  -- 4. An entry that backed a payment and is now reversed',
    E'  -- 3b (137). Read two characters off: one listed TrxID of the same shape, paid within 6 hours before the post.\n  posts := posts || public.agent_near_posts();\n\n  -- 4. An entry that backed a payment and is now reversed');
  if n = d then raise exception 'agent_act patch did not apply'; end if;
  execute n;
end $patch$;
