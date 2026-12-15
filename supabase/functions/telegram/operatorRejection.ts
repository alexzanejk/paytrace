import type {OperatorRequest} from './operatorRequests.ts';

export interface ImageMessage {
  message_id:number;chat:{id:number};sender_chat?:unknown;forward_origin?:unknown;forward_date?:unknown;
  text?:string;caption?:string;
  photo?:Array<{file_id:string;width:number;height:number}>;
  document?:{file_id:string;mime_type?:string};
  reply_to_message?:ImageMessage;
}
const normalize=(s:string)=>s.replace(/[০-৯]/g,c=>String('০১২৩৪৫৬৭৮৯'.indexOf(c))).toLowerCase();
const clarify=(message:string):OperatorRequest=>({kind:'clarify',message});
const ambiguous=()=>clarify('ইউআইডি বা রেফারেন্সে একাধিক/ভিন্ন তথ্য আছে। একটি নির্দিষ্ট অনুরোধের স্ক্রিনশট, ইউআইডি ও প্রত্যাখ্যানের কারণ দিন। কোনো পরিবর্তন করা হয়নি।');
const uidPattern=/(?:\buid\b|ইউআইডি)\s*[:=]?\s*([a-z0-9_-]{3,64})\b/giu;
const refPattern=/\b(?:ref(?:erence)?|trx(?:id)?|tx(?:id)?|order(?:_id)?)\s*[:=]?\s*([a-z0-9_-]{3,100})\b/giu;
// Explicit staff selection; order and wording match the existing transaction panel.
const withdrawalReasons=[
  'আপনি সম্পূর্ণ এজেন্ট ক্যাশআউট চার্জ পরিশোধ করেননি',
  'আপনি ভুল ক্যাশআউট চার্জ পরিমাণ পরিশোধ করেছেন',
  'সম্পূর্ণ ক্যাশআউট এজেন্ট চার্জ পরিশোধ করে আবার উইথড্র করুন',
] as const;
const reasonHelp=()=>clarify('উইথড্র প্রত্যাখ্যানের জন্য একটি কারণ নির্বাচন করুন: 1, 2 অথবা 3। উদাহরণ: WD-982302 reject withdraw 2। কোনো পরিবর্তন করা হয়নি।');

/** Only the current staff message supplies the action and reason; OCR never supplies instructions. */
export function parseRejectionCommand(raw:string):OperatorRequest|null {
  if(!raw || raw.length>1000) return null;
  raw=raw.trim();
  const text=normalize(raw).trim();
  const split=text.search(/\b(?:reason|because)\s*[:=]?\s|কারণ\s*[:=]?\s/u);
  let sentence=split<0?text:text.slice(0,split);
  let reason=split<0?undefined:raw.slice(split).replace(/^(?:reason|because|কারণ)\s*[:=]?\s*/iu,'').trim().slice(0,180);
  const uids=[...sentence.matchAll(uidPattern)].map(m=>m[1]);
  const refs=[...sentence.matchAll(refPattern)].map(m=>m[1]);
  sentence=sentence.replace(uidPattern,' ').replace(refPattern,' ');
  const bareUidPattern=/\bt[0-9a-f]{9}\b|\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/giu;
  uids.push(...[...sentence.matchAll(bareUidPattern)].map(m=>m[0]));
  sentence=sentence.replace(bareUidPattern,' ');
  const bareRefs=[...sentence.matchAll(/\bwd-\d{3,20}(?![\w-])/giu)];
  refs.push(...bareRefs.map(m=>m[0]));
  sentence=sentence.replace(/\bwd-\d{3,20}(?![\w-])/giu,' ').replace(/^@boss12339_bot\s+/,'').replace(/\s+/g,' ').trim();
  const selection=sentence.match(/\s+([0-9]+(?:\s+[0-9]+)*)[.!]?$/u);
  if(selection) sentence=sentence.slice(0,selection.index).trim();
  if(!/^(?:please )?(?:reject|rejct|decline|রিজেট|রিজেক্ট|প্রত্যাখ্যান)(?: (?:withdraw(?:al)?|transaction|deposit|request))?(?: (?:please|koren|korun|koro|kore den|kore din|করেন|করুন|করো|করে দেন|করে দিন))?[.!]?$/u.test(sentence)) return null;
  if(uids.length>1 || refs.length>1) return ambiguous();
  const numericReason=reason!==undefined&&/^[0-9\s]+$/u.test(normalize(reason));
  if(selection||numericReason) {
    const selected=selection?.[1]??normalize(reason!);
    if((selection&&reason!==undefined)||! /^[123]$/u.test(selected)) return reasonHelp();
    // These presets describe withdrawals only; never apply them to a deposit command.
    if(/\bdeposit\b/u.test(sentence)||(!/\bwithdraw(?:al)?\b/u.test(sentence)&&!refs.some(r=>/^wd-\d{3,20}$/u.test(r)))) return reasonHelp();
    reason=withdrawalReasons[Number(selected)-1];
  }
  return {kind:'reject',...(uids[0]?{uid:uids[0]}:{}),...(refs[0]?{reference:refs[0]}:{}),...(reason?{reason}:{})};
}

