create table public.telegram_operator_config (
  id boolean primary key default true check(id), enabled boolean not null default false,
  group_chat_id bigint, endpoint text,
  signing_secret text check(signing_secret is null or length(signing_secret)>=64)
);
insert into public.telegram_operator_config(id) values(true);
alter table public.telegram_operator_config enable row level security;
revoke all on public.telegram_operator_config from public,anon,authenticated;
grant select,update on public.telegram_operator_config to service_role;

create table public.telegram_operator_jobs (
  chat_id bigint not null, message_id bigint not null, sender_id bigint not null,
  request jsonb not null, created_at timestamptz not null default now(),
  lease_until timestamptz not null default now(), reply_text text,
  reply_sent boolean not null default false, reply_attempts integer not null default 0,
  reply_lease_until timestamptz not null default now(), primary key(chat_id,message_id)
);
alter table public.telegram_operator_jobs enable row level security;
revoke all on public.telegram_operator_jobs from public,anon,authenticated;
grant select,update on public.telegram_operator_jobs to service_role;
create index telegram_operator_sender_idx on public.telegram_operator_jobs(sender_id,created_at desc);

create function public.tg_operator_claim(p_request jsonb,p_retry boolean default false) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare cfg public.telegram_operator_config%rowtype; job public.telegram_operator_jobs%rowtype; cid bigint;mid bigint;sid bigint;
begin
  if coalesce(auth.jwt()->>'role','')<>'service_role' then raise exception 'service only'; end if;
  select * into cfg from telegram_operator_config where id;
  cid:=(p_request->>'chat_id')::bigint;mid:=(p_request->>'message_id')::bigint;sid:=(p_request->>'sender_id')::bigint;
  if not coalesce(cfg.enabled,false) or cid is distinct from cfg.group_chat_id or
    cid is distinct from (select group_chat_id from telegram_settings where id) or coalesce(sid<=0,true) or coalesce(mid<=0,true) then return jsonb_build_object('code','disabled'); end if;
  perform pg_advisory_xact_lock(hashtextextended('tg-operator:'||cid||':'||mid,0));
  select * into job from telegram_operator_jobs where chat_id=cid and message_id=mid for update;
  if found then
    if job.request<>p_request or job.sender_id<>sid then return jsonb_build_object('code','conflict'); end if;
    if job.lease_until>now() then return jsonb_build_object('code','busy'); end if;
    if job.reply_text is not null and not p_retry then return jsonb_build_object('code','done'); end if;
    update telegram_operator_jobs set lease_until=now()+interval '60 seconds',reply_sent=false,reply_attempts=0 where chat_id=cid and message_id=mid;
  else
    perform pg_advisory_xact_lock(hashtextextended('tg-operator-sender:'||sid,0));
    if (select count(*) from telegram_operator_jobs where sender_id=sid and created_at>now()-interval '1 minute')>=30 then return jsonb_build_object('code','rate_limited'); end if;
    insert into telegram_operator_jobs(chat_id,message_id,sender_id,request,lease_until) values(cid,mid,sid,p_request,now()+interval '60 seconds');
  end if;
  return jsonb_build_object('code','claimed');
end; $$;
revoke all on function public.tg_operator_claim(jsonb,boolean) from public,anon,authenticated;
grant execute on function public.tg_operator_claim(jsonb,boolean) to service_role;

create function public.tg_operator_reply_next() returns table(chat_id bigint,message_id bigint,reply_text text)
language sql security definer set search_path=public,pg_temp as $$
  update public.telegram_operator_jobs j set reply_lease_until=now()+interval '60 seconds',reply_attempts=reply_attempts+1
  where (j.chat_id,j.message_id) in (
    select x.chat_id,x.message_id from public.telegram_operator_jobs x
    join public.telegram_operator_config c on c.id and c.enabled and c.group_chat_id=x.chat_id
    join public.telegram_settings s on s.id and s.group_chat_id=c.group_chat_id
    where coalesce(auth.jwt()->>'role','')='service_role' and x.reply_text is not null and not x.reply_sent
      and x.reply_attempts<5 and x.reply_lease_until<=now() order by x.created_at limit 3 for update of x skip locked
  ) returning j.chat_id,j.message_id,j.reply_text;
$$;
revoke all on function public.tg_operator_reply_next() from public,anon,authenticated;
grant execute on function public.tg_operator_reply_next() to service_role;
