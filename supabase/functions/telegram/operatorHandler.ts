import {activeMember,eligibleMessage,formatOperatorResult,parseOperatorRequest,type StaffMessage} from './operatorRequests.ts';
import {signRequest} from './operatorAuth.ts';
import {parseRejectionCommand,resolveRejection,type ImageMessage} from './operatorRejection.ts';
import {parseLockCommand} from './operatorLock.ts';
export class OperatorRetryError extends Error { constructor(){super('Retry operator delivery');} }
export interface OperatorConfig { enabled:boolean;group_chat_id:number;endpoint:string;signing_secret:string }
export interface OperatorEnvelope {chat_id:number;message_id:number;sender_id:number;sender_name:string;sent_at:number;action:NonNullable<ReturnType<typeof parseOperatorRequest>>}
export interface OperatorMessage extends StaffMessage {photo?:ImageMessage['photo'];document?:ImageMessage['document'];reply_to_message?:{message_id:number;chat?:{id:number};text?:string;caption?:string;photo?:ImageMessage['photo'];document?:ImageMessage['document'];forward_origin?:unknown;forward_date?:unknown;sender_chat?:unknown}}
export interface OperatorDeps {
  config:()=>Promise<OperatorConfig|null>;
  member:(chat:number,user:number)=>Promise<unknown>;
  previous:(chat:number,message:number)=>Promise<OperatorEnvelope|null>;
  claim:(request:OperatorEnvelope,retry:boolean)=>Promise<string>;
  complete:(request:OperatorEnvelope,reply:string)=>Promise<void>;
  drain:()=>Promise<void>;
  dispatch:(request:OperatorEnvelope,config:OperatorConfig)=>Promise<Record<string,unknown>>;
  reply:(chat:number,message:number,text:string)=>Promise<unknown>;
  // null means an isolated OCR job is queued; empty text means no usable evidence.
  evidence?:(message:OperatorMessage)=>Promise<string|{text:string;image:true}|null>;
}
export async function handleOperatorMessage(m:OperatorMessage,deps:OperatorDeps,now=Date.now()/1000):Promise<boolean> {
  const text=m.text??m.caption??'';
  const retry=/^(?:retry|আবার|আবার চেষ্টা করুন)$/iu.test(text.trim())&&!!m.reply_to_message;
  const rejection=retry?null:parseRejectionCommand(text);
  const context=m.reply_to_message;
  const replyText=context?.chat?.id===m.chat.id&&!context.forward_origin&&!context.forward_date&&!context.sender_chat?(context.text??context.caption??''):'';
  const lock=retry?null:parseLockCommand(text,replyText);
  let action=retry?null:lock??rejection??parseOperatorRequest(text);
  if(!action&&!retry) return false;
  const cfg=await deps.config();
  if(!cfg || cfg.group_chat_id!==m.chat.id) return false;
  if(!cfg.enabled) return true;
  // Recognition before legacy claim processing prevents support requests from claiming payment receipts.
  if(!eligibleMessage(m,cfg.group_chat_id,now)) return true;
  if(!activeMember(await deps.member(m.chat.id,m.from!.id))) {
    if(await deps.reply(m.chat.id,m.message_id,'গ্রুপে আপনার বর্তমান সদস্যপদ যাচাই করা যায়নি। কোনো অপারেটর কাজের অনুরোধ পাঠানো হয়নি।')===false) throw new OperatorRetryError();return true;
  }
  if(action?.kind==='reject') {
    const evidence=deps.evidence?await deps.evidence(m):'';
    if(evidence===null) return true;
    action=resolveRejection(action,typeof evidence==='string'?evidence:evidence.text,typeof evidence!=='string');
  }
  let request:OperatorEnvelope;
  if(retry) {
    const previous=await deps.previous(m.chat.id,m.reply_to_message!.message_id);
    if(!previous || previous.sender_id!==m.from!.id) {
      await deps.reply(m.chat.id,m.message_id,'আপনার নিজের মূল অনুরোধের মেসেজটির উত্তরে “আবার” লিখুন।');return true;
    }
    request=previous;
  }else request={chat_id:m.chat.id,message_id:m.message_id,sender_id:m.from!.id,sender_name:m.from!.username??'',sent_at:m.date,action:action!};
  const claimed=await deps.claim(request,!!retry);
  if(claimed==='busy') throw new OperatorRetryError();
  if(claimed==='rate_limited') await deps.reply(m.chat.id,m.message_id,formatOperatorResult({code:claimed}));
  if(claimed!=='claimed'){await deps.drain();return true;}
  let reply:string;
  if(request.action.kind==='clarify') reply=request.action.message??'ইউআইডি এবং পরিমাণ/রেফারেন্সসহ একটি স্পষ্ট অনুরোধ লিখুন।';
  else {
    let result:Record<string,unknown>={code:'unavailable'};
    // All transport retries retain exactly the same envelope; the site commits action + dedup atomically.
    for(let attempt=0;attempt<2;attempt++) {
      try{result=await deps.dispatch(request,cfg);}catch{result={code:'unavailable'};}
      if(result.code!=='unavailable') break;
    }
    reply=formatOperatorResult(result);
  }
  await deps.complete(request,reply);await deps.drain();return true;
}
export async function sendOperatorRequest(request:OperatorEnvelope,config:OperatorConfig):Promise<Record<string,unknown>> {
  // Configuration cannot turn this privileged adapter into an arbitrary HTTP caller.
  if(config.endpoint!=='https://tqhclkpnyqlefmmzntcx.supabase.co/functions/v1/paytrace-operator') return {code:'disabled'};
  const body=JSON.stringify(request),timestamp=String(Math.floor(Date.now()/1000));
  const signature=await signRequest(config.signing_secret,timestamp,body);
  const response=await fetch(config.endpoint,{method:'POST',redirect:'error',headers:{'content-type':'application/json','X-PayTrace-Operator-Ts':timestamp,'X-PayTrace-Operator-Sig':signature},body,signal:AbortSignal.timeout(15000)});
  const result=await response.json();
  return result&&typeof result==='object'&&typeof result.code==='string'?result:{code:'unavailable'};
}
