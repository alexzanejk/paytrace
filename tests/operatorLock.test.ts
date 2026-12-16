import assert from 'node:assert/strict';
import {parseLockCommand} from '../supabase/functions/telegram/operatorLock.ts';
const reason='অস্বাভাবিক গেম কার্যকলাপ শনাক্ত হয়েছে';
for(const text of ['lock UID t123456789','UID t123456789 lock koren','লক করেন UID t123456789','@playerone lock kore den']) {
 const r=parseLockCommand(text);assert.equal(r?.kind,'lock',text);assert.equal(r?.reason,reason);assert.equal(r?.amount_minor,undefined);
}
assert.deepEqual(parseLockCommand('unlock','UID t123456789'),{kind:'unlock',uid:'t123456789'});
assert.deepEqual(parseLockCommand('lock koren','@playerone'),{kind:'lock',uid:'playerone',reason});
assert.deepEqual(parseLockCommand('Lock 4290৳','UID t123456789'),{kind:'lock',uid:'t123456789',reason,amount_minor:429000});
assert.deepEqual(parseLockCommand('lock UID t123456789 2569 taka'),{kind:'lock',uid:'t123456789',reason,amount_minor:256900});
assert.equal(parseLockCommand('lock UID t123456789','UID t987654321')?.kind,'clarify');
for(const text of ['do not lock UID t123456789','did you unlock UID t123456789','unlock or lock UID t123456789','lock? UID t123456789']) {
 assert.notEqual(parseLockCommand(text)?.kind,'lock',text);assert.notEqual(parseLockCommand(text)?.kind,'unlock',text);
}
assert.equal(parseLockCommand('lock','UID t123456789 UID t987654321')?.kind,'clarify');
assert.equal(parseLockCommand('lock','random profile description')?.kind,'clarify');
console.log('normal locks, reply identity, conflicts and optional amounts passed');
