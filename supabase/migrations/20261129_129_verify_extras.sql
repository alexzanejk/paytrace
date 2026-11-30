-- 129: what Admin Hub needs before it approves a site charge or deposit by itself (owner 2026-11-29: "DO").
-- 76E99T7X (Nagad Tk 999) reached the Vivo at 22:51 on 28 Nov, was claimed on Telegram by @Sathijan at 22:54 and paid
-- out to him the next day; meanwhile a 777bajii player typed the same TrxID as a cash-out charge at 07:14 and the Hub
-- approved it, because PayTrace only said "found, right amount". The Hub cannot see Telegram claims or payouts, and it
-- had no time to compare.
--
-- verify_extras is asked by the verify-transaction function only AFTER verify_transaction has checked the key, counted
-- the rate limit and found exactly one payment, so it needs no key check of its own and is server-only. It answers:
--   claimed  the payment is in a live payout (or queued for one), or a Telegram post was matched to it
--   paid_at  when the money arrived (the SMS's own time, else when PayTrace received it)
-- verify_transaction itself is NOT re-created (the MCP stalled three times on it, migration 054).

create or replace function public.verify_extras(p_trx text, p_provider text)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'claimed',
      exists (select 1 from payout_items i where i.payment_id = p.id and i.live)
      or exists (select 1 from payout_plan_items i where i.payment_id = p.id and i.live)
      or exists (select 1 from telegram_claims c where c.payment_id = p.id
                  and c.status in ('matched', 'paid', 'held', 'duplicate')),
    'paid_at', coalesce(p.occurred_at, p.received_at))
  from payments p
  where upper(p.trx_id) = upper(p_trx)
    and (p_provider is null or p.provider = p_provider)
    and p.status in ('unmatched', 'matched', 'tracked_only')
  order by p.received_at desc
  limit 1
$$;

revoke all on function public.verify_extras(text, text) from public, anon, authenticated;
grant execute on function public.verify_extras(text, text) to service_role;
