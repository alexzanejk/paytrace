\set ON_ERROR_STOP on
begin;
set local request.jwt.claims='{"role":"service_role"}';
update telegram_operator_config set enabled=true,group_chat_id=-123 where id;
insert into telegram_settings(id,group_chat_id) values(true,-123) on conflict(id) do update set group_chat_id=-123;
do $$
declare m jsonb; a jsonb; b jsonb; n integer;
begin
  m:=jsonb_build_object('chat',jsonb_build_object('id',-123,'type','supergroup'),'from',jsonb_build_object('id',90001),'message_id',90001,'date',extract(epoch from now())::bigint,'caption','রিজেট করেন');
  a:=tg_operator_image_enqueue(m,'fake-photo');
  assert a->>'code'='pending','enqueue';
  b:=tg_operator_image_enqueue(m,'fake-photo');
  assert a=b,'duplicate enqueue retains original id';
  b:=tg_operator_image_enqueue(m,'different-photo');
  assert b->>'code'='conflict','same message cannot switch photo';
  b:=tg_operator_image_enqueue(jsonb_set(m,'{chat,id}','-999'),'fake-photo');
  assert b->>'code'='disabled','group bound';
  select count(*) into n from tg_operator_image_next(2);
  assert n=1,'first worker claim';
  select count(*) into n from tg_operator_image_next(2);
  assert n=0,'second worker cannot lease same image';
  perform tg_operator_image_done((a->>'id')::uuid,'Ref: WD-201329',true);
  perform tg_operator_image_done((a->>'id')::uuid,'Ref: WD-999999',true);
  assert (select ocr_text from telegram_operator_images where id=(a->>'id')::uuid)='Ref: WD-201329','OCR frozen on first completion';
  select count(*) into n from tg_operator_image_ready();
  assert n=1,'ready for dispatch';
  select count(*) into n from tg_operator_image_ready();
  assert n=0,'ready delivery leased';
  update telegram_operator_images set done=true where id=(a->>'id')::uuid;
  update telegram_operator_images set lease_until=now()-interval '1 minute' where id=(a->>'id')::uuid;
  select count(*) into n from tg_operator_image_ready();
  assert n=0,'completed image never replayed';
  -- Exhausted worker lease becomes a clarification, not a lost request.
  m:=jsonb_set(m,'{message_id}','90002');
  a:=tg_operator_image_enqueue(m,'second-photo');
  update telegram_operator_images set tries=2,lease_until=now()-interval '1 minute' where id=(a->>'id')::uuid;
  perform tg_operator_image_next(2);
  assert (select ocr_text from telegram_operator_images where id=(a->>'id')::uuid)='','exhausted OCR resolves unavailable';
  assert not has_table_privilege('anon','telegram_operator_images','select'),'anon cannot read';
  assert not has_table_privilege('authenticated','telegram_operator_images','update'),'users cannot modify';
  assert not has_function_privilege('authenticated','tg_operator_image_enqueue(jsonb,text)','execute'),'enqueue service only';
  for n in 90003..90010 loop
    b:=tg_operator_image_enqueue(jsonb_set(m,'{message_id}',to_jsonb(n)),'photo');
    assert b->>'code'='pending','within OCR limit';
  end loop;
  b:=tg_operator_image_enqueue(jsonb_set(m,'{message_id}','90011'),'photo');
  assert b->>'code'='rate_limited','bounded image processing';
  update telegram_operator_config set enabled=false where id;
  select count(*) into n from tg_operator_image_ready();
  assert n=0,'disabled configuration cannot drain';
end $$;
-- The existing site adapter and rejection RPC are used unchanged, against local fixture accounts only.
do $$
declare r jsonb; result jsonb; before_balance numeric;
begin
  update telegram_operator_config set enabled=true where id;
  select balance into before_balance from wallets where user_id='11111111-1111-1111-1111-111111111111';
  insert into transactions(user_id,type,amount,status,reference_code,method) values
    ('11111111-1111-1111-1111-111111111111','withdraw',50,'pending','WD-901329','bkash');
  r:=request_test(99001,'{"kind":"reject","uid":"t111111111","reference":"wd-901329","reason":"fixture screenshot rejection"}');
  assert paytrace_operator_execute(request_test(99000,'{"kind":"reject","uid":"t222222222","reference":"wd-901329","reason":"fixture"}'))->>'code'='not_found','wrong UID never rejects';
  result:=paytrace_operator_execute(r);
  assert result->>'code'='ok','existing rejection RPC';
  assert (paytrace_operator_execute(r)->>'duplicate')::boolean,'same OCR request retry duplicate';
  assert (select balance=before_balance+50 from wallets where user_id='11111111-1111-1111-1111-111111111111'),'exactly one existing refund';
  assert (select status='rejected' from transactions where reference_code='WD-901329'),'one pending target rejected';
end $$;
rollback;
\echo operator image queue dedup, identity, leases, immutable OCR and permissions passed
