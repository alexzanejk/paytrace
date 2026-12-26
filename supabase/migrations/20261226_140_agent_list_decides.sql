-- 140: the agent transaction list is the MAIN source of what money our agent wallets really received (owner 2026-12-26:
-- "all agent API is the transaction is real and payment we received main source from now on, message etc are secondary").
--
-- The SMS still credits at once (the list can be hours late on some numbers); from now on the list OVERRULES it:
--   (a) The list says customer money came in (Cash Out, credit), the SMS was filed as something else (Send Money on the
--       wrong account, "not ours", ...): the payment becomes a Cash Out, counted, on the phone that holds that agent wallet.
--   (b) The list has the TrxID only as money LEAVING an agent wallet (our own cash-in to a personal account, a B2B, a
--       commission line) and never as customer money in: the payment is NOT a customer payment. It is set aside
--       ('own_transfer') and no longer counted. Never one that already paid an order or sits in a live payout (reported).
--   (c) A Cash Out SMS on one of OUR agent wallets whose TrxID the list does not have, although the list already shows that
--       wallet's later entries (30+ minutes after it): held for review ('not_in_agent_list': likely a fake SMS). A held one
--       that later appears in the list is released (also by step 1 of agent_act). One that already paid an order is only
--       reported (event), never undone.
-- Run from agent_act (every minute, after each list sync), before step 4.

create or replace function public.agent_overrule() returns jsonb
language plpgsql security definer set search_path = public as $$
declare p record; a public.agent_entries; dev uuid; res text; num text;
        retyped jsonb := '[]'; own jsonb := '[]'; held jsonb := '[]'; freed jsonb := '[]'; told jsonb := '[]';
