import assert from 'node:assert/strict';
import { parseOperatorRequest, eligibleMessage, activeMember, formatOperatorResult } from '../supabase/functions/telegram/operatorRequests.ts';
const uid='tce2eb273b';
for (const text of [`add 1000 taka to uid ${uid}`,`UID ${uid} 1000 টাকা যোগ করুন`,`uid ${uid} 1000 taka add kore den`]) {
  const r=parseOperatorRequest(text); assert.equal(r?.kind,'adjust'); assert.equal(r?.uid,uid); assert.equal(r?.amount_minor,100000);
}
assert.equal(parseOperatorRequest(`deduct 50.25 from UID ${uid}`)?.amount_minor,-5025);
assert.equal(parseOperatorRequest(`UID ${uid} ১,০০০ টাকা যোগ করুন`)?.amount_minor,100000);
for(const t of [`don't add 1000 to uid ${uid}`,`add 1000 or 2000 to uid ${uid}`,`add -100 to uid ${uid}`,`add 1e3 to uid ${uid}`,`add 100.123 to uid ${uid}`,`add 1000 to uid ${uid} and uid tabcdef123`,`add 1000 to uid ${uid} then unlock`,`if he pays add 1000 to uid ${uid}`]) assert.equal(parseOperatorRequest(t)?.kind,'clarify',t);
assert.equal(parseOperatorRequest('add 1000 taka')?.kind,'clarify');
assert.equal(parseOperatorRequest(`UID ${uid} balance koto`)?.kind,'account');
assert.equal(parseOperatorRequest(`check withdrawal uid ${uid}`)?.kind,'transactions');
assert.equal(parseOperatorRequest(`uid ${uid} deposit missing trx DKJ9NWWLEH`)?.kind,'deposit_check');
assert.equal(parseOperatorRequest(`approve withdrawal uid ${uid} ref WD123`)?.kind,'approve');
assert.equal(parseOperatorRequest(`reject uid ${uid} ref WD123 reason wrong request`)?.kind,'reject');
assert.equal(parseOperatorRequest(`unlock uid ${uid}`)?.kind,'unlock');
assert.equal(parseOperatorRequest(`lock uid ${uid} reason account review`)?.kind,'lock');
assert.equal(parseOperatorRequest(`reset withdrawal pin uid ${uid}`)?.kind,'reset_pin');
assert.equal(parseOperatorRequest('pending withdrawals')?.kind,'pending');
assert.equal(parseOperatorRequest('hello team'),null);
assert.equal(parseOperatorRequest('DKJ9NWWLEH'),null);
const m={chat:{id:-123,type:'supergroup'},from:{id:25},message_id:100,date:1000};
assert.equal(eligibleMessage(m,-123,1001),true);
for (const change of [{chat:{id:25,type:'private'}},{chat:{id:-124,type:'supergroup'}},{from:{id:25,is_bot:true}},{sender_chat:{id:-123}},{forward_origin:{}},{date:0},{date:2000},{from:undefined}]) assert.equal(eligibleMessage({...m,...change},-123,1001),false);
assert.equal(activeMember({status:'member'}),true); assert.equal(activeMember({status:'administrator'}),true);
assert.equal(activeMember({status:'restricted',is_member:true}),true); assert.equal(activeMember({status:'left'}),false);
assert.equal(activeMember({status:'restricted',is_member:false}),false);
assert.match(formatOperatorResult({code:'ok',kind:'account',uid,balance:'0'}),/০\.০০/);
assert.doesNotMatch(formatOperatorResult({code:'ok',kind:'account',uid,balance:null}),/৳০\.০০/);
assert.match(formatOperatorResult({code:'ok',kind:'approve',uid}),/সম্পন্ন হিসেবে চিহ্নিত/);
assert.match(formatOperatorResult({code:'ok',kind:'approve',uid}),/বাইরে টাকা পাঠানো হয়েছে বলে নিশ্চিত করা হচ্ছে না/);
console.log('operator request parser, group boundaries and display checks passed');
for(const t of [`did you add 1000 to uid ${uid}?`,`no add 1000 to uid ${uid}`,`stop add 1000 to uid ${uid}`,`uid ${uid} 1000 taka add korben na`,`uid ${uid} 1000 taka add koro na`,`do not unlock uid ${uid}`]) assert.equal(parseOperatorRequest(t)?.kind,'clarify',t);
for(const t of ['Deposit 500 bkash trx DKJ9NWWLEH','Your account has been credited with BDT 500. TrxID DKJ9NWWLEH','received 500 nagad DKJ9NWWLEH']) assert.equal(parseOperatorRequest(t),null,t);
for(const t of [`Should we add 1000 taka to UID ${uid}?`,`UID ${uid} 1000 টাকা যোগ করা হয়নি`,`যোগাযোগ করুন UID ${uid} 1000 টাকা`,`lock and unlock UID ${uid} reason account review`,`someone wants to add 1000 to UID ${uid}`]) assert.equal(parseOperatorRequest(t)?.kind,'clarify',t);
assert.equal(parseOperatorRequest(`approve withdrawal uid ${uid} ref 00000000-0000-0000-0000-000000000001`)?.kind,'approve');
assert.equal(parseOperatorRequest(`add 1000 to UID ${uid} ref task123`)?.reference,'task123');
// Lock requests use the existing panel default unless staff supplies a reason.
const defaultLockReason='অস্বাভাবিক গেম কার্যকলাপ শনাক্ত হয়েছে';
for(const text of [`lock UID ${uid}`,`partial lock UID ${uid}`,`UID ${uid} লক করুন`]) {
  const result=parseOperatorRequest(text);
  assert.ok(result?.kind==='lock'||result?.kind==='partial',text);
  assert.equal(result?.reason,defaultLockReason,text);
}
assert.equal(parseOperatorRequest(`lock UID ${uid} reason account review`)?.reason,'account review');
assert.equal(parseOperatorRequest(`reject UID ${uid} ref WD123`)?.kind,'clarify');
assert.equal(parseOperatorRequest(`unlock UID ${uid}`)?.reason,undefined);
for(const code of ['disabled','forbidden','not_found','ambiguous','invalid','expired','conflict','unverified','not_pending','failed','unavailable','rate_limited']) {
 const text=formatOperatorResult({code});assert.match(text,/[\u0980-\u09ff]/);assert.doesNotMatch(text,/Operator|request|permission|Reply|Retry/);
}
for(const kind of ['adjust','account','lock','partial','unlock','reset_pin','approve','reject','deposit_check','transactions']) {
 const text=formatOperatorResult({code:'ok',kind,status:'limited',balance:0,delta:100,duplicate:true,verification:'verified; already credited'});
 assert.match(text,/[\u0980-\u09ff]/);assert.doesNotMatch(text,/Already processed|Balance:|Account status|No matching|not checked|verified;|Manual adjustment/);
}
