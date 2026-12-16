-- 131: a screenshot posted BEFORE its SMS arrived is checked again when the SMS comes (owner 2026-12-16).
--
-- Found: a Telegram post is judged once, when it is kept (text) or read (photo). If PayTrace had no SMS for that TrxID yet,
-- the claim stayed `unmatched` for good: no 👍, no @username on the transaction, nothing on the Payout page, even after
-- the SMS arrived minutes later. The only re-judge trigger on `payments` fired on a STATUS change of a payment the claim
-- already pointed at. In the 7 days before this, 25 posts were stuck like that (not one claim had ever matched a payment
-- that arrived after the post).
--
-- Now: an AFTER INSERT trigger on `payments` re-judges every `unmatched` / `review` claim of the last 3 days that carries
-- this TrxID (O/0, I/L/1 folded, the same folding `tg_find_payment` uses). `tg_claim_judge2` does the rest exactly as for
-- a fresh post (👍, name, conflict, taking back a "not received" reply). Errors are swallowed: a payment is never stopped.
-- A one-character-off read is not chased here (the post's own exact/folded candidate must equal the TrxID).
-- One-time: the stuck claims of the last 7 days are judged again.

create or replace function public.tg_follow_new_payment() returns trigger
language plpgsql security definer set search_path = public as $$
declare r record; k text;
begin
  k := public.hub_trx_norm(new.trx_id);
  if k = '' then return new; end if;
  for r in
    select c.id from public.telegram_claims c
     where c.status in ('unmatched', 'review')
       and c.created_at > now() - interval '3 days'
       and exists (select 1 from unnest(coalesce(c.candidates, '{}'::text[])) x where public.hub_trx_norm(x) = k)
     order by c.created_at
  loop
    perform public.tg_claim_judge2(r.id);
  end loop;
  return new;
exception when others then
  return new;
end $$;

revoke all on function public.tg_follow_new_payment() from public, anon, authenticated;

do $$ begin
  if not exists (select 1 from pg_trigger where tgname = 'payments_telegram_late') then
    create trigger payments_telegram_late after insert on public.payments
      for each row execute function public.tg_follow_new_payment();
  end if;
end $$;

-- One-time: claims left unmatched although their SMS came later.
do $$
declare r record; n int := 0;
begin
  for r in
    select distinct c.id, c.created_at from public.telegram_claims c
      join public.payments p on public.hub_trx_norm(p.trx_id) in (select public.hub_trx_norm(x) from unnest(coalesce(c.candidates, '{}'::text[])) x)
     where c.status in ('unmatched', 'review')
       and c.created_at > now() - interval '7 days'
       and p.received_at > c.created_at
     order by c.created_at
  loop
    perform public.tg_claim_judge2(r.id);
    n := n + 1;
  end loop;
  insert into public.events (kind, detail) values ('telegram_late_rejudged', jsonb_build_object('claims', n));
end $$;
