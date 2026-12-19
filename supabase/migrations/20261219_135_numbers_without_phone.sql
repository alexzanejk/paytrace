-- 135: a deposit number with NO phone (owner 2026-12-19: "currently there is no way I can show a number on our sites
-- without a phone; add an option where we can, if we want, show a number for deposit").
--
-- A row of device_wallets with device_id NULL is a number no PayTrace phone reads. Rules:
--   * it is shown ONLY on a website that ticked it (Numbers by site); it is never in the "any main number" fallback,
--     so adding one changes no website until the owner ticks it;
--   * among a site's ticked numbers it takes its turn like a number on an online phone;
--   * no phone sees its SMS, so its deposits are credited only by the agent transaction list (an entry paid INTO
--     that very number with the TrxID and amount the customer typed: agent_act step 2) or by the owner on Review;
--   * a payment that a PayTrace phone saw for an order shown such a number is held as wrong_phone, unless that
--     phone itself holds the number.
-- The one schema line below was run through the MCP on 2026-12-19 (it did NOT stall this time):
alter table public.device_wallets alter column device_id drop not null;

create unique index if not exists device_wallets_phoneless_number
  on public.device_wallets (provider, wallet_number) where device_id is null;

-- Add or change a number with no phone. p_id null = a new one.
create or replace function public.set_phoneless_wallet(p_id uuid, p_provider text, p_number text, p_method text, p_enabled boolean default true)
returns uuid language plpgsql security definer set search_path = public as $$
declare n text := regexp_replace(coalesce(p_number, ''), '\D', '', 'g'); wid uuid; held text;
begin
  if not public.is_admin() then raise exception 'not allowed'; end if;
  if p_provider not in ('bkash','nagad','rocket','upay') then raise exception 'unknown provider'; end if;
  if p_method not in ('send_money','cash_out') then raise exception 'method must be send_money or cash_out'; end if;
  if n ~ '^8801[0-9]{9}$' then n := '0' || substr(n, 4); end if;
  if n !~ '^01[0-9]{9}$' then
    raise exception 'enter the full 11-digit wallet number starting with 01 (you typed % digits)', length(n);
  end if;
  select coalesce(d.name, 'a phone') into held from public.device_wallets w join public.devices d on d.id = w.device_id
   where w.provider = p_provider and w.wallet_number = n and d.status = 'approved' limit 1;
  if held is not null then
    raise exception 'this number is already a deposit number on % (a phone reads it); use that one', held;
  end if;
  if p_id is null then
    insert into public.device_wallets (device_id, provider, wallet_number, method, enabled, wallet_group)
      values (null, p_provider, n, p_method, coalesce(p_enabled, true), 'main')
    on conflict (provider, wallet_number) where device_id is null
      do update set method = excluded.method, enabled = excluded.enabled
    returning id into wid;
  else
    update public.device_wallets set provider = p_provider, wallet_number = n, method = p_method, enabled = coalesce(p_enabled, true)
     where id = p_id and device_id is null returning id into wid;
    if wid is null then raise exception 'number not found'; end if;
  end if;
  insert into public.events(kind, provider, detail)
    values ('wallet_set', p_provider, jsonb_build_object('phoneless', true, 'wallet_id', wid, 'number', n, 'method', p_method,
                                                         'enabled', coalesce(p_enabled, true), 'by', auth.uid()));
  return wid;
end $$;
revoke all on function public.set_phoneless_wallet(uuid, text, text, text, boolean) from public, anon;
grant execute on function public.set_phoneless_wallet(uuid, text, text, text, boolean) to authenticated, service_role;

-- A site's numbers: phone numbers as before; a number with no phone only when the site ticked it.
create or replace function public.gw_find_wallet_for_site(p_key uuid, p_provider text, p_method text)
returns public.device_wallets language sql stable security definer set search_path = public as $$
  select w.* from public.device_wallets w where w.id = (
    with mine as (
      select w2.id, w2.last_assigned_at, d.last_seen_at, (w2.device_id is null) as phoneless
        from public.device_wallets w2 left join public.devices d on d.id = w2.device_id
       where w2.provider = p_provider and w2.enabled and w2.wallet_group = 'main'
         and (d.status = 'approved' or w2.device_id is null)
         and (p_method is null or w2.method = p_method)
    ), chosen as (
      select m.* from mine m
       where exists (select 1 from public.site_wallets s where s.api_key_id = p_key and s.wallet_id = m.id and s.enabled)
    ), pool as (
      select * from chosen
      union all
      select * from mine
       where not phoneless
         and not exists (select 1 from chosen)
         and not coalesce((select k.strict_numbers from public.api_keys k where k.id = p_key), false)
    )
    select p.id from pool p
     order by (p.phoneless or (p.last_seen_at is not null and p.last_seen_at > now() - interval '90 seconds')) desc,
              (p.phoneless or (p.last_seen_at is not null and p.last_seen_at > now() - interval '10 minutes')) desc,
              p.last_assigned_at asc nulls first
     limit 1);
$$;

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
    select x.id, x.claimed_trx_id, x.claimed_provider, x.device_id, x.wallet_number, x.wallet_method from public.orders x
     where x.kind = 'deposit' and x.claimed_trx_id is not null and x.claimed_provider in ('bkash', 'nagad')
       and (x.status in ('pending', 'review') or (x.status = 'expired' and x.expires_at > now() - interval '24 hours'))
       and not exists (select 1 from public.payments q where q.provider = x.claimed_provider and q.trx_id = x.claimed_trx_id)
  loop
    select e.* into a from public.agent_entries e
     where e.trx_norm = public.hub_trx_norm(o.claimed_trx_id) and e.transaction_id = o.claimed_trx_id
       and e.provider = o.claimed_provider and public.agent_entry_paid(e) and e.payment_id is null
       -- a deposit number with no phone (135): only an entry paid INTO that very number may credit its order
       and (o.device_id is not null or o.wallet_method is null or e.agent_number = o.wallet_number)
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
  --    brought it, and the post is judged again: thumbs-up, @username, Payout page, or duplicate/conflict as for any post.
  for c in
    select distinct on (cl.id) cl.id, e.entry_id, e.transaction_id, e.provider
      from public.telegram_claims cl
      cross join lateral unnest(cl.candidates) u(w)
      join public.agent_entries e on public.agent_fold(e.trx_norm) = public.agent_fold(u.w)
     where cl.status in ('unmatched', 'review') and cl.created_at > now() - interval '7 days'
       and length(u.w) between 8 and 11 and u.w <> 'CANDIDATES'
       and public.agent_entry_paid(e)
       and coalesce(e.occurred_at, e.observed_at) < now() - interval '3 minutes'
       -- not yet tried for this post, or tried but its payment still does not exist (a screenshot that showed the exact
       -- TrxID of a payment that never came by SMS, like 76HHRPTC on 15 Dec)
       and (not (e.transaction_id = any (cl.candidates))
            or not exists (select 1 from public.payments q where q.provider = e.provider and q.trx_id = e.transaction_id))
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
    update public.telegram_claims set ocr_text = concat_ws(E'\n', ocr_text, '[found in agent list] ' || c.transaction_id)
     where id = c.id and position('[found in agent list] ' || c.transaction_id in coalesce(ocr_text, '')) = 0;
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

revoke all on function public.agent_act() from public, anon, authenticated;
grant execute on function public.agent_act() to service_role;

-- reconcile_payment and gw_order_view are patched in place (one change each) on their CURRENT live text; the md5 check
-- stops the patch if either was changed since this file was written.
do $patch$
declare src text; out text;
  o_old text := $q$  if reason is null and o.device_id is not null and p.device_id is not null and p.device_id <> o.device_id then
    reason := 'wrong_phone';
  end if;
$q$;
  o_new text := $q$  if reason is null and o.device_id is not null and p.device_id is not null and p.device_id <> o.device_id then
    reason := 'wrong_phone';
  end if;
  -- The order was shown a number NO phone reads (135), yet a PayTrace phone saw this payment: it went to another wallet,
  -- unless that phone holds the shown number itself.
  if reason is null and o.kind = 'deposit' and o.device_id is null and o.crypto_chain is null and o.wallet_number is not null
     and p.device_id is not null
     and not exists (select 1 from public.device_wallets dw where dw.device_id = p.device_id and dw.wallet_number = o.wallet_number)
     and not exists (select 1 from public.devices dv, jsonb_array_elements(coalesce(dv.info->'wallets', '[]'::jsonb)) iw
                      where dv.id = p.device_id and iw->>'number' = o.wallet_number) then
    reason := 'wrong_phone';
  end if;
$q$;
  v_old text := $q$    from public.device_wallets w join public.devices d on d.id = w.device_id
   where w.enabled and d.status = 'approved';$q$;
  v_new text := $q$    from public.device_wallets w left join public.devices d on d.id = w.device_id
   where w.enabled and (d.status = 'approved' or (w.device_id is null and w.wallet_group = 'main'));$q$;
begin
  src := pg_get_functiondef('public.reconcile_payment(uuid)'::regprocedure);
  if md5(src) <> '5dc5add91774285f5f4ad69f52e39a53' then raise exception 'reconcile_payment changed since 135 was written'; end if;
  out := replace(src, o_old, o_new);
  if out = src then raise exception 'reconcile_payment: pattern not found'; end if;
  execute out;

  src := pg_get_functiondef('public.gw_order_view(uuid)'::regprocedure);
  if md5(src) <> '28f630e3f3f9b472c7daba235f65ddcd' then raise exception 'gw_order_view changed since 135 was written'; end if;
  out := replace(src, v_old, v_new);
  if out = src then raise exception 'gw_order_view: pattern not found'; end if;
  execute out;
end $patch$;
