import assert from 'node:assert/strict';
import {parseRejectionCommand,resolveRejection} from '../supabase/functions/telegram/operatorRejection.ts';
const reasons=[
 'আপনি সম্পূর্ণ এজেন্ট ক্যাশআউট চার্জ পরিশোধ করেননি',
 'আপনি ভুল ক্যাশআউট চার্জ পরিমাণ পরিশোধ করেছেন',
 'সম্পূর্ণ ক্যাশআউট এজেন্ট চার্জ পরিশোধ করে আবার উইথড্র করুন',
];
for(let i=1;i<=3;i++) {
 for(const command of [`WD-982302 reject withdraw ${i}`,`reject withdraw ref WD-982302 reason ${i}`,`WD-982302 রিজেক্ট করেন কারণ ${'১২৩'[i-1]}`]) {
  const parsed=parseRejectionCommand(command)!;
  assert.deepEqual(resolveRejection(parsed,''),{kind:'reject',reference:'wd-982302',reason:reasons[i-1]},command);
 }
}
assert.equal(parseRejectionCommand('reject t123456789 ref WD-982302 reason 2')?.reason,reasons[1]);
assert.equal(parseRejectionCommand('reject UID t123456789 order WD-982302 reason 3')?.reason,reasons[2]);
for(const command of ['WD-982302 reject withdraw 0','WD-982302 reject withdraw 4','WD-982302 reject withdraw 12','WD-982302 reject withdraw 1 2','WD-982302 reject withdraw 1 reason 2','WD-982302 reject withdraw reason 4','reject deposit ref DEP-123 reason 1']) {
 assert.equal(parseRejectionCommand(command)?.kind,'clarify',command);
}
for(const command of ['do not reject withdraw 1','if pending WD-982302 reject withdraw 2','WD-982302 reject withdraw 1?','1']) {
 assert.equal(parseRejectionCommand(command),null,command);
}
assert.equal(resolveRejection(parseRejectionCommand('WD-982302 reject withdraw')!,'').kind,'clarify','no default or automatic rotation');
assert.equal(parseRejectionCommand('WD-982302 reject withdraw কারণ স্টাফের নির্বাচিত কারণ')?.reason,'স্টাফের নির্বাচিত কারণ');
assert.deepEqual(resolveRejection(parseRejectionCommand('reject withdraw 2')!,'Ref: WD-982302',true),{kind:'reject',reference:'wd-982302',reason:reasons[1]});
assert.equal(resolveRejection(parseRejectionCommand('reject withdraw 2')!,'Ref: WD-982302\nRef: WD-123456',true).kind,'clarify');
console.log('numbered withdrawal reasons: exact mappings, Bengali digits, explicit selection and ambiguity passed');
