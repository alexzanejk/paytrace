import assert from 'node:assert/strict';
import { parseSupportCommand, supportReply, canHandleGroup } from '../supabase/functions/telegram/site-support-logic.ts';

assert.deepEqual(parseSupportCommand('/deposit tce2eb273b DKT1234567', 'boss12339_bot'), {kind:'deposit', uid:'tce2eb273b', reference:'DKT1234567'});
assert.deepEqual(parseSupportCommand('/withdrawal@boss12339_bot tce2eb273b WD-123', 'boss12339_bot'), {kind:'withdrawal', uid:'tce2eb273b', reference:'WD-123'});
assert.equal(parseSupportCommand('/deposit@otherbot tce2eb273b DKT1234567','boss12339_bot'), null);
assert.equal(parseSupportCommand('TrxID DKT1234567', 'boss12339_bot'), null);
assert.equal(parseSupportCommand('/deposit nonsense ABC', 'boss12339_bot'), 'usage');
assert.equal(parseSupportCommand('/withdrawal tce2eb273b WD-123 extra','boss12339_bot'), 'usage');
assert.equal(canHandleGroup({chat:{id:-1,type:'supergroup'},from:{id:7}}, '-1'),true);
for (const m of [
 {chat:{id:-2,type:'supergroup'},from:{id:7}},
 {chat:{id:-1,type:'supergroup'},from:{id:7,is_bot:true}},
 {chat:{id:-1,type:'supergroup'},from:{id:7},sender_chat:{id:-1}},
 {chat:{id:-1,type:'supergroup'},from:{id:7},forward_origin:{}},
 {chat:{id:-1,type:'private'},from:{id:7}},
]) assert.equal(canHandleGroup(m,'-1'),false);
assert.match(supportReply({code:'not_linked'}), /support/i);
assert.match(supportReply({code:'unavailable'}), /pending|unavailable/i);
assert.match(supportReply({code:'ok',kind:'deposit',site_status:'completed',payment:'verified'}), /already|recorded/i);
assert.match(supportReply({code:'ok',kind:'deposit',site_status:'pending',payment:'verified'}), /not credited|not added/i);
assert.match(supportReply({code:'ok',kind:'withdrawal',site_status:'completed',payment:'verified'}), /not proof.*payout/i);
assert.doesNotMatch(supportReply({code:'error',phone:'01700000000',token:'secret'}), /01700000000|secret/);
console.log('site-support parser and replies passed');