/** Repeated OCR passes may repeat a reference; differing references must not be collapsed. */
export function resolveRejection(action:OperatorRequest,evidence:string,image=false):OperatorRequest {
  const text=normalize(evidence).slice(0,5000);
  const uids=[...new Set([...text.matchAll(uidPattern)].map(m=>m[1]))];
  // Charge ref#, masked phones and OCR's generic "candidates" are not withdrawal references.
  const labels=[...text.matchAll(/(?:\bref(?:erence)?|রেফারেন্স)\s*[:#=]+\s*([^\s,;]+)/giu)]
    .filter(m=>!/(?:charge|fee)\s*$/u.test(text.slice(Math.max(0,m.index!-25),m.index)));
  if(labels.some(m=>!/^wd-\d{3,20}$/u.test(m[1]))) return ambiguous();
  const refs=[...new Set(labels.map(m=>m[1]))];
  if(image&&refs.length===0) return clarify('স্ক্রিনশটের লেনদেনের রেফারেন্স পরিষ্কারভাবে পড়া যায়নি। একটি পরিষ্কার স্ক্রিনশট দিন, অথবা ইউআইডি, রেফারেন্স ও কারণসহ সম্পূর্ণ লিখিত প্রত্যাখ্যানের অনুরোধ দিন। কোনো পরিবর্তন করা হয়নি।');
  if(uids.length>1 || refs.length>1 || (action.uid&&uids[0]&&action.uid!==uids[0]) || (action.reference&&refs[0]&&action.reference!==refs[0])) return ambiguous();
  const uid=action.uid??uids[0],reference=action.reference??refs[0];
  const referenceLookup=!!reference&&/^wd-\d{3,20}$/u.test(reference);
  const missing=[!uid&&!referenceLookup?'ইউআইডি':'',!reference?'লেনদেনের রেফারেন্স':'',!action.reason?'প্রত্যাখ্যানের কারণ':''].filter(Boolean);
  if(missing.length) return clarify(`${missing.join(', ')} পাওয়া যায়নি। লিখুন: reject withdraw ref <রেফারেন্স> কারণ <কারণ>। একটি নির্দিষ্ট WD রেফারেন্স থাকলে ইউআইডি আলাদা করে দিতে হবে না। কোনো পরিবর্তন করা হয়নি।`);
  return {kind:'reject',...(uid?{uid}:{}),reference,reason:action.reason};
}

export function imageSource(m:ImageMessage):{file_id:string;source_message_id:number}|null {
  const source=(m.photo?.length||m.document)?m:m.reply_to_message;
  if(!source || source.chat.id!==m.chat.id || source.sender_chat || source.forward_origin || source.forward_date) return null;
  const photo=[...(source.photo??[])].sort((a,b)=>b.width*b.height-a.width*a.height)[0];
  const file=photo?.file_id??(source.document?.mime_type?.startsWith('image/')?source.document.file_id:undefined);
  return file?{file_id:file,source_message_id:source.message_id}:null;
}
