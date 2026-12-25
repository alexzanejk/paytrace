-- 138: a commission payment may be sent from a Rocket (or Upay) agent wallet.
-- Migration 077 let create_commission_pay accept Rocket, but the table's own check
-- (from 068) still allowed only bkash/nagad, so paying from Rocket failed with
-- "violates check constraint commission_pays_provider_check". payouts already allowed all four.
alter table public.commission_pays add constraint commission_pays_provider_check2
  check (provider is null or provider in ('bkash','nagad','rocket','upay'));
alter table public.commission_pays drop constraint if exists commission_pays_provider_check;
