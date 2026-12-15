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
await handleOperatorMessage({...message,message_id:103,text:'add 1000 or 2000 to uid tce2eb273b'},deps,now);assert.equal(calls.length,1);assert.match(replies.at(-1)!,/Example/);
const original=calls[0];
await handleOperatorMessage({...message,message_id:104,text:'retry',reply_to_message:{message_id:100}},deps,now);
assert.deepEqual(calls[1],original,'retry uses original request identity');
await handleOperatorMessage({...message,from:{id:26},message_id:105,text:'retry',reply_to_message:{message_id:100}},deps,now);assert.equal(calls.length,2,'another sender cannot replay stored request');
let tries=0;const sent:OperatorEnvelope[]=[];
await handleOperatorMessage({...message,message_id:106},{...deps,dispatch:async(r)=>{sent.push(r);if(++tries===1)throw new Error('timeout after commit');return {code:'ok',kind:'adjust',duplicate:true};}},now);
assert.equal(tries,2);assert.deepEqual(sent[0],sent[1]);assert.match(replies.at(-1)!,/no repeated action/);
assert.equal(await handleOperatorMessage({...message,text:'DKJ9NWWLEH'},deps,now),false,'ordinary claims retain old path');
console.log('operator routing, membership, group-only, retry identity and legacy-claim tests passed');
const delivery={...message,message_id:107};
await assert.rejects(()=>handleOperatorMessage(delivery,{...deps,claim:async()=> 'busy'},now),/retry/i);
await assert.rejects(()=>handleOperatorMessage(delivery,{...deps,claim:async()=> 'claimed',complete:async()=>{throw new Error('storage unavailable');}},now),/storage unavailable/);
