export type SupportCommand = {kind:'deposit'|'withdrawal'; uid:string; reference:string};
export function parseSupportCommand(text:string, botName:string): SupportCommand|'usage'|null {
  const parts=text.trim().split(/\s+/);
  const head=/^\/(deposit|withdrawal)(?:@([a-z0-9_]+))?$/i.exec(parts[0]??'');
  if (!head || (head[2] && head[2].toLowerCase()!==botName.toLowerCase())) return null;
  if(parts.length!==3 || !/^t[0-9a-f]{9}$/i.test(parts[1]) || !/^[a-z0-9_-]{4,100}$/i.test(parts[2])) return 'usage';
  return {kind:head[1].toLowerCase() as SupportCommand['kind'],uid:parts[1].toLowerCase(),reference:parts[2].toUpperCase()};
}
export function canHandleGroup(m:{chat:{id:number;type?:string};from?:{id:number;is_bot?:boolean};sender_chat?:unknown;forward_origin?:unknown;forward_from?:unknown;forward_from_chat?:unknown;forward_date?:unknown}, group:string):boolean {
  return ['group','supergroup'].includes(m.chat.type??'') && String(m.chat.id)===group && !!m.from?.id && !m.from.is_bot && !m.sender_chat && !m.forward_origin && !m.forward_from && !m.forward_from_chat && !m.forward_date;
}
export function supportReply(r:Record<string,unknown>):string {
  switch(r.code){
    case 'not_linked': return 'প্রথমে আপনার অ্যাকাউন্ট লিংক করুন। Sign in at https://777bajii.com/support and choose “Link PayTrace”. Never post your linking code in the group.';
    case 'uid_mismatch':return 'এই UID আপনার লিংক করা অ্যাকাউন্টের নয়। This UID does not match your linked account.';
    case 'not_found':return 'আপনার অ্যাকাউন্টে এই রেফারেন্সের অনুরোধ পাওয়া যায়নি। No matching request on your linked account. Check the TrxID or withdrawal reference.';
    case 'ambiguous':return 'একাধিক রেকর্ড মিলেছে। An operator must review these matching records; nothing was changed.';
    case 'limited':return 'একটু পরে আবার চেষ্টা করুন। Too many checks; please try again in a minute.';
    case 'disabled':return 'এই সাপোর্ট চেক এখন চালু নেই। Support checks are currently unavailable.';
    case 'ok':break;
    default:return 'যাচাই এখনও বাকি। Verification is pending because a service is unavailable. No balance or approval was changed.';
  }
  const status=({pending:'Pending',completed:'Completed',rejected:'Rejected',failed:'Failed'} as Record<string,string>)[String(r.site_status)]??'Awaiting review';
  const payment=({verified:'PayTrace: matching payment found.',not_found:'PayTrace: no matching payment found yet.',held:'PayTrace: payment held for review.',used:'PayTrace: payment already used or claimed; review required.',mismatch:'PayTrace: amount or provider does not match.',ambiguous:'PayTrace: multiple matches; review required.',unavailable:'PayTrace verification pending: service unavailable.',not_required:'No payment TrxID is attached to this request.'} as Record<string,string>)[String(r.payment)]??'PayTrace verification pending.';
  if(r.kind==='withdrawal')return `উত্তোলনের অবস্থা / Withdrawal: ${status}. ${payment} Fee verification is not proof of payout. The bot did not approve or send money.`;
  return `ডিপোজিটের অবস্থা / Deposit: ${status}. ${payment} ${r.site_status==='completed'?'The site already records this deposit as completed.':'This check has not credited your wallet; the existing approval process still applies.'} No balance was added by the bot.`;
}
