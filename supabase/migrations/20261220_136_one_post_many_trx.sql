-- 136: one Telegram post can claim every TrxID it shows, the first poster wins, and one transaction belongs to one post.
--
-- Why (owner 2026-12-20): a 777bajii history screenshot showed two refs (DLJ23YIL7O and DLJ33VKLXP). The judge took only
-- one of them, the other was later posted alone by another person, matched to him and paid out to him, although the
-- first post had shown it 1 h 38 min earlier. Owner: "yes but make sure duplicate and same transaction never get pass to
-- payout".
--
-- What changes:
--  * A post whose read words name two or more of our transactions (exact, or O/0 I/1 folding; never a one-character
--    guess) gets one extra claim row per extra transaction ("part" 1, 2, ... of the same message, parent_claim_id = the
--    post's own row). Each part is judged like a post of its own: matched, duplicate, conflict, held, paid.
--  * The post gets ONE reaction: 👍 if any part matched, 👎 if any part is a real conflict (switch on), else none.
--  * First poster wins: when a claim was posted BEFORE the person now holding its transaction, it takes the
--    transaction over, but only while that transaction is not in a live payout or a queued payout plan and was not
--    given by the owner. Otherwise it stays a conflict marked lost_first (no 👎, no warning; the owner sees why).
--  * HARD RULE: a unique index allows at most one claim in matched / paid / held per transaction, and an advisory lock
--    per transaction makes two judges of the same transaction wait for each other. Payouts were already one live payout
--    per transaction (payout_items_one_live) and one live plan per transaction (payout_plan_items); now the person a
--    transaction is named for can never be two people either.
--  * The bot names a transaction only for its holder (matched / paid / held), no longer for a duplicate.

alter table public.telegram_claims
  add column if not exists part smallint not null default 0,
  add column if not exists parent_claim_id uuid references public.telegram_claims(id),
  add column if not exists lost_first boolean not null default false;

create unique index if not exists telegram_claims_post_part on public.telegram_claims (chat_id, message_id, part);
alter table public.telegram_claims drop constraint if exists telegram_claims_chat_id_message_id_key1;
create index if not exists telegram_claims_parent_idx on public.telegram_claims (parent_claim_id) where parent_claim_id is not null;
create unique index if not exists telegram_claims_one_holder on public.telegram_claims (payment_id)
  where payment_id is not null and status in ('matched', 'paid', 'held');

-- tg_claim_add: a message's own row is part 0.
do $patch$
declare d text; n text;
begin
  select pg_get_functiondef('public.tg_claim_add(bigint,text,text,bigint,text,bigint,text,text,text,text,text,text,timestamptz)'::regprocedure) into d;
  if md5(d) <> '77fa3bd534cb77107d61cd6f98a065ca' then raise exception 'tg_claim_add changed since 135, re-read it'; end if;
  n := replace(d, 'on conflict (chat_id, message_id) do nothing', 'on conflict (chat_id, message_id, part) do nothing');
  n := replace(n, 'where chat_id = p_chat_id and message_id = p_message_id;', 'where chat_id = p_chat_id and message_id = p_message_id and part = 0;');
  if n = d or position('part = 0' in n) = 0 or position('message_id, part) do nothing' in n) = 0 then raise exception 'tg_claim_add patch did not apply'; end if;
  execute n;
end $patch$;

-- tg_claim_brief: the dashboard learns about parts and a lost first post.
do $patch$
declare d text; n text;
begin
  select pg_get_functiondef('public.tg_claim_brief(uuid)'::regprocedure) into d;
  n := replace(d, '''nf_undone'', c.nf_undone_at is not null,',
    '''nf_undone'', c.nf_undone_at is not null, ''part'', c.part, ''parent_claim_id'', c.parent_claim_id, ''lost_first'', c.lost_first,');
  if n = d then raise exception 'tg_claim_brief patch did not apply'; end if;
  execute n;
end $patch$;

-- The bot's name goes on a transaction only for the post that holds it.
create or replace function public.payment_name_from_claim(p_claim uuid)
 returns void
 language sql
 security definer
 set search_path to 'public'
as $function$
  insert into public.payment_names (payment_id, name, tg_user_id, claim_id, source)
  select c.payment_id, public.tg_person_name(c.tg_user_id), c.tg_user_id, c.id, 'telegram'
    from public.telegram_claims c
   where c.id = p_claim and c.payment_id is not null and c.status in ('matched', 'paid', 'held')
  on conflict (payment_id) do update
    set name = excluded.name, tg_user_id = excluded.tg_user_id, claim_id = excluded.claim_id, set_at = now()
    where public.payment_names.source = 'telegram';
$function$;

-- One reaction per post with parts: 👍 if any part matched, else 👎 if any part is a real conflict (switch on).
create or replace function public.tg_post_reaction(p_post uuid)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  p public.telegram_claims;
  v_warn boolean;
  v_kind text;
begin
  select * into p from public.telegram_claims where id = p_post;
  if not found or p.parent_claim_id is not null then return; end if;
  if not exists (select 1 from public.telegram_claims k where k.parent_claim_id = p.id) then return; end if;
  v_warn := coalesce((select conflict_warn from public.telegram_settings where id limit 1), true);
  select case when bool_or(status = 'matched') then 'up'
              when v_warn and bool_or(status = 'conflict' and not lost_first) then 'down' end
    into v_kind
    from public.telegram_claims where id = p.id or parent_claim_id = p.id;
  update public.telegram_claims
     set react_kind = coalesce(v_kind, react_kind),
         react_pending = case when v_kind is null then false
                              when v_kind is distinct from react_kind then true
                              when reacted_at is null then true
                              else react_pending end,
         reacted_at = case when v_kind is not null and v_kind is distinct from react_kind then null else reacted_at end
   where id = p.id;
  update public.telegram_claims set react_pending = false where parent_claim_id = p.id and react_pending;
end $function$;

revoke all on function public.tg_post_reaction(uuid) from public, anon, authenticated;

create or replace function public.tg_claim_judge2(p_claim uuid)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  c public.telegram_claims;
  f record;
  pay public.payments;
  earlier public.telegram_claims;
  cands text[];
  st text;
  note_ text;
  site text;
  paid boolean;
  v_warn boolean;
  v_kind text;
  v_post boolean;
  v_pays uuid[];
  v_hows text[];
  v_lost boolean := false;
  v_took uuid;
  v_child uuid;
  v_part smallint;
  v_trx text;
  x uuid;
  r record;
begin
  select * into c from public.telegram_claims where id = p_claim for update;
  if not found then return; end if;
  -- The owner's own decisions stand.
  if c.status = 'ignored' then return; end if;
  v_warn := coalesce((select conflict_warn from public.telegram_settings where id limit 1), true);
  cands := public.tg_trx_candidates(coalesce(c.text, '') || ' ' || coalesce(c.ocr_text, ''));
  site := case when c.parent_claim_id is null then public.tg_site_username(c.text) end;
  -- 136: a post with parts (or a part) gets one reaction for the whole post, set by tg_post_reaction.
  v_post := c.parent_claim_id is not null or exists (select 1 from public.telegram_claims k where k.parent_claim_id = c.id);
  if c.matched_how = 'owner' then
    select c.payment_id as payment_id, 'owner'::text as how, false as ambiguous into f;
  else
    -- 136: every word that alone names exactly one of our transactions (exact or O/0 I/1 folding, never a
    -- one-character guess) is a transaction this post shows.
    if c.parent_claim_id is null then
      select array_agg(q.payment_id order by q.ord), array_agg(q.how order by q.ord) into v_pays, v_hows
        from (select fp.payment_id, min(fp.how) as how, min(w.ord) as ord
                from unnest(cands) with ordinality w(t, ord)
                cross join lateral public.tg_find_payment(array[w.t]) fp
               where fp.payment_id is not null and fp.how in ('exact', 'normalized')
               group by fp.payment_id) q;
    end if;
    if coalesce(cardinality(v_pays), 0) >= 2 then
      -- The post's own row keeps the transaction it already has; the others become parts.
      if c.payment_id is not null and c.payment_id = any (v_pays) then
        select c.payment_id as payment_id, v_hows[array_position(v_pays, c.payment_id)] as how, false as ambiguous into f;
      else
        select v_pays[1] as payment_id, v_hows[1] as how, false as ambiguous into f;
      end if;
    else
      v_pays := null;
      select * into f from public.tg_find_payment(cands) limit 1;
    end if;
  end if;
  -- The site username typed in this message is remembered on the person (latest wins), unless it is the TrxID itself.
  if site is not null and (f.payment_id is null or upper(site) <> (select trx_id from public.payments where id = f.payment_id)) then
    update public.telegram_users set site_username = site where tg_user_id = c.tg_user_id;
    -- The person's name changed: the bot's names on their transactions follow (114; lost in 124, back in 126).
    update public.payment_names n set name = public.tg_person_name(c.tg_user_id), set_at = now() where n.tg_user_id = c.tg_user_id and n.source = 'telegram';
  else
    site := null;
  end if;
  if f.payment_id is null then
    if f.ambiguous then
      st := 'review'; note_ := 'the read fits more than one transaction (' || f.how || ')';
    elsif c.kind = 'photo' and c.ocr_status in ('none', 'pending') then
      st := 'new'; note_ := null;
    else
      st := 'unmatched'; note_ := case when cardinality(cands) = 0 then 'no TrxID in it' else 'none of these is a transaction of ours: ' || array_to_string(cands, ', ') end;
    end if;
    update public.telegram_claims set candidates = cands, site_username_seen = coalesce(site, site_username_seen), status = st, note = note_,
      payment_id = null, matched_how = null, matched_at = null, first_claim_id = null, lost_first = false,
      -- 127: a pending 👎 of a "payment not received" reply survives a re-judge that still finds nothing.
      react_pending = case when v_post then react_pending else (nf_trx is not null and react_kind = 'down' and reacted_at is null) end,
      warn_pending = false, unwarn_pending = (warn_message_id is not null)
     where id = c.id;
    if v_post then perform public.tg_post_reaction(coalesce(c.parent_claim_id, c.id)); end if;
    return;
  end if;
  -- 136: one judge at a time per transaction (in a fixed order), so two posts judged at the same moment cannot both take it.
  for x in select distinct y from unnest(coalesce(v_pays, array[f.payment_id])) y order by 1 loop
    perform pg_advisory_xact_lock(hashtext('tg_pay:' || x::text));
  end loop;
  select * into pay from public.payments where id = f.payment_id;
  paid := exists (select 1 from public.payout_items i where i.payment_id = pay.id and i.live);
  select * into earlier from public.telegram_claims
   where payment_id = f.payment_id and id <> c.id and status not in ('duplicate', 'conflict', 'ignored', 'unmatched', 'new')
   order by sent_at, created_at limit 1;
  -- 136: first poster wins, while the transaction is not paid out, not queued for payout and not given by the owner.
  if earlier.id is not null and earlier.tg_user_id <> c.tg_user_id and earlier.sent_at > c.sent_at then
    if paid or coalesce(earlier.matched_how, '') = 'owner'
       or exists (select 1 from public.payout_plan_items pi where pi.payment_id = pay.id and pi.live) then
      v_lost := true;
    else
      update public.telegram_claims set status = 'new', first_claim_id = null where id = earlier.id;
      v_took := earlier.id;
      earlier := null;
    end if;
  end if;
  if earlier.id is not null then
    st := case when earlier.tg_user_id = c.tg_user_id then 'duplicate' else 'conflict' end;
    note_ := case when st = 'duplicate' then 'same person already submitted this TrxID'
                  when v_lost then 'posted before ' || public.tg_person_name(earlier.tg_user_id) || ', but the transaction was already '
                       || case when coalesce(earlier.matched_how, '') = 'owner' then 'given to them by you'
                               when paid then 'paid out to them' else 'queued for payout to them' end
                  else 'another person submitted this TrxID first' end;
  elsif paid then
    st := 'paid'; note_ := 'already paid out';
  elsif pay.status = 'review' then
    st := 'held'; note_ := coalesce(pay.review_reason, 'held for review');
  elsif public.payment_counted(pay.status, pay.chain_status, pay.txn_type, pay.review_reason) then
    st := 'matched'; note_ := null;
  else
    st := 'review'; note_ := 'the transaction is ' || pay.status || coalesce(' (' || pay.review_reason || ')', '');
  end if;
  if st <> 'conflict' then v_lost := false; end if;
  -- The reaction this state asks for: 👍 on a match, 👎 on a conflict (while the switch is on, and never on a first
  -- poster who lost to a payout already made), nothing else.
  v_kind := case when st = 'matched' then 'up' when st = 'conflict' and v_warn and not v_lost then 'down' else null end;
  update public.telegram_claims
     set candidates = cands, site_username_seen = coalesce(site, site_username_seen),
         payment_id = f.payment_id, matched_how = coalesce(c.matched_how, f.how), matched_at = coalesce(matched_at, now()),
         status = st, note = note_, first_claim_id = earlier.id, lost_first = v_lost,
         -- A changed kind (👎 → 👍 after the owner's decision, or the reverse) is sent again; the same kind only once.
         -- 136: a post with parts is left to tg_post_reaction.
         react_kind = case when v_post then react_kind else coalesce(v_kind, react_kind) end,
         react_pending = case when v_post then react_pending
                              when v_kind is null then false
                              when v_kind is distinct from react_kind then true
                              when reacted_at is null then true
                              else react_pending end,
         reacted_at = case when not v_post and v_kind is not null and v_kind is distinct from react_kind then null else reacted_at end,
         -- The warning under a conflicting post, once; taken back (the bot deletes its own reply) when the post stops being a conflict.
         warn_pending = case when st = 'conflict' and v_warn and not v_lost and warned_at is null and warn_message_id is null then true
                             when st <> 'conflict' or v_lost then false
                             else warn_pending end,
         warn_swapped = case when st = 'conflict' then false else warn_swapped end,
         unwarn_pending = case when (st <> 'conflict' or v_lost) and warn_message_id is not null then true else unwarn_pending end,
         -- 127: the "payment not received" reply is taken back once the post means a transaction after all.
         nf_pending = false,
         nf_unsend_pending = case when nf_message_id is not null then true else nf_unsend_pending end
   where id = c.id;
  -- The bot's name on the transaction (114; lost in 124, back in 126). Never over an owner-typed name.
  perform public.payment_name_from_claim(c.id);
  -- 136: the claim that held the transaction is judged again (it now meets this earlier post: conflict or duplicate),
  -- and so is everyone else who pointed at the old holder.
  if v_took is not null then
    perform public.tg_claim_judge2(v_took);
    for r in select k.id from public.telegram_claims k
              where k.payment_id = pay.id and k.id not in (c.id, v_took) and k.status in ('duplicate', 'conflict')
              order by k.sent_at, k.created_at loop
      perform public.tg_claim_judge2(r.id);
    end loop;
    insert into public.events (kind, provider, detail) values ('telegram_first_poster', pay.provider,
      jsonb_build_object('claim', c.id, 'took_from', v_took, 'payment', pay.id, 'trx_id', pay.trx_id));
  end if;
  -- 136: the other transactions this post shows become parts of it, each judged on its own.
  if v_pays is not null then
    foreach x in array v_pays loop
      continue when x = f.payment_id;
      select trx_id into v_trx from public.payments where id = x;
      v_child := null;
      select k.id into v_child from public.telegram_claims k where k.parent_claim_id = c.id and k.text = v_trx limit 1;
      if v_child is null then
        select coalesce(max(k.part), 0) + 1 into v_part from public.telegram_claims k where k.chat_id = c.chat_id and k.message_id = c.message_id;
        insert into public.telegram_claims (chat_id, message_id, part, parent_claim_id, media_group_id, tg_user_id, kind, file_id,
                                            file_unique_id, text, sent_at, ocr_status, ocr_at)
        values (c.chat_id, c.message_id, v_part, c.id, c.media_group_id, c.tg_user_id, c.kind, c.file_id,
                c.file_unique_id, v_trx, c.sent_at, case when c.kind = 'photo' then 'done' else 'none' end, now())
        returning id into v_child;
      end if;
      perform public.tg_claim_judge2(v_child);
    end loop;
  end if;
  if v_post or v_pays is not null then perform public.tg_post_reaction(coalesce(c.parent_claim_id, c.id)); end if;
end $function$;

-- A post that names a transaction whose SMS comes later is judged again then, also a post that already matched
-- another of its transactions (so the late one becomes its part).
create or replace function public.tg_follow_new_payment()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare r record; k text;
begin
  k := public.hub_trx_norm(new.trx_id);
  if k = '' then return new; end if;
  for r in
    select c.id from public.telegram_claims c
     where (c.status in ('unmatched', 'review')
            or (c.parent_claim_id is null and c.status <> 'ignored' and cardinality(c.candidates) >= 2))
       and c.created_at > now() - interval '3 days'
       and exists (select 1 from unnest(coalesce(c.candidates, '{}'::text[])) x where public.hub_trx_norm(x) = k)
     order by c.created_at
  loop
    perform public.tg_claim_judge2(r.id);
  end loop;
  return new;
exception when others then
  return new;
end $function$;
