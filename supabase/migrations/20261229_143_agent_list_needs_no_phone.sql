-- 143: the agent list is the main source, the phone only a second one (owner 2026-12-29: "phone does not matter, our system is
-- more of data"). Found the same day: rubel's phone was removed at 6:11 PM Dhaka, while the bKash SMS of its agent wallet
-- 01704241450 kept arriving on the Pixel 4 (filed "not ours" there). The list had those payments, but agent_act step 0 and
-- agent_overrule (a) skipped any entry whose agent number no APPROVED phone holds ("continue when dev is null"), so real
-- Cash Outs stayed ignored and the screenshots were never matched. Now such a payment is rescued anyway and carries no
-- phone (device_id null, sim_slot null: no partner earns commission on another wallet's money); a phone that does hold the
-- number still gets it, as before. agent_payment_from_entry already worked without a phone. Both functions are patched in
-- place from their live text (md5 checked), so nothing else in them changes.
do $$
declare d text; n text;
begin
  select pg_get_functiondef('public.agent_act'::regproc) into d;
  if md5(d) <> 'e634b4c7155b41f28575764c8710e154' then raise exception 'agent_act changed since 142, re-read it first'; end if;
  n := replace(d, E'    continue when dev is null; -- the list names an agent wallet no approved phone of ours holds\n', '');
  n := replace(n, E'           device_id = dev, sim_slot = coalesce(public.sim_of_wallet(dev, p.provider), sim_slot)\n     where id = p.id and status = ''ignored'';',
                  E'           device_id = dev, sim_slot = case when dev is null then null else coalesce(public.sim_of_wallet(dev, p.provider), sim_slot) end\n     where id = p.id and status = ''ignored'';');
  if n = d or position('continue when dev is null' in n) > 0 or position('case when dev is null then null else coalesce' in n) = 0 then
    raise exception 'agent_act patch did not apply';
  end if;
  execute n;

  select pg_get_functiondef('public.agent_overrule'::regproc) into d;
  if md5(d) <> '1bab5fa8484e42389b9e745ed1c5c364' then raise exception 'agent_overrule changed, re-read it first'; end if;
  n := replace(d, E'    dev := public.agent_device_for(a.provider, a.agent_number, p.device_id);\n    continue when dev is null;\n',
                  E'    dev := public.agent_device_for(a.provider, a.agent_number, p.device_id);\n');
  n := replace(n, E'sim_slot = coalesce(public.sim_of_wallet(dev, p.provider), sim_slot),',
                  E'sim_slot = case when dev is null then null else coalesce(public.sim_of_wallet(dev, p.provider), sim_slot) end,');
  if n = d or position('continue when dev is null' in n) > 0 or position('case when dev is null then null else coalesce' in n) = 0 then
    raise exception 'agent_overrule patch did not apply';
  end if;
  execute n;
end $$;
