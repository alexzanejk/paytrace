import {
  afterPage, DEFAULT_BASE, firstState, httpWords, nextUrl, readEntry, readPage, readState, reversedText, saysNotPaid,
} from "../supabase/functions/agent-sync/logic.ts";

let pass = 0, fail = 0;
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log("  ok  ", name); }
  else { fail++; console.log("  FAIL", name, extra ?? ""); }
}

const ID = "txe_" + "4271c021a806d8979eae61e282bc89627e54f1cabce75c66b308fa220de88709";

// ---- entries: the developer guide's own example rows ----
const bkash = readEntry({
  entry_id: ID, sequence: 103, operation: "upsert", provider: "bkash", agent_id: "shop-demo-002", agent_number: "01700000002",
  transaction_id: "demo-bkash-001", kind: "cashout", source_category: "Cash Out", direction: "credit", currency: "BDT",
  amount_minor: 10000, amount: "100.00", fee_minor: null, commission_minor: 41, counterparty: "01800000003", status: null,
  occurred_at: "2026-12-18T04:00:00Z", source_observed_at: "2026-12-18T04:00:05Z", recorded_at: "2026-12-18T04:00:06Z",
});
check("a bKash cash out is read", bkash !== null && bkash.provider === "bkash" && bkash.kind === "cashout" && bkash.direction === "credit");
check("money comes from poisha, never the decimal text", bkash?.amount === 100 && bkash?.commission === 0.41 && bkash?.fee === null);
check("the TrxID is kept in capitals", bkash?.transaction_id === "DEMO-BKASH-001");
check("times are kept", bkash?.occurred_at === "2026-12-18T04:00:00.000Z" && bkash?.observed_at === "2026-12-18T04:00:05.000Z");
check("a missing status stays missing (not 'paid', not 'failed')", bkash?.status === null && !saysNotPaid(null));
const del = readEntry({ entry_id: ID, sequence: 151, operation: "delete" });
check("a delete event keeps only the id", del !== null && del.deleted && del.provider === null && del.amount === null);
check("a bad id is dropped", readEntry({ entry_id: "abc", sequence: 1 }) === null);
check("a missing sequence is dropped", readEntry({ entry_id: ID }) === null);
check("an unknown provider is not guessed", readEntry({ entry_id: ID, sequence: 1, provider: "rocket" })?.provider === null);
check("a fractional amount is refused", readEntry({ entry_id: ID, sequence: 1, amount_minor: 10.5 })?.amount === null);
check("a TrxID with odd characters is refused", readEntry({ entry_id: ID, sequence: 1, transaction_id: "DK1 OR 1=1" })?.transaction_id === null);

// ---- the list's own "not paid" words (everything else found is real, owner 2026-12-18) ----
for (const s of ["REVERSED", "Refunded", "FAILED", "cancelled", "DECLINED", "rejected", "VOID"]) check(`'${s}' is not paid`, saysNotPaid(s));
for (const s of ["APPROVED", "SUCCESS", "Completed"]) check(`'${s}' counts as paid`, !saysNotPaid(s));

// ---- where the copy stands ----
check("a fresh copy starts with a full read", readState(null).phase === "snapshot" && readState({}).journal === null);
check("changes without a journal start over", readState({ phase: "changes", after: 5 }).phase === "snapshot");
check("a saved position is kept", JSON.stringify(readState({ phase: "changes", journal: "J", after: 150, cursor: null })) ===
  JSON.stringify({ phase: "changes", journal: "J", after: 150, cursor: null }));
check("first page address", nextUrl(DEFAULT_BASE, firstState()) === `${DEFAULT_BASE}/api/v1/transactions?limit=500`);
check("next snapshot page carries only the cursor and the same limit",
  nextUrl(DEFAULT_BASE, { phase: "snapshot", journal: "J", after: null, cursor: "c/1+" }) === `${DEFAULT_BASE}/api/v1/transactions?limit=500&cursor=c%2F1%2B`);
check("changes ask after the saved position in the saved journal",
  nextUrl(DEFAULT_BASE, { phase: "changes", journal: "J1", after: 150, cursor: null }) === `${DEFAULT_BASE}/api/v1/transactions/changes?limit=500&after=150&journal_id=J1`);
check("a changes chain continues by cursor only",
  nextUrl(DEFAULT_BASE, { phase: "changes", journal: "J1", after: 150, cursor: "X" }) === `${DEFAULT_BASE}/api/v1/transactions/changes?limit=500&cursor=X`);

const page = (hasMore: boolean, cursor: string | null, nextAfter: number) => readPage({
  data: [], pagination: { has_more: hasMore, next_cursor: cursor, next_after: nextAfter, snapshot_sequence: 150 },
  meta: { journal_id: "J1", freshness: [{ agent_id: "a" }] },
})!;
check("a page is read", page(false, null, 150).journal === "J1" && Array.isArray(page(false, null, 150).freshness));
check("not a page", readPage({ data: "x" }) === null && readPage(null) === null);
let s = afterPage(firstState(), page(true, "C2", 100));
check("snapshot with more pages: follow the cursor", s.phase === "snapshot" && s.cursor === "C2" && s.journal === "J1");
s = afterPage(s, page(false, null, 150));
check("snapshot finished: follow changes from its upper bound", s.phase === "changes" && s.after === 150 && s.cursor === null);
s = afterPage(s, page(true, "D", 170));
check("changes with more pages: cursor, position unchanged", s.cursor === "D" && s.after === 150);
s = afterPage(s, page(false, null, 180));
check("changes chain finished: new position, no cursor", s.after === 180 && s.cursor === null);

// ---- words ----
check("a refused key says what to do", /make a new one/.test(httpWords(401, "unauthorized")));
check("a rebuilt list says it starts over", /again from the start/.test(httpWords(409, "journal_changed")));
const t = reversedText({ trx_id: "DK1\nX", amount: 500, status: "REVERSED", provider: "bkash" });
check("the reversal message names the TrxID and says nothing was undone", t.includes("DK1 X") && t.includes("REVERSED") && /Nothing was undone/.test(t));
check("a removed entry says removed", /removed from the agent list/.test(reversedText({ deleted: true })));

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
