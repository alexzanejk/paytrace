-- 132: the owner's agent transaction list (the "Agent Control" Transaction API) as a third proof next to the SMS and the
-- wallet's own app/statement (owner 2026-12-18: "every transaction you found means it's real, and keep our duplicate
-- mechanism as it is").
--
-- The edge function `agent-sync` copies the list into `agent_entries` every minute (full read once, then the change
-- feed). `agent_act()` then uses a Cash Out entry (money IN to the agent wallet) in three places, and only there:
--   1. a payment HELD as a possible fake SMS (balance chain / not in the bKash app) whose TrxID and amount are in the
--      list is released, exactly as a wallet statement releases it;
--   2. a deposit order whose typed TrxID never came by SMS gets a payment made from the entry, and the usual
--      reconcile_payment decides (amount, phone, timing: nothing about matching changes);
--   3. a Telegram post whose TrxID never came by SMS gets the same payment, and the existing late-SMS trigger (131)
--      matches the post (👍, @username, Payout page).
-- Duplicates stay as they are: one payment per (provider, TrxID) by the unique index, an entry backs one payment only
-- (unique index below), payouts and Telegram claims keep their own rules. An entry the list itself marks reversed,
-- failed or cancelled is never used, and one that turns that way after it was used is reported, never undone.
-- If the real SMS arrives later, ingest hands its balance to the payment made from the list (agent_payment_adopt_sms),
-- so the balance chain of the next messages stays right.

create table if not exists public.agent_entries (
  entry_id        text primary key,
  journal_id      text,
  sequence        bigint not null,
  deleted         boolean not null default false,
  provider        text,
  agent_number    text,
  transaction_id  text,
  trx_norm        text,
  kind            text,
  source_category text,
  direction       text,
  amount          numeric(14,2),
  fee             numeric(14,2),
  commission      numeric(14,2),
  counterparty    text,
  status          text,
  occurred_at     timestamptz,
  observed_at     timestamptz,
  recorded_at     timestamptz,
  first_seen_at   timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  payment_id      uuid references public.payments(id),
  warned_at       timestamptz
);
create index if not exists agent_entries_trx_idx on public.agent_entries (trx_norm);
create unique index if not exists agent_entries_one_payment on public.agent_entries (payment_id) where payment_id is not null;
alter table public.agent_entries enable row level security;
create policy agent_entries_admin_read on public.agent_entries for select to authenticated using (public.is_admin());

create table if not exists public.agent_api_state (
  id            boolean primary key default true check (id),
  state         jsonb not null default '{}'::jsonb,
  last_ok_at    timestamptz,
  last_error    text,
  last_error_at timestamptz,
  freshness     jsonb not null default '[]'::jsonb,
  updated_at    timestamptz not null default now()
);
insert into public.agent_api_state (id) values (true) on conflict do nothing;
alter table public.agent_api_state enable row level security;

-- An entry that proves money came IN to an agent wallet from a customer.
create or replace function public.agent_entry_paid(a public.agent_entries) returns boolean
language sql immutable as $$
  select not a.deleted and a.kind = 'cashout' and a.direction = 'credit' and a.amount > 0
     and a.transaction_id is not null and a.provider in ('bkash', 'nagad')
     and coalesce(a.status, '') !~* '(revers|refund|fail|cancel|declin|reject|void)'
$$;

-- Saves one page of the list or of the change feed. Never lets an older version overwrite a newer one of the same
-- journal; a delete keeps what was known about the entry (the feed sends only the id).
create or replace function public.agent_entries_put(p_rows jsonb, p_journal text) returns integer
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  insert into public.agent_entries as t (entry_id, journal_id, sequence, deleted, provider, agent_number, transaction_id,
       trx_norm, kind, source_category, direction, amount, fee, commission, counterparty, status, occurred_at,
       observed_at, recorded_at)
  select r->>'entry_id', p_journal, (r->>'sequence')::bigint, coalesce((r->>'deleted')::boolean, false),
         r->>'provider', r->>'agent_number', r->>'transaction_id', public.hub_trx_norm(coalesce(r->>'transaction_id', '')),
         r->>'kind', r->>'source_category', r->>'direction', (r->>'amount')::numeric, (r->>'fee')::numeric,
         (r->>'commission')::numeric, r->>'counterparty', r->>'status', (r->>'occurred_at')::timestamptz,
         (r->>'observed_at')::timestamptz, (r->>'recorded_at')::timestamptz
    from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) r
   where r->>'entry_id' ~ '^txe_[0-9a-f]{16,128}$' and r->>'sequence' ~ '^[0-9]+$'
  on conflict (entry_id) do update set
    journal_id = excluded.journal_id, sequence = excluded.sequence, deleted = excluded.deleted, updated_at = now(),
    provider        = case when excluded.deleted then t.provider        else excluded.provider end,
    agent_number    = case when excluded.deleted then t.agent_number    else excluded.agent_number end,
    transaction_id  = case when excluded.deleted then t.transaction_id  else excluded.transaction_id end,
    trx_norm        = case when excluded.deleted then t.trx_norm        else excluded.trx_norm end,
    kind            = case when excluded.deleted then t.kind            else excluded.kind end,
    source_category = case when excluded.deleted then t.source_category else excluded.source_category end,
    direction       = case when excluded.deleted then t.direction       else excluded.direction end,
    amount          = case when excluded.deleted then t.amount          else excluded.amount end,
    fee             = case when excluded.deleted then t.fee             else excluded.fee end,
    commission      = case when excluded.deleted then t.commission      else excluded.commission end,
    counterparty    = case when excluded.deleted then t.counterparty    else excluded.counterparty end,
    status          = case when excluded.deleted then t.status          else excluded.status end,
    occurred_at     = case when excluded.deleted then t.occurred_at     else excluded.occurred_at end,
    observed_at     = case when excluded.deleted then t.observed_at     else excluded.observed_at end,
    recorded_at     = case when excluded.deleted then t.recorded_at     else excluded.recorded_at end
  where t.journal_id is distinct from excluded.journal_id or excluded.sequence >= t.sequence;
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function public.agent_state_get() returns jsonb
language sql stable security definer set search_path = public as $$
  select state from public.agent_api_state where id
