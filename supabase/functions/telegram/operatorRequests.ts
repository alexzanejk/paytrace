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
const help='একটি স্পষ্ট অনুরোধে ইউআইডি এবং পরিমাণ/রেফারেন্স দিন। উদাহরণ: UID t123456789 ১০০০ টাকা যোগ করুন; UID t123456789 লক করুন।';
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
  } else if(kind==='lock') {
    let rest=command;
    for(const match of [...uidMatches,...bare,...refs]) rest=rest.replace(match[0],' ');
    const tokens=rest.replace(/৳/g,' ').replace(/\b(?:taka|tk|bdt)\b|টাকা/gu,' ').match(/[+-]?\d[\w.,+-]*/g)??[];
    if(tokens.length>1) return clarify();
    if(tokens.length===1) {
      if(!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(tokens[0])) return clarify();
      amountToken=tokens[0];
      const minor=Math.round(Number(tokens[0].replace(/,/g,''))*100);
      if(!Number.isSafeInteger(minor)||minor<0||minor>100000000) return clarify();
      action.amount_minor=minor;
    } else {
      action.amount_minor=0;
    }
  }
  if(['approve','reject','deposit_check'].includes(kind) && !reference) return clarify();
  if(['lock','partial'].includes(kind) && !reason) action.reason='অস্বাভাবিক গেম কার্যকলাপ শনাক্ত হয়েছে';
  if(kind==='reject' && !reason) return {...clarify(),message:'প্রত্যাখ্যানের জন্য ইউআইডি, লেনদেনের রেফারেন্স এবং কারণ লিখুন।'};
  if(hits.length) {
    // Accept only complete imperative sentences, never substrings, questions or descriptions of previous actions.
    let sentence=command;
    const spans=[...uidMatches.map(m=>({start:m.index!,end:m.index!+m[0].length,value:'UID'})),
      ...bare.filter(m=>!uidMatches.some(u=>m.index!>=u.index! && m.index!<u.index!+u[0].length)).map(m=>({start:m.index!,end:m.index!+m[0].length,value:'UID'})),
      ...refs.map(m=>({start:m.index!,end:m.index!+m[0].length,value:'REF'}))];
    for(const span of spans.sort((a,b)=>b.start-a.start)) sentence=sentence.slice(0,span.start)+span.value+sentence.slice(span.end);
    if(amountToken) {
      const escaped=amountToken.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
      sentence=sentence.replace(new RegExp(`(?:৳\\s*|tk\\.?\\s*|bdt\\s*)?${escaped}(?:\\s*(?:৳|taka|tk\\.?|bdt|টাকা))?`,'iu'),'AMOUNT');
    }
    sentence=sentence.replace(/^@boss12339_bot\s+/,'').replace(/[.!]$/,'').replace(/\s+/g,' ').trim();
    const tail='(?: please| kore den| kore din| koro| korun| করুন| করে দিন| দিন)?';
    let pattern:string;
    if(kind==='adjust') {
      const verb='(?:add|credit|increase|jog|deduct|subtract|reduce|minus|biyog|যোগ|বিয়োগ|বাদ)';
      const amount='AMOUNT(?: (?:taka|tk|bdt|টাকা))?';
      pattern='(?:please )?(?:'+verb+' '+amount+' (?:(?:to|from|for|in) )?UID|UID (?:এর |এর ব্যালেন্সে |balance |ব্যালেন্সে )?(?:'+amount+' '+verb+'|'+verb+' '+amount+'))'+tail+'(?: REF)?';
    } else if(['lock','partial','unlock'].includes(kind)) {
      const verb=kind==='unlock'?'(?:unlock|unblock|reactivate|আনলক|সক্রিয়)':kind==='partial'?'(?:partial(?: lock)?|আংশিক)':'(?:lock|block|suspend|লক|ব্লক|স্থগিত)';
      const optAmount=kind==='lock'?'(?: AMOUNT)?':'';
      pattern='(?:please )?(?:'+verb+' (?:account )?UID'+optAmount+'|'+verb+optAmount+' (?:account )?UID|UID (?:account )?'+verb+optAmount+')'+tail;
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
  const errors:Record<string,string>={
    disabled:'অপারেটরের কাজগুলো এখন বন্ধ আছে।',
    forbidden:'নির্ধারিত অপারেটরের এই কাজের অনুমতি নেই।',
    not_found:'মিলে যায় এমন অ্যাকাউন্ট বা অনুরোধ পাওয়া যায়নি। ইউআইডি ও রেফারেন্স যাচাই করুন।',
    ambiguous:'একাধিক অ্যাকাউন্ট বা অনুরোধ মিলেছে। পুরো ইউআইডি অথবা লেনদেনের আইডি দিন।',
    invalid:'অনুরোধটি অসম্পূর্ণ বা সঠিক নয়। একটি স্পষ্ট অনুরোধ লিখুন।',
    expired:'অনুরোধটি পুরোনো হয়ে গেছে। নতুন করে অনুরোধ পাঠান।',
    conflict:'এই মেসেজটি আগে অন্য একটি অনুরোধের জন্য ব্যবহার হয়েছে।',
    unverified:'পেমেন্ট যাচাই হয়নি। কোনো অনুমোদন দেওয়া বা টাকা যোগ করা হয়নি।',
    not_pending:'অনুরোধটি আর অপেক্ষমাণ নেই। কোনো পরিবর্তন করা হয়নি।',
    failed:'প্যানেলের নিয়মে কাজটি অনুমোদিত হয়নি অথবা ব্যর্থ হয়েছে। এই অনুরোধ থেকে কোনো পরিবর্তন সংরক্ষিত হয়নি।',
    unavailable:'কাজের ফল নিশ্চিত করা যায়নি। আপনার মূল মেসেজটির উত্তরে “আবার” লিখুন; একই সমন্বয়ের জন্য নতুন মেসেজ পাঠাবেন না।',
    rate_limited:'একসঙ্গে অনেক অনুরোধ এসেছে। এক মিনিট অপেক্ষা করুন।',
  };
  if(code!=='ok') return errors[code]??errors.unavailable;
  const money=(n:unknown)=>n!==null&&n!==undefined&&Number.isFinite(Number(n))?'৳'+Number(n).toLocaleString('bn-BD',{minimumFractionDigits:2,maximumFractionDigits:2}):'তথ্য পাওয়া যায়নি';
  const states:Record<string,string>={active:'সক্রিয়',limited:'সীমাবদ্ধ',partial:'আংশিক সীমাবদ্ধ',pending:'অপেক্ষমাণ',completed:'সম্পন্ন',paid:'পেমেন্ট নিশ্চিত',rejected:'প্রত্যাখ্যাত',review:'পর্যালোচনাধীন',expired:'মেয়াদ শেষ',cancelled:'বাতিল'};
  const status=(v:unknown)=>states[String(v)]??'অবস্থা জানা যায়নি';
  const types:Record<string,string>={deposit:'জমা',withdraw:'উত্তোলন',withdraw_charge:'ক্যাশ-আউট চার্জ'};
  const verification:Record<string,string>={
    'unavailable':'যাচাইয়ের তথ্য পাওয়া যায়নি',
    'not found':'পেমেন্ট পাওয়া যায়নি',
    'not verified / unavailable':'যাচাই হয়নি অথবা যাচাইয়ের তথ্য পাওয়া যায়নি',
    'verified; already credited':'যাচাই হয়েছে; টাকা আগেই যোগ হয়েছে',
    'verified; already used/claimed — staff review required':'যাচাই হয়েছে; পেমেন্টটি আগেই ব্যবহার বা দাবি করা হয়েছে—স্টাফের পর্যালোচনা প্রয়োজন',
    'verified; not credited — use the existing payment processing path':'যাচাই হয়েছে; টাকা এখনো যোগ হয়নি—বর্তমান পেমেন্ট প্রসেসিং ব্যবস্থা ব্যবহার করুন',
  };
  const uid=r.uid?`ইউআইডি ${r.uid}\n`:'';
  let text='';
  switch(r.kind) {
    case 'adjust':text=`ম্যানুয়াল সমন্বয় ${money(r.delta)} সম্পন্ন হয়েছে। ${r.duplicate?'সেই সমন্বয়ের পর সংরক্ষিত ব্যালেন্স':'নতুন ব্যালেন্স'}: ${money(r.balance)}। এটি অপারেটরের সমন্বয়, ডিপোজিট যাচাই নয়।`;break;
    case 'account':text=`ব্যালেন্স: ${money(r.balance)}\nঅ্যাকাউন্টের অবস্থা: ${status(r.status??'active')}`;break;
    case 'lock':case 'partial':case 'unlock':text=`অ্যাকাউন্টের অবস্থা: ${status(r.status)}।`;break;
    case 'reset_pin':text='উত্তোলনের পিন রিসেট হয়েছে। পরবর্তী উত্তোলনের সময় ব্যবহারকারীকে নতুন পিন সেট করতে হবে।';break;
    case 'approve':text='প্যানেলের মাধ্যমে অনুরোধটি সম্পন্ন হিসেবে চিহ্নিত হয়েছে। এটি দিয়ে বাইরে টাকা পাঠানো হয়েছে বলে নিশ্চিত করা হচ্ছে না।';break;
    case 'reject':text='প্যানেলের মাধ্যমে অনুরোধটি প্রত্যাখ্যান করা হয়েছে; প্রযোজ্য হলে বর্তমান নিয়মে টাকা ফেরত দেওয়া হয়েছে।';break;
    case 'deposit_check':text=`সাইটে ডিপোজিটের অবস্থা: ${status(r.status)}। পেট্রেস: ${verification[String(r.verification)]??'যাচাইয়ের তথ্য পাওয়া যায়নি'}। ম্যানুয়ালি কোনো টাকা যোগ করা হয়নি।`;break;
    default:{const rows=Array.isArray(r.rows)?r.rows as Record<string,unknown>[]:[];text=rows.length?rows.map(x=>`${x.id}\n${types[String(x.type)]??x.game_id??'লেনদেন'}${x.status!==undefined?' '+status(x.status):''} ${money(x.amount??x.bet_amount)}${x.payout!==undefined?' / প্রাপ্ত অর্থ '+money(x.payout):''}`).join('\n'): 'মিলে যায় এমন কোনো রেকর্ড পাওয়া যায়নি।';}
  }
  return `${r.duplicate?'এটি আগেই সম্পন্ন হয়েছে—একই কাজ আবার করা হয়নি।\n':''}${uid}${text}`.slice(0,3500);
}
