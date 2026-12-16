-- Owner 2026-12-16: "fair make an option where i can remove the ignor on that transactiion for payout if i want to
-- on payout page it become eligable for payout" -- after asking why 76HHQYMR was ignored (not_ours: Nagad SIM 1,
-- no Nagad wallet saved on that SIM in the app). Narrow, reversible override: the payment stays exactly as it is
-- (ignored, not in totals/commission/ledger/chain checks), but the owner can mark it eligible for the Payout page
-- specifically. Scoped tightly to review_reason = 'not_ours' only, so it can never bypass a fake-SMS hold
-- (balance_chain_mismatch, not_in_bkash_app, review, etc.).

alter table public.payments
  add column payout_override boolean not null default false,
  add column payout_override_note text,
  add column payout_override_by uuid,
  add column payout_override_at timestamptz;

create or replace function public.set_payout_override(p_payment uuid, p_on boolean, p_note text default null)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare p public.payments; v_note text;
begin
  if not public.is_admin() then raise exception 'not allowed'; end if;
  select * into p from public.payments where id = p_payment;
  if p.id is null then raise exception 'transaction not found'; end if;
  if coalesce(p.review_reason, '') <> 'not_ours' then
    raise exception 'this option is only for a payment ignored as "not one of this phone''s wallets"';
  end if;
  if p_on then
    v_note := nullif(trim(coalesce(p_note, '')), '');
    if v_note is null then raise exception 'say why this one really is yours (a short note)'; end if;
    update public.payments set payout_override = true, payout_override_note = left(v_note, 300),
      payout_override_by = auth.uid(), payout_override_at = now() where id = p_payment;
  else
    update public.payments set payout_override = false, payout_override_note = null,
      payout_override_by = null, payout_override_at = null where id = p_payment;
  end if;
  insert into public.events (kind, payment_id, detail)
  values ('payout_override_set', p_payment, jsonb_build_object('on', p_on, 'note', p_note, 'by', auth.uid()));
end $$;
revoke all on function public.set_payout_override(uuid, boolean, text) from public, anon, authenticated;
grant execute on function public.set_payout_override(uuid, boolean, text) to authenticated;

-- Bypass, when overridden, is placed between the not_ours check and payment_counted: it skips straight to the
-- "already paid out" test, so nothing else about eligibility (type, duplicate payout) is loosened.
create or replace function public.payout_refusal(p_payment uuid)
returns text
language sql
stable security definer
set search_path to 'public'
as $$
  select case
    when p.id is null then 'not found'
    when coalesce(p.review_reason, '') = 'not_ours' and not coalesce(p.payout_override, false) then 'not one of this phone''s wallets'
    when p.txn_type not in ('cash_out', 'send_money_received', 'payment_received') then 'not money received'
    when coalesce(p.review_reason, '') = 'not_ours' and coalesce(p.payout_override, false) then
      case when exists (select 1 from public.payout_items i where i.payment_id = p.id and i.live) then 'already paid out' else null end
    when not public.payment_counted(p.status, p.chain_status, p.txn_type, p.review_reason) then 'held for review'
    when exists (select 1 from public.payout_items i where i.payment_id = p.id and i.live) then 'already paid out'
    else null end
  from (select 1) one left join public.payments p on p.id = p_payment;
$$;

create or replace function public.payout_refusal_manual(p_payment uuid)
returns text
language sql
stable security definer
set search_path to 'public'
as $$
  select case
    when p.id is null then 'not found'
    when coalesce(p.review_reason, '') = 'not_ours' and not coalesce(p.payout_override, false) then 'not one of this phone''s wallets'
    when p.txn_type not in ('cash_out', 'send_money_received', 'payment_received') then 'not money received'
    when coalesce(p.review_reason, '') = 'not_ours' and coalesce(p.payout_override, false) then
      case when exists (select 1 from public.payout_items i where i.payment_id = p.id and i.live) then 'already paid out' else null end
    when p.status = 'ignored' then 'ignored'
    when p.status <> 'review' and not public.payment_counted(p.status, p.chain_status, p.txn_type, p.review_reason) then 'not counted'
    when exists (select 1 from public.payout_items i where i.payment_id = p.id and i.live) then 'already paid out'
    else null end
  from (select 1) one left join public.payments p on p.id = p_payment;
$$;