begin
  -- (a) customer money in, filed as something else
  for p in
    select x.id, x.trx_id, x.provider, x.amount, x.device_id, x.status, x.review_reason, x.txn_type from public.payments x
     where x.provider in ('bkash', 'nagad') and x.received_at > now() - interval '14 days'
       and x.txn_type in ('send_money_received', 'payment_received', 'unknown')
       and (x.status in ('unmatched', 'tracked_only')
            or (x.status = 'review' and x.review_reason in ('balance_chain_mismatch', 'not_in_bkash_app', 'not_in_agent_list'))
            or (x.status = 'ignored' and x.review_reason = 'not_ours'))
  loop
    select e.* into a from public.agent_entries e
     where e.trx_norm = public.hub_trx_norm(p.trx_id) and e.provider = p.provider and public.agent_entry_paid(e)
       and abs(e.amount - p.amount) < 0.005 and (e.payment_id is null or e.payment_id = p.id)
     order by (e.payment_id = p.id) desc nulls last limit 1;
    continue when a.entry_id is null;
    dev := public.agent_device_for(a.provider, a.agent_number, p.device_id);
    continue when dev is null;
    begin
      update public.agent_entries set payment_id = p.id where entry_id = a.entry_id and payment_id is null;
    exception when unique_violation then
      continue;
    end;
    update public.payments
       set txn_type = 'cash_out', device_id = dev,
           sim_slot = coalesce(public.sim_of_wallet(dev, p.provider), sim_slot),
           status = case when status in ('ignored', 'review') then 'tracked_only' else status end,
           review_reason = case when status in ('ignored', 'review') then null else review_reason end,
           confirmed_by = coalesce(confirmed_by, 'statement')
     where id = p.id;
    insert into public.events (kind, provider, payment_id, detail)
      values ('agent_list_retyped', p.provider, p.id,
              jsonb_build_object('trx_id', p.trx_id, 'amount', p.amount, 'was_type', p.txn_type, 'was_status', p.status,
                                 'was_reason', p.review_reason, 'agent', a.agent_number, 'device_id', dev));
    res := public.reconcile_payment(p.id);
    retyped := retyped || jsonb_build_object('payment_id', p.id, 'trx_id', p.trx_id, 'amount', p.amount, 'result', res);
  end loop;

  -- (b) the list has it only as money leaving our agent wallet: not a customer payment
  for p in
    select x.id, x.trx_id, x.provider, x.amount, x.status, x.review_reason, x.txn_type from public.payments x
     where x.provider in ('bkash', 'nagad') and x.received_at > now() - interval '14 days'
       and x.txn_type in ('cash_out', 'send_money_received', 'payment_received')
       and x.status in ('unmatched', 'tracked_only', 'review')
       and exists (select 1 from public.agent_entries e
                    where e.trx_norm = public.hub_trx_norm(x.trx_id) and e.provider = x.provider and not e.deleted)
       and not exists (select 1 from public.agent_entries e
                        where e.trx_norm = public.hub_trx_norm(x.trx_id) and e.provider = x.provider
                          and not e.deleted and e.kind = 'cashout' and e.direction = 'credit')
  loop
    if exists (select 1 from public.payout_items i where i.payment_id = p.id and i.live)
       or exists (select 1 from public.orders o where o.payment_id = p.id and o.status = 'paid') then
      if not exists (select 1 from public.events v where v.kind = 'agent_list_not_customer' and v.payment_id = p.id) then
        insert into public.events (kind, provider, payment_id, detail)
          values ('agent_list_not_customer', p.provider, p.id,
                  jsonb_build_object('trx_id', p.trx_id, 'amount', p.amount, 'note', 'already paid an order or in a payout: not undone'));
        told := told || jsonb_build_object('payment_id', p.id, 'trx_id', p.trx_id, 'amount', p.amount);
      end if;
      continue;
    end if;
    update public.payments set status = 'ignored', review_reason = 'own_transfer' where id = p.id;
    insert into public.events (kind, provider, payment_id, detail)
      values ('agent_list_own_transfer', p.provider, p.id,
              jsonb_build_object('trx_id', p.trx_id, 'amount', p.amount, 'was_status', p.status, 'was_reason', p.review_reason));
    own := own || jsonb_build_object('payment_id', p.id, 'trx_id', p.trx_id, 'amount', p.amount);
  end loop;

  -- (c) not in the list although the list has caught up past it: likely fake. And a held one that now IS listed: freed.
  for p in
    select x.id, x.trx_id, x.provider, x.amount, x.device_id, x.sim_slot, x.status,
           coalesce(x.occurred_at, x.received_at) t from public.payments x
     where x.provider in ('bkash', 'nagad') and x.txn_type = 'cash_out'
       and x.received_at > now() - interval '3 days' and x.received_at < now() - interval '30 minutes'
       and (x.status in ('unmatched', 'tracked_only', 'matched')
            or (x.status = 'review' and x.review_reason = 'not_in_agent_list'))
       and x.device_id is not null
       and coalesce(public.wallet_account_of(x.device_id, x.provider, x.sim_slot), 'agent') = 'agent'
  loop
    select w->>'number' into num from public.devices d
      cross join lateral jsonb_array_elements(coalesce(d.info->'wallets', '[]'::jsonb)) w
     where d.id = p.device_id and w->>'provider' = p.provider and coalesce(w->>'kind', 'agent') = 'agent'
       and (p.sim_slot is null or w->>'slot' is null or (w->>'slot')::int = p.sim_slot)
     limit 1;
    continue when num is null;
    if exists (select 1 from public.agent_entries e where e.provider = p.provider and not e.deleted
                 and (e.trx_norm = public.hub_trx_norm(p.trx_id) or public.agent_fold(e.trx_norm) = public.agent_fold(p.trx_id))) then
      if p.status = 'review' then
        update public.payments set status = 'tracked_only', review_reason = null, confirmed_by = coalesce(confirmed_by, 'statement')
         where id = p.id;
        res := public.reconcile_payment(p.id);
        freed := freed || jsonb_build_object('payment_id', p.id, 'trx_id', p.trx_id, 'amount', p.amount, 'result', res);
      end if;
      continue;
    end if;
    -- the list must already show this wallet's entries well after the SMS, else it is simply late
    continue when not exists (select 1 from public.agent_entries e where e.agent_number = num and e.provider = p.provider
                                and not e.deleted and coalesce(e.occurred_at, e.observed_at) > p.t + interval '30 minutes');
    continue when p.status = 'review';
    if p.status = 'matched' then
      if not exists (select 1 from public.events v where v.kind = 'agent_list_missing' and v.payment_id = p.id) then
        insert into public.events (kind, provider, payment_id, detail)
          values ('agent_list_missing', p.provider, p.id,
                  jsonb_build_object('trx_id', p.trx_id, 'amount', p.amount, 'agent', num, 'note', 'already paid an order: not undone'));
        told := told || jsonb_build_object('payment_id', p.id, 'trx_id', p.trx_id, 'amount', p.amount, 'missing', true);
      end if;
      continue;
    end if;
    update public.payments set status = 'review', review_reason = 'not_in_agent_list' where id = p.id;
    insert into public.events (kind, provider, payment_id, detail)
      values ('agent_list_missing', p.provider, p.id, jsonb_build_object('trx_id', p.trx_id, 'amount', p.amount, 'agent', num));
    perform public.hold_claimed_order(p.id);
    held := held || jsonb_build_object('payment_id', p.id, 'trx_id', p.trx_id, 'amount', p.amount);
  end loop;

  return jsonb_build_object('retyped', retyped, 'own_transfer', own, 'held', held, 'freed', freed, 'told', told);
end $$;

revoke all on function public.agent_overrule() from public, anon, authenticated;
grant execute on function public.agent_overrule() to service_role;

-- agent_act runs it right before step 4 (patched in place on its current live text).
do $patch$
declare d text; n text;
begin
  select pg_get_functiondef('public.agent_act()'::regprocedure) into d;
  if md5(d) <> '8d22fbfd3ce0ec05adc8cf91358b252b' then raise exception 'agent_act changed since 137, re-read it'; end if;
  n := replace(d, E'  -- 4. An entry that backed a payment and is now reversed',
    E'  -- 3c (140). The list overrules the SMS: wrong type, our own transfers, Cash Outs the list does not have.\n'
    || E'  declare ov jsonb;\n  begin\n    ov := public.agent_overrule();\n'
    || E'    rescued := rescued || coalesce(ov->''retyped'', ''[]'') || coalesce(ov->''freed'', ''[]'');\n  end;\n\n'
    || E'  -- 4. An entry that backed a payment and is now reversed');
  if n = d then raise exception 'agent_act patch did not apply'; end if;
  execute n;
end $patch$;
