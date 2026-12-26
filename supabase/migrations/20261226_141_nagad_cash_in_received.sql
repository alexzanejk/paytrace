-- 141 (2026-12-26). Nagad "Cash In Received." is a personal account RECEIVING a cash-in from an agent, not a customer's
-- Send Money. The reader used to file it as send_money_received (it fell to the generic "received" test), so it showed
-- on the Payout page; 36 since 1 Nov, none paid out, on an order or claimed. From now on the ingest function reads it
-- as an incoming cash-in (type unknown, held as cash_in_received like bKash's). This fixes the stored rows the same way:
-- ignored ones stay ignored with their reason; the three that were counted as received are held for the owner.
update public.payments
   set txn_type = 'unknown',
       status = case when status = 'ignored' then status else 'review' end,
       review_reason = case when status = 'ignored' then review_reason else 'cash_in_received' end
 where provider = 'nagad'
   and raw_message ilike 'Cash In Received%'
   and txn_type = 'send_money_received';

insert into public.events (kind, provider, detail)
values ('nagad_cash_in_received_retyped', 'nagad', jsonb_build_object('at', now()));
