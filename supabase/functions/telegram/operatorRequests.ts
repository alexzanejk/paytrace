// Deliberately constrained natural-language requests: financial actions are never guessed.
export type OperatorKind = 'account'|'transactions'|'bets'|'pending'|'deposit_check'|'adjust'|'approve'|'reject'|'lock'|'partial'|'unlock'|'reset_pin'|'clarify';
export interface OperatorRequest { kind: OperatorKind; uid?: string; amount_minor?: number; reference?: string; reason?: string; message?: string }
export interface StaffMessage {
  chat: {id:number;type?:string}; from?:{id:number;is_bot?:boolean;username?:string};
  message_id:number;date:number; sender_chat?:unknown;forward_origin?:unknown;forward_date?:unknown;
  text?:string;caption?:string;
}
export function eligibleMessage(m:StaffMessage, group:number, now=Date.now()/1000):boolean {
  return Number.isSafeInteger(group) && group<0 && m.chat.id===group && ['group','supergroup'].includes(m.chat.type??'')
    && !!m.from && Number.isSafeInteger(m.from.id) && m.from.id>0 && !m.from.is_bot
    && !m.sender_chat && !m.forward_origin && !m.forward_date
    && Number.isSafeInteger(m.message_id) && m.message_id>0 && now-m.date>=-30 && now-m.date<=300;
}
export function activeMember(value:unknown):boolean {
  const v=value as {status?:string;is_member?:boolean}|null;
  return !!v && (['creator','administrator','member'].includes(v.status??'') || (v.status==='restricted' && v.is_member===true));
}
const help='একটি স্পষ্ট অনুরোধে UID এবং পরিমাণ/রেফারেন্স দিন। Example: add 1000 taka to UID t123456789 reason correction; check withdrawal UID t123456789; approve withdrawal UID t123456789 ref WD123.';
export function parseOperatorRequest(raw:string):OperatorRequest|null {
  const text=raw.replace(/[০-৯]/g,c=>String('০১২৩৪৫৬৭৮৯'.indexOf(c))).trim();
  if(!text || text.length>1000) return null;
  const lower=text.toLowerCase();
  const intent=/\b(?:uid|check|lookup|missing|status|pending|paini)\b|\bt[0-9a-f]{9}\b|\b[0-9a-f]{8}-[0-9a-f-]{27}\b|ইউআইডি|চেক|পাইনি|পেন্ডিং|^(?:please\s+)?(?:add|credit|deduct|subtract|reduce|minus|unlock|lock|block|suspend|partial|approve|reject|reset)\b|যোগ\s*করুন/u.test(lower);
  if(!intent && !/\b(?:operator|bot) help\b|বট.*সাহায্য/u.test(lower)) return null;
  const reasonSplit=lower.search(/\b(?:reason|because)\s*[:=]?\s|কারণ\s*[:=]?\s/u);
  const command=reasonSplit<0?lower:lower.slice(0,reasonSplit);
  const reason=reasonSplit<0?undefined:text.slice(reasonSplit).replace(/^(?:reason|because|কারণ)\s*[:=]?\s*/iu,'').trim().slice(0,180);
  const clarify=():OperatorRequest=>({kind:'clarify',message:help});
  const hits:OperatorKind[]=[];
  if(/\b(?:add|credit|increase|jog)\b|যোগ|বাড়ান/u.test(command)) hits.push('adjust');
  if(/\b(?:deduct|subtract|reduce|minus|biyog)\b|বিয়োগ|বাদ\s*(?:দিন|করুন)/u.test(command)) hits.push('adjust');
  if(/\b(?:unlock|unblock|reactivate)\b|আনলক|সক্রিয়\s*করুন/u.test(command)) hits.push('unlock');
  else if(/\bpartial\b|আংশিক/u.test(command)) hits.push('partial');
  else if(/\b(?:lock|block|suspend)\b|লক\s*করুন|ব্লক|স্থগিত/u.test(command)) hits.push('lock');
  if(/\b(?:reset)\b.*\bpin\b|পিন\s*রিসেট/u.test(command)) hits.push('reset_pin');
  if(/\b(?:approve|accept)\b|অনুমোদন/u.test(command)) hits.push('approve');
  if(/\b(?:reject|decline)\b|প্রত্যাখ্যান|রিজেক্ট/u.test(command)) hits.push('reject');
  if(hits.length>1) return clarify();
  let kind=hits[0];
  if(!kind) {
    if(/\b(?:pending)\b.*\b(?:withdrawals?|transactions?|requests?)\b|পেন্ডিং.*(?:উত্তোলন|ট্রান্সাকশন)/u.test(command)) kind='pending';
    else if(/\bdeposit\b|ডিপোজিট/u.test(command)) kind='deposit_check';
    else if(/\b(?:withdraw(?:al)?|transactions?|history|records?)\b|উত্তোলন|উইথড্র|লেনদেন|রেকর্ড/u.test(command)) kind='transactions';
    else if(/\b(?:bets?|betting)\b|বেট/u.test(command)) kind='bets';
    else if(/\b(?:balance|account|user|uid|lookup)\b|ব্যালেন্স|ইউআইডি/u.test(command)) kind='account';
    else if(/\b(?:operator|bot) help\b|বট.*সাহায্য/u.test(command)) return clarify();
    else return null;
  }
  if(hits.length && /\b(?:not|no|never|dont|don't|cannot|can't|if|unless|or|example|said|says|did|already|stop|cancel|na|korona)\b|করবেন\s*না|করো\s*না|করবেন\s*নাহ|যদি|অথবা/u.test(command)) return clarify();
  const refs=[...command.matchAll(/\b(?:ref(?:erence)?|trx(?:id)?|tx(?:id)?|order(?:_id)?)\s*[:=]?\s*([a-z0-9_-]{3,100})\b/gi)];
  if(refs.length>1) return clarify();
  const uidMatches=[...command.matchAll(/(?:\buid\b|ইউআইডি)\s*[:=]?\s*([a-z0-9_-]{3,64})\b/giu)];
  const bare=[...command.matchAll(/\bt[0-9a-f]{9}\b|\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/g)].filter(m=>!refs.some(r=>m.index!>=r.index! && m.index!<r.index!+r[0].length));
  const ids=[...new Set([...uidMatches.map(m=>m[1]),...bare.map(m=>m[0])])];
  if(ids.length>1 || (kind!=='pending' && ids.length!==1)) return clarify();
  const uid=ids[0];

  const reference=refs[0]?.[1];
  const action:OperatorRequest={kind,...(uid?{uid}:{}),...(reference?{reference}:{}),...(reason?{reason}:{})};
  let amountToken:string|undefined;
  if(kind==='adjust') {
    let rest=command;
    for(const match of [...uidMatches,...bare,...refs]) rest=rest.replace(match[0],' ');
    // Currency words are optional, but exactly one unambiguous decimal amount is mandatory.
    const tokens=rest.match(/[+-]?\d[\w.,+-]*/g)??[];
    if(tokens.length!==1 || !/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(tokens[0])) return clarify();
    amountToken=tokens[0];
    const minor=Math.round(Number(tokens[0].replace(/,/g,''))*100);
    if(!Number.isSafeInteger(minor)||minor<=0||minor>100000000) return clarify();
    const deduct=/\b(?:deduct|subtract|reduce|minus|biyog)\b|বিয়োগ|বাদ\s*(?:দিন|করুন)/u.test(command);
    action.amount_minor=deduct?-minor:minor;
  }
  if(['approve','reject','deposit_check'].includes(kind) && !reference) return clarify();
  if(['lock','partial','reject'].includes(kind) && !reason) return {...clarify(),message:'UID, reference (for rejection), and reason/কারণ লিখুন। Example: lock UID t123456789 reason account review.'};
  if(hits.length) {
    // Accept only complete imperative sentences, never substrings, questions or descriptions of previous actions.
    let sentence=command;
    const spans=[...uidMatches.map(m=>({start:m.index!,end:m.index!+m[0].length,value:'UID'})),
      ...bare.filter(m=>!uidMatches.some(u=>m.index!>=u.index! && m.index!<u.index!+u[0].length)).map(m=>({start:m.index!,end:m.index!+m[0].length,value:'UID'})),
      ...refs.map(m=>({start:m.index!,end:m.index!+m[0].length,value:'REF'}))];
    for(const span of spans.sort((a,b)=>b.start-a.start)) sentence=sentence.slice(0,span.start)+span.value+sentence.slice(span.end);
    if(amountToken) sentence=sentence.replace(amountToken,'AMOUNT');
    sentence=sentence.replace(/^@boss12339_bot\s+/,'').replace(/[.!]$/,'').replace(/\s+/g,' ').trim();
    const tail='(?: please| kore den| kore din| koro| korun| করুন| করে দিন| দিন)?';
    let pattern:string;
    if(kind==='adjust') {
      const verb='(?:add|credit|increase|jog|deduct|subtract|reduce|minus|biyog|যোগ|বিয়োগ|বাদ)';
      const amount='AMOUNT(?: (?:taka|tk|bdt|টাকা))?';
      pattern='(?:please )?(?:'+verb+' '+amount+' (?:(?:to|from|for|in) )?UID|UID (?:এর |এর ব্যালেন্সে |balance |ব্যালেন্সে )?(?:'+amount+' '+verb+'|'+verb+' '+amount+'))'+tail+'(?: REF)?';
    } else if(['lock','partial','unlock'].includes(kind)) {
      const verb=kind==='unlock'?'(?:unlock|unblock|reactivate|আনলক|সক্রিয়)':kind==='partial'?'(?:partial(?: lock)?|আংশিক)':'(?:lock|block|suspend|লক|ব্লক|স্থগিত)';
      pattern='(?:please )?(?:'+verb+' (?:account )?UID|UID (?:account )?'+verb+')'+tail;
    } else if(kind==='reset_pin') {
      pattern='(?:please )?(?:reset (?:withdrawal )?pin (?:for )?UID|UID (?:withdrawal )?pin reset|UID পিন রিসেট)'+tail;
    } else {
      const verb=kind==='approve'?'(?:approve|accept|অনুমোদন)':'(?:reject|decline|প্রত্যাখ্যান|রিজেক্ট)';
      pattern='(?:please )?(?:'+verb+' (?:withdrawal |transaction |deposit |request )?UID REF|UID '+verb+' REF)'+tail;
    }
    if(!new RegExp('^'+pattern+'$','u').test(sentence)) return clarify();
  }
  return action;
}
export function formatOperatorResult(r:Record<string,unknown>):string {
  const code=String(r.code??'unavailable');
  const errors:Record<string,string>={disabled:'Operator actions are disabled.',forbidden:'max709 does not have permission for this action.',not_found:'No exact matching account or request found. Check UID/reference.',ambiguous:'More than one account/request matches. Send the full UID or transaction UUID.',invalid:'The request is incomplete or invalid. Send one clear action.',expired:'This request is too old. Send a fresh request.',conflict:'This message ID was already used for a different request.',unverified:'Payment is not verified. No approval or credit was made.',not_pending:'That request is no longer pending; no change made.',failed:'The existing panel action refused or failed. No change from this request was committed.',unavailable:'Could not confirm the result. Retry the SAME message by replying “retry” to it; do not send a new adjustment.',rate_limited:'Too many requests; please wait a minute.'};
  if(code!=='ok') return errors[code]??errors.unavailable;
  const money=(n:unknown)=>n!==null&&n!==undefined&&Number.isFinite(Number(n))?'৳'+Number(n).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}):'unavailable';
  const uid=r.uid?`UID ${r.uid}\n`:'';
  let text='';
  switch(r.kind) {
    case 'adjust':text=`Manual adjustment ${money(r.delta)} completed. Balance: ${money(r.balance)}. This is an operator adjustment, not deposit verification.`;break;
    case 'account':text=`Balance: ${money(r.balance)}\nStatus: ${r.status??'active'}`;break;
    case 'lock':case 'partial':case 'unlock':text=`Account status: ${r.status}.`;break;
    case 'reset_pin':text='Withdrawal PIN reset. The user must set a new PIN on their next withdrawal.';break;
    case 'approve':text='Request marked completed using the panel action. This does not itself confirm an external payout.';break;
    case 'reject':text='Request rejected using the panel action (including its existing refund behavior).';break;
    case 'deposit_check':text=`Site deposit status: ${r.status??'not found'}. PayTrace: ${r.verification??'not checked'}. No manual credit was added.`;break;
    default:{const rows=Array.isArray(r.rows)?r.rows as Record<string,unknown>[]:[];text=rows.length?rows.map(x=>`${x.id}\n${x.type??x.game_id??''} ${x.status??''} ${money(x.amount??x.bet_amount)}${x.payout!==undefined?' / payout '+money(x.payout):''}`).join('\n'): 'No matching records.';}
  }
  return `${r.duplicate?'Already processed — no repeated action.\n':''}${uid}${text}`.slice(0,3500);
}
