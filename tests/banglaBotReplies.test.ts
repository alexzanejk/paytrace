import assert from 'node:assert/strict';
import {replyFor,welcomeText,ownerClaimText,conflictWarnText,banglaNotice} from '../supabase/functions/telegram/wording.ts';
for(const first of [true,false]) assert.doesNotMatch(welcomeText(first),/Thanks|From now|This chat|Please/);
for(const why of ['claimed','wrong','expired','no_code'] as const) assert.doesNotMatch(ownerClaimText(why),/This chat|That code|Check the|dashboard/);
for(const status of ['matched','held','unmatched','duplicate','conflict'] as const) {
 const reply=replyFor({status,kind:'text',ocrStatus:'done',trx:'ABC123',amount:500,mode:'all'})!;
 assert.match(reply.text,/[\u0980-\u09ff]/);assert.doesNotMatch(reply.text,/Received|This TrxID|Could not read/);assert.ok(reply.text.includes('TrxID'));
}
const notice='📋 @staff কে ব্যক্তিগতভাবে পাঠানো হয়েছে / sent privately to @staff:\n\n✅ আপনার পেমেন্ট পাঠানো হয়েছে: Tk 500 → 01700000000 (TrxID ABC123)।\nলেনদেন: XYZ789\nYour payment was sent: Tk 500 to 01700000000, TrxID ABC123.';
const translated=banglaNotice(notice);assert.ok(translated.includes('01700000000'));assert.ok(translated.includes('ABC123'));assert.ok(translated.includes('XYZ789'));assert.ok(translated.includes('@staff'));assert.doesNotMatch(translated,/sent privately|Your payment|Tk /);
assert.equal(banglaNotice('Custom receipt ID Paid:123'), 'Custom receipt ID Paid:123');
assert.doesNotMatch(conflictWarnText({trx:'ABC123',firstWho:null,swapped:false}),/someone else|This TrxID/);
console.log('Bengali bot replies preserve identifiers and payment details');
