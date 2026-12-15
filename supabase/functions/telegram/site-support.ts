import type {SupabaseClient} from 'npm:@supabase/supabase-js@2.45.4';
import {canHandleGroup,parseSupportCommand,supportReply} from './site-support-logic.ts';

const ENDPOINT='https://tqhclkpnyqlefmmzntcx.supabase.co/functions/v1/telegram-support';
type Message={message_id:number;chat:{id:number;type?:string};from?:{id:number;is_bot?:boolean};text?:string;sender_chat?:unknown;forward_origin?:unknown;forward_from?:unknown;forward_from_chat?:unknown;forward_date?:unknown};
type Send=(method:string,body:Record<string,unknown>)=>Promise<unknown>;

/** Only explicit support commands enter this path; no payment-claim or settlement functions are called. */
export function createSupportHandler(db:Pick<SupabaseClient,'from'|'rpc'>,send:Send,request:typeof fetch=fetch) {
 return async(m:Message):Promise<boolean>=>{
  const text=(m.text??'').trim();
  const linking=/^\/start\s+baji_([A-Za-z0-9_-]{43})$/.exec(text);
  const looksLikeSupport=/^\/(deposit|withdrawal)(?:@\w+)?(?:\s|$)/i.test(text);
  if(!linking&&!looksLikeSupport)return false;
  // Consume private codes/commands even if forwarded or disabled; never turn them into payment claims.
  if(!m.from?.id||m.from.is_bot||m.sender_chat||m.forward_origin||m.forward_from||m.forward_from_chat||m.forward_date)return true;
  const {data:settings,error:settingsError}=await db.from('telegram_settings').select('group_chat_id,bot_username,site_support_enabled').eq('id',true).maybeSingle();
  if(settingsError||!settings?.site_support_enabled)return true;
  const say=(message:string)=>send('sendMessage',{chat_id:m.chat.id,text:message,reply_parameters:{message_id:m.message_id,allow_sending_without_reply:true}});
  if(linking){
   if(m.chat.type!=='private'||m.chat.id!==m.from.id)return true;
   try{
    const res=await request(ENDPOINT,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'link',code:linking[1],telegram_id:String(m.from.id)}),signal:AbortSignal.timeout(12000)});
    const r=res.ok?await res.json():null;
    if(r?.code!=='ok'||typeof r.token!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(r.token)||!/^t[a-f0-9]{9}$/.test(r.uid)||!Number.isFinite(Date.parse(r.expires_at))) {
     await say('Link expired or unavailable. Sign in at https://777bajii.com/support and create a new link.');return true;
    }
    const {error}=await db.from('telegram_support_sessions').upsert({telegram_id:m.from.id,token:r.token,uid:r.uid,expires_at:r.expires_at});
    await say(error?'Link could not be saved. Please create a new link on the support page.':`অ্যাকাউন্ট লিংক হয়েছে / Linked: ${r.uid}. In the group use /deposit ${r.uid} TRX_ID or /withdrawal ${r.uid} REFERENCE_OR_TRX_ID. These commands only check status; they do not move money.`);
   }catch{await say(supportReply({code:'unavailable'}));}
   return true;
  }
  const parsed=parseSupportCommand(text,String(settings.bot_username??''));
  if(!parsed)return true;
  if(!canHandleGroup(m,String(settings.group_chat_id)))return true;
  const {data:started,error:startError}=await db.rpc('tg_support_start',{p_chat:m.chat.id,p_message:m.message_id,p_user:m.from.id});
  if(startError||started!=='ok')return true;
  let outcome='unavailable';
  try{
   if(parsed==='usage'){
    outcome='usage';await say('Use /deposit UID TRX_ID or /withdrawal UID REFERENCE_OR_TRX_ID. First link your account at https://777bajii.com/support.');return true;
   }
   const {data:session,error}=await db.from('telegram_support_sessions').select('token,uid,expires_at').eq('telegram_id',m.from.id).maybeSingle();
   let result:Record<string,unknown>;
   if(error)result={code:'unavailable'};
   else if(!session||Date.parse(session.expires_at)<=Date.now())result={code:'not_linked'};
   else if(session.uid!==parsed.uid)result={code:'uid_mismatch'};
   else {
    const res=await request(ENDPOINT,{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${session.token}`},body:JSON.stringify({action:'check',telegram_id:String(m.from.id),...parsed}),signal:AbortSignal.timeout(15000)});
    result=res.ok?await res.json():{code:'unavailable'};
   }
   outcome=typeof result?.code==='string'?result.code.slice(0,32):'unavailable';
   await say(supportReply(result??{}));
  }catch{await say(supportReply({code:'unavailable'}));}
  finally{await db.from('telegram_support_jobs').update({outcome}).eq('chat_id',m.chat.id).eq('message_id',m.message_id);}
  return true;
 };
}
