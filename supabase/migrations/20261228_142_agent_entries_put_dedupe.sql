-- 142: the agent list's changes feed can carry the same entry twice in one page (its old and its new version). A single
-- INSERT ... ON CONFLICT DO UPDATE refuses a statement that touches one row twice ("cannot affect row a second time"), so from
-- 2026-12-27 09:20 UTC every page was refused and nothing was saved for any agent number. Now only the newest copy of each entry
-- in a page is kept (highest sequence; on a tie a deleted copy wins), and the rest of the function is unchanged (text of 132).
create or replace function public.agent_entries_put(p_rows jsonb, p_journal text)
 returns integer
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare n integer;
begin
  insert into public.agent_entries as t (entry_id, journal_id, sequence, deleted, provider, agent_number, transaction_id,
       trx_norm, kind, source_category, direction, amount, fee, commission, counterparty, status, occurred_at,
       observed_at, recorded_at)
  select distinct on (r->>'entry_id')
         r->>'entry_id', p_journal, (r->>'sequence')::bigint, coalesce((r->>'deleted')::boolean, false),
         r->>'provider', r->>'agent_number', r->>'transaction_id', public.hub_trx_norm(coalesce(r->>'transaction_id', '')),
         r->>'kind', r->>'source_category', r->>'direction', (r->>'amount')::numeric, (r->>'fee')::numeric,
         (r->>'commission')::numeric, r->>'counterparty', r->>'status', (r->>'occurred_at')::timestamptz,
         (r->>'observed_at')::timestamptz, (r->>'recorded_at')::timestamptz
    from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) r
   where r->>'entry_id' ~ '^txe_[0-9a-f]{16,128}$' and r->>'sequence' ~ '^[0-9]+$'
   order by r->>'entry_id', (r->>'sequence')::bigint desc, coalesce((r->>'deleted')::boolean, false) desc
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
end $function$;
