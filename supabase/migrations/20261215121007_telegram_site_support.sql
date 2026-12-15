alter table public.telegram_settings add column site_support_enabled boolean not null default false;
create table public.telegram_support_sessions (
 telegram_id bigint primary key, token text not null, uid text not null, expires_at timestamptz not null
);
create table public.telegram_support_jobs (
 chat_id bigint not null,message_id bigint not null,telegram_id bigint not null,
 created_at timestamptz not null default now(), outcome text,
 primary key(chat_id,message_id)
);
create index telegram_support_jobs_rate on public.telegram_support_jobs(telegram_id,created_at desc);
alter table public.telegram_support_sessions enable row level security;
alter table public.telegram_support_jobs enable row level security;
revoke all on public.telegram_support_sessions,public.telegram_support_jobs from public,anon,authenticated;
grant all on public.telegram_support_sessions,public.telegram_support_jobs to service_role;
create function public.tg_support_start(p_chat bigint,p_message bigint,p_user bigint) returns text language plpgsql security definer set search_path='' as $$
declare n integer;
begin
 if coalesce(auth.jwt()->>'role','')<>'service_role' then raise exception 'Access denied'; end if;
 if not exists(select 1 from public.telegram_settings where id and site_support_enabled and group_chat_id=p_chat) then return 'disabled'; end if;
 perform pg_catalog.pg_advisory_xact_lock(p_user);
 if exists(select 1 from public.telegram_support_jobs where chat_id=p_chat and message_id=p_message) then return 'duplicate'; end if;
 if (select count(*) from public.telegram_support_jobs where telegram_id=p_user and created_at>now()-interval '1 minute')>=6 then return 'limited'; end if;
 insert into public.telegram_support_jobs(chat_id,message_id,telegram_id) values(p_chat,p_message,p_user) on conflict do nothing;
 get diagnostics n=row_count;
 return case when n=1 then 'ok' else 'duplicate' end;
end $$;
revoke all on function public.tg_support_start(bigint,bigint,bigint) from public,anon,authenticated;
grant execute on function public.tg_support_start(bigint,bigint,bigint) to service_role;
