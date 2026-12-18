-- 133: the agent list also rescues payments PayTrace wrongly called "not this phone's wallet", and finds Telegram posts
-- whose screenshot was misread by one or two look-alike characters (owner 2026-12-18: "many real screenshots not on payout").
--
-- What happened: from 17 Dec the Google Pixel 4 started receiving the bKash agent SMS of 01704241450 (rubel's agent wallet)
-- on its SIM 1. The Pixel's app has only a Nagad wallet saved, so the 064 rule filed 30 real Cash Outs as `ignored` /
-- `not_ours`; ignored payments are never counted, so 27 group posts stayed unmatched and off the Payout page.
-- The agent list (migration 132) proves which agent wallet each TrxID belongs to, so such a payment is ours after all.

-- Look-alike characters a screenshot reader confuses, folded on BOTH sides before comparing (after hub_trx_norm's O/0, I/L/1).
-- Checked on the 2,431 listed Cash Outs of 1-18 Dec: no two different TrxIDs fold to the same text.
create or replace function public.agent_fold(t text) returns text
language sql immutable as $$ select translate(public.hub_trx_norm(t), 'SZBGYQT', '5286901') $$;

create or replace function public.agent_act() returns jsonb
language plpgsql security definer set search_path = public as $$
declare p record; o record; c record; a public.agent_entries; pid uuid; res text; dev uuid;
        released jsonb := '[]'; credited jsonb := '[]'; posts jsonb := '[]'; reversed jsonb := '[]'; rescued jsonb := '[]';
begin
  -- 0. Filed as "not this phone's wallet" (064) but the list shows it was paid into one of OUR agent wallets:
  --    it is ours. It moves to the phone that holds that agent wallet and is counted like any Cash Out.
  for p in
    select x.id, x.trx_id, x.provider, x.amount, x.device_id from public.payments x
     where x.status = 'ignored' and x.review_reason = 'not_ours' and x.txn_type = 'cash_out'
       and x.provider in ('bkash', 'nagad') and x.received_at > now() - interval '14 days'
  loop
    select e.* into a from public.agent_entries e
     where e.trx_norm = public.hub_trx_norm(p.trx_id) and e.provider = p.provider and public.agent_entry_paid(e)
       and abs(e.amount - p.amount) < 0.005 and (e.payment_id is null or e.payment_id = p.id)
     order by (e.payment_id = p.id) desc nulls last limit 1;
    continue when a.entry_id is null;
    dev := public.agent_device_for(a.provider, a.agent_number, p.device_id); -- stays put if that phone holds the wallet
    continue when dev is null; -- the list names an agent wallet no approved phone of ours holds
    begin
      update public.agent_entries set payment_id = p.id where entry_id = a.entry_id and payment_id is null;
    exception when unique_violation then
      continue;
    end;
    update public.payments set status = 'tracked_only', review_reason = null, confirmed_by = 'statement',
           device_id = dev, sim_slot = coalesce(public.sim_of_wallet(dev, p.provider), sim_slot)
     where id = p.id and status = 'ignored';
    insert into public.events (kind, provider, payment_id, detail)
      values ('agent_not_ours_rescued', p.provider, p.id,
              jsonb_build_object('trx_id', p.trx_id, 'amount', p.amount, 'agent', a.agent_number, 'device_id', dev));
    res := public.reconcile_payment(p.id);
    rescued := rescued || jsonb_build_object('payment_id', p.id, 'trx_id', p.trx_id, 'amount', p.amount, 'result', res);
  end loop;

  -- 1. Held as a possible fake SMS, and the list has it: released like a wallet statement would.
  for p in
    select x.id, x.trx_id, x.provider, x.amount, x.review_reason from public.payments x
     where x.status = 'review' and x.review_reason in ('balance_chain_mismatch', 'not_in_bkash_app')
       and x.provider in ('bkash', 'nagad') and x.received_at > now() - interval '14 days'
  loop
    select e.* into a from public.agent_entries e
     where e.trx_norm = public.hub_trx_norm(p.trx_id) and e.provider = p.provider and public.agent_entry_paid(e)
       and abs(e.amount - p.amount) < 0.005 and (e.payment_id is null or e.payment_id = p.id)
     order by (e.payment_id = p.id) desc nulls last limit 1;
    continue when a.entry_id is null;
    begin
      update public.agent_entries set payment_id = p.id where entry_id = a.entry_id and payment_id is null;
    exception when unique_violation then
      continue; -- this payment is already backed by another entry
    end;
    if p.review_reason = 'not_in_bkash_app' then
      update public.payments set review_reason = 'balance_chain_mismatch' where id = p.id;
    end if;
    res := public.payment_check_confirm(p.id, 'statement',
             format('Found in the agent transaction list: TrxID %s, Tk %s, agent %s.', a.transaction_id, a.amount, coalesce(a.agent_number, '?')));
    released := released || jsonb_build_object('payment_id', p.id, 'trx_id', p.trx_id, 'amount', p.amount, 'result', res);
  end loop;

  -- 2. A deposit order whose typed TrxID never came by SMS. reconcile_payment decides, as for an SMS.
  for o in
    select x.id, x.claimed_trx_id, x.claimed_provider, x.device_id from public.orders x
     where x.kind = 'deposit' and x.claimed_trx_id is not null and x.claimed_provider in ('bkash', 'nagad')
       and (x.status in ('pending', 'review') or (x.status = 'expired' and x.expires_at > now() - interval '24 hours'))
       and not exists (select 1 from public.payments q where q.provider = x.claimed_provider and q.trx_id = x.claimed_trx_id)
  loop
    select e.* into a from public.agent_entries e
     where e.trx_norm = public.hub_trx_norm(o.claimed_trx_id) and e.transaction_id = o.claimed_trx_id
       and e.provider = o.claimed_provider and public.agent_entry_paid(e) and e.payment_id is null
       and coalesce(e.occurred_at, e.observed_at) < now() - interval '3 minutes' -- the SMS gets its chance first
     limit 1;
    continue when a.entry_id is null;
    pid := public.agent_payment_from_entry(a.entry_id, o.device_id);
    continue when pid is null;
    res := public.reconcile_payment(pid);
    credited := credited || jsonb_build_object('payment_id', pid, 'order_id', o.id, 'trx_id', a.transaction_id, 'amount', a.amount, 'result', res);
  end loop;

  -- 3. A Telegram post (last 7 days) one of whose read TrxIDs is a listed Cash Out once look-alike characters are folded
  --    (exactly ONE listed TrxID may fit). The real TrxID is added to the post's screenshot reading, the payment is made if no SMS
  --    brought it, and the post is judged again: 👍, @username, Payout page, or duplicate/conflict as for any post.
  for c in
    select distinct on (cl.id) cl.id, e.entry_id, e.transaction_id, e.provider
      from public.telegram_claims cl
      cross join lateral unnest(cl.candidates) u(w)
      join public.agent_entries e on public.agent_fold(e.trx_norm) = public.agent_fold(u.w)
     where cl.status in ('unmatched', 'review') and cl.created_at > now() - interval '7 days'
       and length(u.w) between 8 and 11 and u.w <> 'CANDIDATES'
       and public.agent_entry_paid(e)
       and coalesce(e.occurred_at, e.observed_at) < now() - interval '3 minutes'
       and not (e.transaction_id = any (cl.candidates)) -- not yet tried for this post
       and (select count(distinct e2.trx_norm) from public.agent_entries e2
             where public.agent_fold(e2.trx_norm) = public.agent_fold(u.w) and public.agent_entry_paid(e2)) = 1
     order by cl.id
  loop
    if not exists (select 1 from public.payments q where q.provider = c.provider and q.trx_id = c.transaction_id) then
      pid := public.agent_payment_from_entry(c.entry_id, null);
      if pid is not null then perform public.reconcile_payment(pid); end if;
    else
      pid := null;
    end if;
    -- tg_claim_judge2 re-reads the TrxIDs from the post's text + screenshot reading, so the real one goes into the reading.
    update public.telegram_claims set ocr_text = concat_ws(E'\n', ocr_text, '[found in agent list] ' || c.transaction_id) where id = c.id;
    perform public.tg_claim_judge2(c.id);
    posts := posts || jsonb_build_object('payment_id', pid, 'claim_id', c.id, 'trx_id', c.transaction_id);
  end loop;

  -- 4. An entry that backed a payment and is now reversed, failed, cancelled or removed: told once, never undone.
  for a in
    select e.* from public.agent_entries e
     where e.payment_id is not null and e.warned_at is null and not public.agent_entry_paid(e)
  loop
    update public.agent_entries set warned_at = now() where entry_id = a.entry_id;
    insert into public.events (kind, provider, payment_id, detail)
      values ('agent_entry_reversed', a.provider, a.payment_id,
              jsonb_build_object('entry_id', a.entry_id, 'trx_id', a.transaction_id, 'status', a.status, 'deleted', a.deleted));
    reversed := reversed || jsonb_build_object('payment_id', a.payment_id, 'trx_id', a.transaction_id, 'amount', a.amount,
                                               'status', a.status, 'deleted', a.deleted, 'provider', a.provider);
  end loop;

  return jsonb_build_object('released', released, 'credited', credited, 'posts', posts, 'reversed', reversed, 'rescued', rescued);
end $$;

-- Trigger 131 re-judges posts only when a NEW payment arrives; a rescued (ignored -> counted) payment is an update, so
-- the posts that typed its TrxID are judged again here.
create or replace function public.agent_rescue_rejudge() returns trigger
language plpgsql security definer set search_path = public as $$
declare cl record;
begin
  begin
    for cl in
      select x.id from public.telegram_claims x
       where x.status in ('unmatched', 'review') and x.created_at > now() - interval '7 days'
         and exists (select 1 from unnest(x.candidates) u where public.hub_trx_norm(u) = public.hub_trx_norm(new.trx_id))
    loop
      perform public.tg_claim_judge2(cl.id);
    end loop;
  exception when others then null;
  end;
  return new;
end $$;

create trigger payments_agent_rescue_rejudge after update of status on public.payments
  for each row when (old.status = 'ignored' and new.status <> 'ignored')
  execute function public.agent_rescue_rejudge();

revoke all on function public.agent_act(), public.agent_rescue_rejudge() from public, anon, authenticated;
grant execute on function public.agent_act() to service_role;
