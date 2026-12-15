import assert from 'node:assert/strict';
import {createSupportHandler} from '../supabase/functions/telegram/site-support.ts';

function fixture(options:{duplicate?:boolean;disabled?:boolean;uid?:string;networkError?:boolean;noLink?:boolean}={}){
 const sends:any[]=[],fetches:any[]=[],writes:any[]=[],rpcs:string[]=[];
 const db:any={from(table:string){let value:any=table==='telegram_settings'?{group_chat_id:-1,bot_username:'boss12339_bot',site_support_enabled:!options.disabled}:options.noLink?null:{uid:options.uid??'tce2eb273b',token:'a'.repeat(43),expires_at:'2099-01-01'};
   const q:any={select(){return q},eq(){return q},maybeSingle:async()=>({data:value,error:null}),upsert:async(v:any)=>{writes.push({table,v});return {error:null}},update(v:any){writes.push({table,v});return q},then(resolve:any){return Promise.resolve({error:null}).then(resolve)}};return q;},rpc:async(name:string)=>{rpcs.push(name);return {data:options.duplicate?'duplicate':'ok',error:null}}};
 const handler=createSupportHandler(db,async(method,body)=>{sends.push({method,body});return {ok:true}},(async(url,init)=>{fetches.push({url,init});if(options.networkError)throw Error('private error');return new Response(JSON.stringify({code:'ok',kind:'deposit',site_status:'pending',payment:'verified',token:'b'.repeat(43),uid:'tce2eb273b',expires_at:'2099-01-01'}));}) as typeof fetch);
 return {handler,sends,fetches,writes,rpcs};
}
const m={message_id:1,chat:{id:-1,type:'supergroup'},from:{id:7},text:'/deposit tce2eb273b DKT1234567'};
let f=fixture();assert.equal(await f.handler(m),true);assert.equal(f.fetches.length,1);assert.match(f.sends[0].body.text,/not credited/);assert.deepEqual(f.rpcs,['tg_support_start']);assert.ok(f.writes.every(x=>x.table==='telegram_support_jobs'));
f=fixture({duplicate:true});await f.handler(m);assert.equal(f.fetches.length,0);assert.equal(f.sends.length,0);
f=fixture({uid:'taaaaaaaaa'});await f.handler(m);assert.equal(f.fetches.length,0);assert.match(f.sends[0].body.text,/does not match/);
f=fixture({noLink:true});await f.handler(m);assert.equal(f.fetches.length,0);assert.match(f.sends[0].body.text,/link/i);
f=fixture({networkError:true});await f.handler(m);assert.match(f.sends[0].body.text,/unavailable/);assert.doesNotMatch(f.sends[0].body.text,/private error/);
f=fixture();await f.handler({...m,chat:{id:-2,type:'supergroup'}});assert.equal(f.rpcs.length,0);assert.equal(f.fetches.length,0);
f=fixture();await f.handler({...m,forward_origin:{}});assert.equal(f.rpcs.length,0);
f=fixture({disabled:true});await f.handler(m);assert.equal(f.fetches.length,0);assert.equal(f.sends.length,0);
f=fixture();assert.equal(await f.handler({...m,text:'TrxID DKT1234567'}),false);assert.equal(f.fetches.length,0);
f=fixture();await f.handler({...m,text:'/start baji_'+'c'.repeat(43)});assert.equal(f.fetches.length,0);
f=fixture();await f.handler({...m,chat:{id:7,type:'private'},text:'/start baji_'+'c'.repeat(43)});assert.equal(f.fetches.length,1);assert.equal(f.writes[0].table,'telegram_support_sessions');assert.doesNotMatch(JSON.stringify(f.writes),/cccccccccc/);assert.doesNotMatch(JSON.stringify(f.sends),/bbbbbbbbbb|cccccccccc/);
console.log('site-support handler security and duplicate tests passed');
