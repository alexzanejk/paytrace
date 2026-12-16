import assert from 'node:assert/strict';
import {handleOperatorMessage,type OperatorDeps,type OperatorEnvelope} from '../supabase/functions/telegram/operatorHandler.ts';
const now=1800000000;
const message={chat:{id:-123,type:'supergroup'},from:{id:25,username:'staff'},message_id:100,date:now,text:'add 1000 taka to uid tce2eb273b'};
let calls:OperatorEnvelope[]=[], replies:string[]=[], claimed=new Set<number>();
const deps:OperatorDeps={
 config:async()=>({enabled:true,group_chat_id:-123,endpoint:'unused',signing_secret:'x'.repeat(64)}),member:async()=>({status:'member'}),
 previous:async()=>calls[0]??null,
 claim:async(r,retry)=>{if(claimed.has(r.message_id)&&!retry)return 'done';claimed.add(r.message_id);return 'claimed';},
 complete:async(_r,text)=>{replies.push(text);},drain:async()=>{},reply:async(_c,_m,text)=>replies.push(text),
 dispatch:async(r)=>{calls.push(r);return {code:'ok',kind:'adjust',delta:1000,balance:1000};}
};
assert.equal(await handleOperatorMessage(message,deps,now),true);assert.equal(calls.length,1);assert.equal(calls[0].sender_id,25);
await handleOperatorMessage(message,deps,now);assert.equal(calls.length,1);
for(const change of [{chat:{id:25,type:'private'}},{chat:{id:-456,type:'supergroup'}},{sender_chat:{}},{forward_origin:{}},{from:{id:25,is_bot:true}},{date:now-301}]) await handleOperatorMessage({...message,message_id:101,...change},deps,now);
assert.equal(calls.length,1,'private/other groups/forwarded/anonymous/bot/old requests do not dispatch');
await handleOperatorMessage({...message,message_id:102},{...deps,member:async()=>({status:'left'})},now);assert.equal(calls.length,1);
await handleOperatorMessage({...message,message_id:103,text:'add 1000 or 2000 to uid tce2eb273b'},deps,now);assert.equal(calls.length,1);assert.match(replies.at(-1)!,/উদাহরণ/);
const original=calls[0];
await handleOperatorMessage({...message,message_id:104,text:'retry',reply_to_message:{message_id:100}},deps,now);
assert.deepEqual(calls[1],original,'retry uses original request identity');
await handleOperatorMessage({...message,from:{id:26},message_id:105,text:'retry',reply_to_message:{message_id:100}},deps,now);assert.equal(calls.length,2,'another sender cannot replay stored request');
let tries=0;const sent:OperatorEnvelope[]=[];
await handleOperatorMessage({...message,message_id:106},{...deps,dispatch:async(r)=>{sent.push(r);if(++tries===1)throw new Error('timeout after commit');return {code:'ok',kind:'adjust',duplicate:true};}},now);
assert.equal(tries,2);assert.deepEqual(sent[0],sent[1]);assert.match(replies.at(-1)!,/আবার করা হয়নি/);
assert.equal(await handleOperatorMessage({...message,text:'DKJ9NWWLEH'},deps,now),false,'ordinary claims retain old path');
console.log('operator routing, membership, group-only, retry identity and legacy-claim tests passed');
const delivery={...message,message_id:107};
await assert.rejects(()=>handleOperatorMessage(delivery,{...deps,claim:async()=> 'busy'},now),/retry/i);
await assert.rejects(()=>handleOperatorMessage(delivery,{...deps,claim:async()=> 'claimed',complete:async()=>{throw new Error('storage unavailable');}},now),/storage unavailable/);
// A photo's OCR is not a payment claim and cannot dispatch until evidence is ready.
const screenshot={...message,message_id:108,text:'রিজেট করেন',photo:[{file_id:'pic',width:100,height:100}]};
const before=calls.length;
assert.equal(await handleOperatorMessage(screenshot,{...deps,evidence:async()=>null},now),true);
assert.equal(calls.length,before);
await handleOperatorMessage(screenshot,{...deps,evidence:async()=> 'Ref: WD-201329'},now);
assert.equal(calls.length,before,'missing UID/reason asks without executing');
assert.match(replies.at(-1)!,/প্রত্যাখ্যানের কারণ/);
const completeScreenshot={...screenshot,message_id:109,text:'UID tce2eb273b রিজেক্ট করে দেন কারণ ভুল অনুরোধ'};
const evidDeps={...deps,evidence:async()=> 'Ref: WD-201329\nCharge ref#: 112233'};
await handleOperatorMessage(completeScreenshot,evidDeps,now);
assert.deepEqual(calls.at(-1)?.action,{kind:'reject',uid:'tce2eb273b',reference:'wd-201329',reason:'ভুল অনুরোধ'});
await handleOperatorMessage(completeScreenshot,evidDeps,now);
assert.equal(calls.length,before+1,'duplicate OCR completion keeps one request');
await handleOperatorMessage({...completeScreenshot,message_id:110},{...evidDeps,member:async()=>({status:'left'})},now);
assert.equal(calls.length,before+1,'membership removed while OCR runs blocks dispatch');
await handleOperatorMessage({...completeScreenshot,message_id:111},evidDeps,now+301);
assert.equal(calls.length,before+1,'old screenshots do not extend action validity');
for(const text of ['reject t123456789 ref WD-123 reason wrong','reject UID t123456789 order WD-123 reason wrong']) {
  const count=calls.length;
  await handleOperatorMessage({...screenshot,message_id:120+count,text},{...deps,evidence:async()=> 'Ref: WD-999'},now);
  assert.equal(calls.length,count,'legacy rejection grammar must validate screenshot conflict');
}
await assert.rejects(()=>handleOperatorMessage({...screenshot,message_id:130},{...deps,member:async()=>null,reply:async()=>false},now),/retry/i);
assert.equal(await handleOperatorMessage(screenshot,{...deps,config:async()=>({enabled:false,group_chat_id:-123,endpoint:'',signing_secret:''})},now),true,'disabled operator requests must not become payment claims');
const prior=calls.length;
await handleOperatorMessage({...message,message_id:140,text:'WD-982302\n\nreject withdraw'},deps,now);
assert.equal(calls.length,prior,'missing identity/reason never reject');
assert.match(replies.at(-1)!,/প্রত্যাখ্যানের কারণ/);
await handleOperatorMessage({...message,message_id:141,text:'lock koren',reply_to_message:{message_id:139,chat:{id:-123},text:'UID tce2eb273b'}},deps,now);
assert.equal(calls.at(-1)?.action.kind,'lock');assert.equal(calls.at(-1)?.action.uid,'tce2eb273b');assert.equal(calls.at(-1)?.action.amount_minor,undefined);
const locked=calls.length;
await handleOperatorMessage({...message,message_id:142,text:'unlock',reply_to_message:{message_id:139,chat:{id:-999},text:'UID tce2eb273b'}},deps,now);
assert.equal(calls.length,locked,'cross-group reply never supplies UID');
await handleOperatorMessage({...message,message_id:143,text:'unlock koren',reply_to_message:{message_id:139,chat:{id:-123},text:'UID tce2eb273b'}},deps,now);
assert.equal(calls.at(-1)?.action.kind,'unlock');
await handleOperatorMessage({...message,message_id:144,text:'UID tce2eb273b lock 2569 taka'},deps,now);
assert.equal(calls.at(-1)?.action.kind,'lock');assert.equal(calls.at(-1)?.action.amount_minor,256900);
await handleOperatorMessage({...message,message_id:149,text:'Lock 4290৳',reply_to_message:{message_id:139,chat:{id:-123},text:'UID tce2eb273b'}},deps,now);
assert.equal(calls.at(-1)?.action.kind,'lock');assert.equal(calls.at(-1)?.action.amount_minor,429000);
await handleOperatorMessage({...message,message_id:145,text:'WD-982302 reject withdraw কারণ ভুল অনুরোধ'},deps,now);
assert.deepEqual(calls.at(-1)?.action,{kind:'reject',reference:'wd-982302',reason:'ভুল অনুরোধ'},'site resolves owner from unique withdrawal reference');
const numbered={...message,message_id:146,text:'WD-982302 reject withdraw 2'};
await handleOperatorMessage(numbered,deps,now);
assert.deepEqual(calls.at(-1)?.action,{kind:'reject',reference:'wd-982302',reason:'আপনি ভুল ক্যাশআউট চার্জ পরিমাণ পরিশোধ করেছেন'});
const afterNumbered=calls.length;
await handleOperatorMessage(numbered,deps,now);
assert.equal(calls.length,afterNumbered,'numbered reason retains original duplicate protection');
await handleOperatorMessage({...numbered,message_id:147,text:'WD-982302 reject withdraw 4'},deps,now);
assert.equal(calls.length,afterNumbered,'invalid reason number does not dispatch');
assert.match(replies.at(-1)!,/1, 2.*3/);
await handleOperatorMessage({...numbered,message_id:148},{...deps,member:async()=>({status:'left'})},now);
assert.equal(calls.length,afterNumbered,'numbered reasons retain membership checks');