$$;

create or replace function public.agent_state_save(p_state jsonb, p_error text, p_freshness jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.agent_api_state set
    state = coalesce(p_state, state), updated_at = now(),
    last_ok_at = case when p_error is null then now() else last_ok_at end,
    last_error = case when p_error is null then null else left(p_error, 300) end,
    last_error_at = case when p_error is null then last_error_at else now() end,
    freshness = coalesce(p_freshness, freshness)
  where id;
end $$;

-- The approved phone that holds this agent number: the one asked for when it holds it, else the one seen last.
create or replace function public.agent_device_for(p_provider text, p_number text, p_prefer uuid) returns uuid
language sql stable security definer set search_path = public as $$
  with holders as (
    select d.id, d.last_seen_at from public.devices d
     where d.status = 'approved'
       and (exists (select 1 from jsonb_array_elements(coalesce(d.info->'wallets', '[]'::jsonb)) w
                     where w->>'provider' = p_provider and w->>'number' = p_number and coalesce(w->>'kind', 'agent') = 'agent')
            or exists (select 1 from public.device_wallets dw
                        where dw.device_id = d.id and dw.provider = p_provider and dw.wallet_number = p_number))
  )
  select id from holders order by (id = p_prefer) desc nulls last, last_seen_at desc nulls last limit 1
$$;

-- A payment made from one list entry (no SMS). Same shape as a Cash Out SMS receipt, so every existing rule treats it the
-- same way. Null when a payment with that TrxID already exists (the unique index decides, as for SMS).
create or replace function public.agent_payment_from_entry(p_entry text, p_prefer uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare a public.agent_entries; dev uuid; pid uuid; label text;
begin
  select * into a from public.agent_entries where entry_id = p_entry for update;
  if a.entry_id is null or not public.agent_entry_paid(a) or a.payment_id is not null then return null; end if;
  dev := public.agent_device_for(a.provider, a.agent_number, p_prefer);
  label := case when a.provider = 'nagad' then 'Nagad' else 'bKash' end;
  begin
    insert into public.payments (provider, txn_type, trx_id, amount, commission, counterparty, occurred_at, raw_message,
                                 status, chain_status, device_id, confirmed_by, sim_slot)
    values (a.provider, 'cash_out', a.transaction_id, a.amount, coalesce(a.commission, 0), a.counterparty,
            coalesce(a.occurred_at, a.observed_at, now()),
            format('From the agent transaction list (no SMS arrived): %s Cash Out Tk %s from %s to agent %s at %s, TrxID %s.',
                   label, a.amount, coalesce(a.counterparty, '?'), coalesce(a.agent_number, '?'),
                   to_char(coalesce(a.occurred_at, a.observed_at) at time zone 'Asia/Dhaka', 'HH12:MI AM DD/MM/YYYY'),
                   a.transaction_id),
            'tracked_only', 'unverified', dev, 'statement',
            case when dev is null then null else public.sim_of_wallet(dev, a.provider) end)
    returning id into pid;
  exception when unique_violation then
    return null;
  end;
  update public.agent_entries set payment_id = pid where entry_id = a.entry_id;
  insert into public.events (kind, provider, payment_id, detail)
    values ('payment_from_agent_list', a.provider, pid,
            jsonb_build_object('entry_id', a.entry_id, 'trx_id', a.transaction_id, 'amount', a.amount,
                               'agent_number', a.agent_number, 'device_id', dev));
  return pid;
end $$;

-- The work, run after every sync. Returns what it did, for the function's Telegram message and the log.
create or replace function public.agent_act() returns jsonb
language plpgsql security definer set search_path = public as $$
declare p record; o record; c record; a public.agent_entries; pid uuid; res text;
        released jsonb := '[]'; credited jsonb := '[]'; posts jsonb := '[]'; reversed jsonb := '[]';
begin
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

  -- 3. A Telegram post whose TrxID never came by SMS: make the payment; trigger 131 matches the post.
  for c in
    select cl.id, cl.candidates from public.telegram_claims cl
     where cl.status in ('unmatched', 'review') and cl.created_at > now() - interval '3 days'
       and coalesce(array_length(cl.candidates, 1), 0) > 0
  loop
    select e.* into a from public.agent_entries e
     where e.trx_norm in (select public.hub_trx_norm(x) from unnest(c.candidates) x)
       and public.agent_entry_paid(e) and e.payment_id is null
       and coalesce(e.occurred_at, e.observed_at) < now() - interval '3 minutes'
       and not exists (select 1 from public.payments q where q.provider = e.provider and q.trx_id = e.transaction_id)
     limit 1;
    continue when a.entry_id is null;
    pid := public.agent_payment_from_entry(a.entry_id, null);
    continue when pid is null;
    perform public.reconcile_payment(pid); -- an order may have claimed it too
    posts := posts || jsonb_build_object('payment_id', pid, 'claim_id', c.id, 'trx_id', a.transaction_id, 'amount', a.amount);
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

  return jsonb_build_object('released', released, 'credited', credited, 'posts', posts, 'reversed', reversed);
end $$;

-- ingest: the real SMS of a payment that was made from the list (or from the wallet app, migration 094) arrived after
-- all. The SMS's balance and text go onto that payment instead of being thrown away as a duplicate.
create or replace function public.agent_payment_adopt_sms(p_provider text, p_trx text, p_amount numeric, p_device uuid,
  p_sim smallint, p_balance numeric, p_delta numeric, p_chain text, p_fee numeric, p_commission numeric, p_raw text)
returns boolean
language plpgsql security definer set search_path = public as $$
declare pid uuid;
begin
  update public.payments x set
    balance = p_balance, balance_delta = p_delta, chain_status = coalesce(p_chain, x.chain_status),
    fee = coalesce(p_fee, x.fee), commission = case when coalesce(x.commission, 0) = 0 then coalesce(p_commission, 0) else x.commission end,
    raw_message = p_raw, sim_slot = coalesce(p_sim, x.sim_slot), device_id = coalesce(x.device_id, p_device)
  where x.provider = p_provider and x.trx_id = p_trx and x.source = 'app' and x.balance is null
    and abs(x.amount - p_amount) < 0.005
    and (x.device_id is null or p_device is null or x.device_id = p_device)
    and (exists (select 1 from public.agent_entries e where e.payment_id = x.id)
         or x.raw_message like 'Read from the % app on the phone (no SMS arrived)%')
  returning x.id into pid;
  if pid is null then return false; end if;
  insert into public.events (kind, provider, payment_id, detail)
    values ('late_sms_adopted', p_provider, pid, jsonb_build_object('trx_id', p_trx, 'chain', p_chain));
  return true;
end $$;

-- Dashboard: how the copy stands.
create or replace function public.agent_api_status() returns jsonb
language sql stable security definer set search_path = public as $$
  select case when public.is_admin() then jsonb_build_object(
    'state', s.state, 'last_ok_at', s.last_ok_at, 'last_error', s.last_error, 'last_error_at', s.last_error_at,
    'freshness', s.freshness,
    'entries', (select count(*) from public.agent_entries),
    'newest', (select max(coalesce(occurred_at, observed_at)) from public.agent_entries where not deleted),
    'made_7d', (select count(*) from public.events where kind = 'payment_from_agent_list' and at > now() - interval '7 days'),
    'released_7d', (select count(*) from public.events where kind = 'confirmed_by_wallet' and at > now() - interval '7 days'
                      and detail->>'detail' like 'Found in the agent transaction list%'),
    'reversed', coalesce((select jsonb_agg(jsonb_build_object('trx_id', e.transaction_id, 'amount', e.amount, 'provider', e.provider,
                                                             'status', e.status, 'deleted', e.deleted, 'at', e.warned_at) order by e.warned_at desc)
                            from (select * from public.agent_entries where warned_at is not null order by warned_at desc limit 20) e), '[]'::jsonb))
  end
  from public.agent_api_state s where s.id
$$;

revoke all on function public.agent_entries_put(jsonb, text), public.agent_state_get(), public.agent_state_save(jsonb, text, jsonb),
  public.agent_device_for(text, text, uuid), public.agent_payment_from_entry(text, uuid), public.agent_act(),
  public.agent_payment_adopt_sms(text, text, numeric, uuid, smallint, numeric, numeric, text, numeric, numeric, text)
  from public, anon, authenticated;
grant execute on function public.agent_entries_put(jsonb, text), public.agent_state_get(), public.agent_state_save(jsonb, text, jsonb),
  public.agent_device_for(text, text, uuid), public.agent_payment_from_entry(text, uuid), public.agent_act(),
  public.agent_payment_adopt_sms(text, text, numeric, uuid, smallint, numeric, numeric, text, numeric, numeric, text)
  to service_role;
revoke all on function public.agent_api_status() from public, anon;
grant execute on function public.agent_api_status() to authenticated, service_role;

select cron.schedule('paytrace-agent-sync', '* * * * *',
  $c$select net.http_post(url := 'https://mkjcqwkfbamnuibmurcd.supabase.co/functions/v1/agent-sync', body := '{}'::jsonb)$c$);
