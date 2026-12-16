import type {OperatorRequest} from './operatorRequests.ts';
const defaultReason='অস্বাভাবিক গেম কার্যকলাপ শনাক্ত হয়েছে';
const help=():OperatorRequest=>({kind:'clarify',message:'লক/আনলকের জন্য একটি নির্দিষ্ট ইউআইডি দিন, অথবা সেই ইউআইডির মেসেজের উত্তরে lock / unlock লিখুন। উদাহরণ: UID t123456789 lock 4290 বা lock। এই অনুরোধে কোনো অর্থের পরিমাণ ব্যবহার করা হয়নি।'});
const idPattern=/(?:\buid\b|ইউআইডি)\s*[:=]?\s*([a-z0-9_-]{3,64})\b|\bt[0-9a-f]{9}\b|\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b|@([a-z0-9_]{3,64})\b/giu;
const ids=(s:string)=>[...s.matchAll(idPattern)].map(m=>m[1]??m[2]??m[0]);

/** Explicit imperative only. Reply text supplies identity, never an action or an amount. */
export function parseLockCommand(raw:string,reply=''):OperatorRequest|null {
  if(raw.length>1000||reply.length>1000)return null;
  const source=raw.trim().replace(/^@boss12339_bot\s+/i,'');
  const split=source.search(/\b(?:reason|because)\s*[:=]?\s|কারণ\s*[:=]?\s/u);
  const command=(split<0?source:source.slice(0,split)).toLowerCase().replace(/[০-৯]/g,c=>String('০১২৩৪৫৬৭৮৯'.indexOf(c)));
  const reason=split<0?defaultReason:source.slice(split).replace(/^(?:reason|because|কারণ)\s*[:=]?\s*/iu,'').trim().slice(0,180)||defaultReason;
  const explicit=ids(command);
  const withoutIds=command.replace(idPattern,' ');
  const amountTokens=withoutIds.replace(/৳/g,' ').replace(/\b(?:taka|tk|bdt)\b|টাকা/gu,' ').match(/[+-]?\d[\w.,+-]*/g)??[];
  if(amountTokens.length>1)return help();
  let amount_minor:number|undefined;
  let sentence=withoutIds;
  if(amountTokens.length===1){
    if(!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(amountTokens[0]))return help();
    const minor=Math.round(Number(amountTokens[0].replace(/,/g,''))*100);
    if(!Number.isSafeInteger(minor)||minor<0||minor>100000000)return help();
    if(minor>0)amount_minor=minor;
    const escaped=amountTokens[0].replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
    sentence=sentence.replace(new RegExp(`(?:৳\\s*|tk\\.?\\s*|bdt\\s*)?${escaped}(?:\\s*(?:৳|taka|tk\\.?|bdt|টাকা))?`,'iu'),' ');
  }
  sentence=sentence.replace(/\s+/g,' ').trim();
  const match=sentence.match(/^(?:please )?(lock|block|suspend|unlock|unblock|reactivate|লক|ব্লক|আনলক)(?: account)?(?: (?:please|koren|korun|koro|kore den|kore din|করেন|করুন|করো|করে দেন|করে দিন|করে দিন প্লিজ))?[.!]?$/u);
  if(!match)return null;
  const context=ids(reply.toLowerCase());
  // Do not silently choose between an explicit UID and a different replied-to account.
  const candidates=[...new Set([...explicit,...context])];
  if(candidates.length!==1)return help();
  const kind=/^(?:unlock|unblock|reactivate|আনলক)$/u.test(match[1])?'unlock':'lock';
  return {kind,uid:candidates[0],...(kind==='lock'?{reason,...(amount_minor!==undefined?{amount_minor}:{})}:{})};
}
