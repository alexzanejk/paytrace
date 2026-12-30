-- 144: the agent number a payment arrived at, for the Payout page (owner 2026-12-30: "no agent number filter on payout,
-- and each transaction should show the agent number where the payment arrived").
-- agent_number(payments) is a PostgREST computed field: the dashboard selects and filters it like a column.
-- Source, best first: (1) the agent transaction list entry linked to this payment, (2) a list entry with the same TrxID
-- and wallet (an SMS credited before the list linked it), (3) the wallet set up in the phone app that received the SMS
-- (same wallet type, same SIM when both are known, an agent account before a personal one; Rocket/Upay land here).
-- Checked on the 7 days before: bKash 188 of 194 and Nagad 141 of 142 come from the list.
-- Security invoker: the caller's own rights on agent_entries/devices apply (admin only), nothing more is opened.
create or replace function public.agent_number(p public.payments)
returns text
language sql
stable
set search_path = public
as $$
  select coalesce(
    (select e.agent_number from public.agent_entries e where e.payment_id = p.id limit 1),
    (select e.agent_number from public.agent_entries e
      where e.trx_norm = public.hub_trx_norm(p.trx_id) and e.provider = p.provider and e.agent_number is not null
      order by e.deleted, e.sequence desc limit 1),
    (select w->>'number'
       from public.devices d, jsonb_array_elements(coalesce(d.info->'wallets', '[]'::jsonb)) w
      where d.id = p.device_id and w->>'provider' = p.provider and w->>'number' ~ '^01[0-9]{9}$'
        and (p.sim_slot is null or w->>'slot' is null or w->>'slot' = p.sim_slot::text)
      order by (w->>'slot' = p.sim_slot::text) desc nulls last, (coalesce(w->>'kind', 'agent') = 'agent') desc
      limit 1)
  )
$$;
revoke all on function public.agent_number(public.payments) from public, anon;
grant execute on function public.agent_number(public.payments) to authenticated, service_role;

-- Every number a payment can have arrived at, for the Payout page's "All agent numbers" filter.
create or replace function public.payout_agent_numbers()
returns table(provider text, number text, phones text[], listed boolean)
language sql
stable
set search_path = public
as $$
  with n as (
    select e.provider, e.agent_number as number, null::text as phone, true as listed
      from public.agent_entries e where e.agent_number ~ '^01[0-9]{9}$'
    union all
    select w->>'provider', w->>'number', d.name, false
      from public.devices d, jsonb_array_elements(coalesce(d.info->'wallets', '[]'::jsonb)) w
     where d.status = 'approved' and w->>'number' ~ '^01[0-9]{9}$' and w->>'provider' in ('bkash','nagad','rocket','upay')
  )
  select provider, number, coalesce(array_remove(array_agg(distinct phone), null), '{}'), bool_or(listed)
    from n group by provider, number order by provider, number
$$;
revoke all on function public.payout_agent_numbers() from public, anon;
grant execute on function public.payout_agent_numbers() to authenticated, service_role;
