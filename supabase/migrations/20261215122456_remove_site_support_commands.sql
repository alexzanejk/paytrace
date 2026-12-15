-- Remove only the unwanted site-support metadata; preserve the original group bot.
drop function public.tg_support_start(bigint,bigint,bigint);
drop table public.telegram_support_sessions;
drop table public.telegram_support_jobs;
alter table public.telegram_settings drop column site_support_enabled;
