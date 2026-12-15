-- Operator screenshots are deliberately separate from payment receipt claims.
create table public.telegram_operator_images (
  id uuid primary key default gen_random_uuid(),
  chat_id bigint not null, message_id bigint not null, sender_id bigint not null,
  message jsonb not null, file_id text not null,
  created_at timestamptz not null default now(),
  lease_until timestamptz not null default now(), tries integer not null default 0,
  ocr_text text, done boolean not null default false,
  unique(chat_id,message_id)
);
alter table public.telegram_operator_images enable row level security;
revoke all on public.telegram_operator_images from public,anon,authenticated;
grant select,update on public.telegram_operator_images to service_role;
create index telegram_operator_images_pending_idx on public.telegram_operator_images(lease_until,created_at) where not done;
create index telegram_operator_images_sender_idx on public.telegram_operator_images(sender_id,created_at desc);

create function public.tg_operator_image_enqueue(p_message jsonb,p_file_id text) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare cfg telegram_operator_config%rowtype; img telegram_operator_images%rowtype;
  cid bigint; mid bigint; sid bigint; sent timestamptz;
begin
  if coalesce(auth.jwt()->>'role','')<>'service_role' then raise exception 'service only'; end if;
  select * into cfg from telegram_operator_config where id;
  cid:=(p_message#>>'{chat,id}')::bigint; mid:=(p_message->>'message_id')::bigint; sid:=(p_message#>>'{from,id}')::bigint;
  sent:=to_timestamp((p_message->>'date')::double precision);
  if not coalesce(cfg.enabled,false) or cid is distinct from cfg.group_chat_id or
     cid is distinct from (select group_chat_id from telegram_settings where id) then return jsonb_build_object('code','disabled'); end if;
  if coalesce(mid<=0,true) or coalesce(sid<=0,true) or sent is null or sent<now()-interval '5 minutes' or sent>now()+interval '30 seconds' or
     coalesce(p_message#>>'{chat,type}','') not in ('group','supergroup') or coalesce((p_message#>>'{from,is_bot}')::boolean,false) or
     p_message ?| array['sender_chat','forward_origin','forward_date'] or length(coalesce(p_file_id,'')) not between 1 and 512 or length(p_message::text)>20000
  then return jsonb_build_object('code','invalid'); end if;
  perform pg_advisory_xact_lock(hashtextextended('tg-operator-image:'||cid||':'||mid,0));
  select * into img from telegram_operator_images where chat_id=cid and message_id=mid;
  if found then
    if img.message<>p_message or img.file_id<>p_file_id then return jsonb_build_object('code','conflict'); end if;
  else
    perform pg_advisory_xact_lock(hashtextextended('tg-operator-image-sender:'||sid,0));
    if (select count(*) from telegram_operator_images where sender_id=sid and created_at>now()-interval '1 minute')>=10 then return jsonb_build_object('code','rate_limited'); end if;
    insert into telegram_operator_images(chat_id,message_id,sender_id,message,file_id) values(cid,mid,sid,p_message,p_file_id) returning * into img;
  end if;
  return jsonb_build_object('code',case when img.done then 'done' when img.ocr_text is null then 'pending' else 'ready' end,'id',img.id,'text',img.ocr_text);
end; $$;

create function public.tg_operator_image_next(p_limit integer default 2)
returns table(id uuid,file_id text,tries integer)
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if coalesce(auth.jwt()->>'role','')<>'service_role' then raise exception 'service only'; end if;
  -- Abandoned/expired OCR must reach the clarification path, never disappear indefinitely.
  update telegram_operator_images i set ocr_text='',lease_until=now()
    where not i.done and i.ocr_text is null and i.lease_until<=now()
      and (i.tries>=2 or to_timestamp((i.message->>'date')::double precision)<now()-interval '5 minutes');
  return query update telegram_operator_images i set lease_until=now()+interval '3 minutes',tries=i.tries+1
  where i.id in (
    select x.id from telegram_operator_images x
    join telegram_operator_config c on c.id and c.enabled and c.group_chat_id=x.chat_id
    join telegram_settings s on s.id and s.group_chat_id=c.group_chat_id
    where not x.done and x.ocr_text is null and x.lease_until<=now()
    order by x.created_at limit greatest(1,least(2,p_limit)) for update of x skip locked
  ) returning i.id,i.file_id,i.tries;
end; $$;

create function public.tg_operator_image_done(p_id uuid,p_text text,p_ok boolean) returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if coalesce(auth.jwt()->>'role','')<>'service_role' then raise exception 'service only'; end if;
  -- Freeze the first result so retries cannot change the signed request under the same message id.
  update telegram_operator_images set ocr_text=case when p_ok then left(coalesce(p_text,''),4000) else '' end,lease_until=now()
    where id=p_id and ocr_text is null and not done;
  return exists(select 1 from telegram_operator_images where id=p_id);
end; $$;

create function public.tg_operator_image_ready() returns setof public.telegram_operator_images
language sql security definer set search_path=public,pg_temp as $$
  update telegram_operator_images i set lease_until=now()+interval '60 seconds'
  where i.id in (
    select x.id from telegram_operator_images x
    join telegram_operator_config c on c.id and c.enabled and c.group_chat_id=x.chat_id
    join telegram_settings s on s.id and s.group_chat_id=c.group_chat_id
    where coalesce(auth.jwt()->>'role','')='service_role' and not x.done and x.ocr_text is not null and x.lease_until<=now()
    order by x.created_at limit 2 for update of x skip locked
  ) returning i.*;
$$;
revoke all on function public.tg_operator_image_enqueue(jsonb,text),public.tg_operator_image_next(integer),public.tg_operator_image_done(uuid,text,boolean),public.tg_operator_image_ready() from public,anon,authenticated;
grant execute on function public.tg_operator_image_enqueue(jsonb,text),public.tg_operator_image_next(integer),public.tg_operator_image_done(uuid,text,boolean),public.tg_operator_image_ready() to service_role;
