import { readFileSync } from "node:fs";
import { trxCandidates } from "../supabase/functions/telegram/candidates.ts";
import { trxCandidates as workerCandidates } from "../ocr-worker/src/candidates.ts";
import { conflictWarnText, ownerClaimText, replyFor, welcomeText } from "../supabase/functions/telegram/wording.ts";
import {
  CONFLICT_WARN_WORDS, DM_WORDS, NOT_FOUND_DEFAULT_TEXT, NOT_FOUND_WORDS, OWNER_WORDS, STATUS_ORDER, notFoundMark, notFoundWaitProblem, STATUS_WORDS, claimDetail, reactionMark, cleanTrx, connectState, dmById, dmState, inviteText, needsOwner, needsYou, ownerCommand, ownerState, partLabel, paymentLine, periodRange, personLabel, statusCounts, userLabel,
  type Claim,
} from "../dashboard/src/lib/telegram.ts";

let pass = 0, fail = 0;
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log("  ok  ", name); }
  else { fail++; console.log("  FAIL", name, extra ?? ""); }
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// ---- the TrxID reader: the real OCR reads of 2026-11-20 ----
const sample = "TrxID DKJONWWLEH Dp 777bajii 01704241450 76CCGNVE 7ECP7UQZ aaaa 1234567890 SUCCESSFUL abcdefgh TrxID:DKJ5NIP2IJ. dkj9nj4deb";
const want = ["DKJONWWLEH", "777BAJII", "76CCGNVE", "7ECP7UQZ", "1234567890", "SUCCESSFUL", "DKJ5NIP2IJ", "DKJ9NJ4DEB"];
check("candidates: 8 with letter and digit, 10 with a letter (a bKash digit read as O still counts), 10 digits, upper case, once, in order", same(trxCandidates(sample), want), trxCandidates(sample));
check("a phone number (11 digits) and short words are not candidates", same(trxCandidates("01704241450 Cash Out Fee Tk 9.25"), []));
check("nothing in empty or null", same(trxCandidates(""), []) && same(trxCandidates(null), []));
check("the worker's copy reads the same", same(workerCandidates(sample), trxCandidates(sample)));
check("the two TypeScript copies are byte for byte the same file", readFileSync("supabase/functions/telegram/candidates.ts", "utf8") === readFileSync("ocr-worker/src/candidates.ts", "utf8"));
check("the SQL copy carries the same rule", /length\(t\) = 8 and t ~ '\[A-Z\]' and t ~ '\[0-9\]'\) or \(length\(t\) = 10 and t ~ '\[A-Z\]'\) or \(t ~ '\^\[0-9\]\{10\}\$'\)/.test(readFileSync("supabase/migrations/20261120_112_telegram_claims.sql", "utf8")));
check("113 keeps 112's reader and adds paid, the thumbs-up and the site username", /tg_claim_judge2/.test(readFileSync("supabase/migrations/20261120_113_telegram_react_and_username.sql", "utf8")) && /'paid'/.test(readFileSync("supabase/migrations/20261120_113_telegram_react_and_username.sql", "utf8")));

// ---- the bot's replies ----
const base = { kind: "text" as const, ocrStatus: "none" as const, trx: "DKJ9NWWLEH", amount: 500 };
check("mode off: silence always", replyFor({ ...base, status: "unmatched", mode: "off" }) === null && replyFor({ ...base, status: "matched", mode: "off" }) === null);
check("a match is answered only in 'all'", replyFor({ ...base, status: "matched", mode: "problems" }) === null && replyFor({ ...base, status: "matched", mode: "all" })?.kind === "received");
check("'received' never says found or verified", !/পাওয়া|found|verified/i.test(replyFor({ ...base, status: "matched", mode: "all" })!.text));
check("held is answered in 'problems'", replyFor({ ...base, status: "held", mode: "problems" })?.kind === "held");
check("a photo not yet read is not asked for text", replyFor({ ...base, kind: "photo", ocrStatus: "pending", status: "unmatched", mode: "problems" }) === null);
check("a photo read with no TrxID is asked for the TrxID as text", replyFor({ ...base, kind: "photo", ocrStatus: "done", status: "unmatched", mode: "problems" })?.kind === "ask_trx");
check("a text with no TrxID is asked at once", replyFor({ ...base, status: "unmatched", mode: "problems" })?.kind === "ask_trx");
check("duplicate and conflict are answered neutrally", replyFor({ ...base, status: "duplicate", mode: "problems" })?.kind === "duplicate" && !/thief|fake/i.test(replyFor({ ...base, status: "conflict", mode: "problems" })!.text));
check("new, paid, review and ignored are silent", ["new", "paid", "review", "ignored"].every((s) => replyFor({ ...base, status: s as never, mode: "all" }) === null));
check("the TrxID in a reply is cleaned", replyFor({ ...base, trx: "DKJ9<b>NWWLEH", status: "held", mode: "all" })!.text.includes("DKJ9BNWWLEH") === true);

// ---- the page's pure parts ----
check("every status has words and a place in the order", STATUS_ORDER.length === 9 && STATUS_ORDER.every((s) => STATUS_WORDS[s].label.length > 0));
check("the person is named by the Telegram @username only; a site login typed in the post is never used (owner 2026-11-20)", personLabel({ site_username: "t9ceff6182", name: "Crazy", username: "cra_zy1", tg_user_id: 1 }) === "@cra_zy1" && personLabel({ site_username: "t9ceff6182", name: "Rifat", username: null, tg_user_id: 2 }) === "Rifat");
check("user labels: @username before the display name (names are not unique, owner 2026-11-20)", userLabel({ name: "Alice", username: "alice", tg_user_id: 1 }) === "@alice" && userLabel({ name: null, username: null, tg_user_id: 7001 }) === "user 7001" && userLabel({ name: "", username: "bob", tg_user_id: 2 }) === "@bob" && userLabel({ name: "Only Name", username: null, tg_user_id: 3 }) === "Only Name");
const pay = { id: "p", trx_id: "DKJ9NWWLEH", provider: "bkash", amount: 2781, status: "tracked_only", review_reason: null, counterparty: "0182XXXX112", occurred_at: null, phone: "Vivo", paid_out: true };
check("payment line", paymentLine(pay) === "bKash Tk 2,781.00 · TrxID DKJ9NWWLEH · Vivo · already in a payout" && paymentLine(null) === "no transaction");
const claim = (over: Partial<Claim>): Claim => ({
  id: "c", status: "matched", kind: "photo", note: null, candidates: [], ocr_status: "done", tg_user_id: 1, username: "alice", name: "Alice",
  chat_id: -1, message_id: 1, sent_at: "2026-11-20T10:00:00Z", payment: pay, first_claim: null, ...over,
});
check("detail: conflict names the first poster", claimDetail(claim({ status: "conflict", first_claim: { id: "x", tg_user_id: 2, username: "bob", name: "Bob", sent_at: "" } })) === "first submitted by @bob");
check("detail: a first poster who lost to a payout gets the note", claimDetail(claim({ status: "conflict", lost_first: true, note: "posted before @bob, but the transaction was already paid out to them", first_claim: { id: "x", tg_user_id: 2, username: "bob", name: "Bob", sent_at: "" } })) === "posted before @bob, but the transaction was already paid out to them");
check("detail: lost first without a note still says why", claimDetail(claim({ status: "conflict", lost_first: true, first_claim: { id: "x", tg_user_id: 2, username: "bob", name: "Bob", sent_at: "" } })) === "posted first, but it was already paid out to @bob");
check("part: the post itself has no part label", partLabel({ part: 0, parent_claim_id: null }) === null);
check("part: the second TrxID of a post is labelled", partLabel({ part: 1, parent_claim_id: "p" }) === "TrxID 2 of the same post");
check("detail: a new photo waits for the worker", claimDetail(claim({ status: "new", ocr_status: "pending" })) === "waiting for the OCR worker");
check("detail: the note wins, else the read strings", claimDetail(claim({ status: "unmatched", note: "no TrxID in it" })) === "no TrxID in it" && claimDetail(claim({ note: null, candidates: ["A1B2C3D4"] })) === "read: A1B2C3D4");
const some = [claim({}), claim({ status: "conflict" }), claim({ status: "unmatched", kind: "text", candidates: [] }), claim({ status: "held" }), claim({ status: "unmatched", kind: "photo", candidates: [] }), claim({ status: "unmatched", kind: "text", candidates: ["T2515F25A8"] }), claim({ status: "review" })];
const counts = statusCounts(some);
check("counts", counts.matched === 1 && counts.conflict === 1 && counts.unmatched === 3);
check("needs you: conflicts, looks, unread photos and texts with a TrxID-shaped word; plain chat is left out (owner 2026-11-20)", needsOwner(some) === 4 && !needsYou({ status: "unmatched", kind: "text", candidates: [] }) && needsYou({ status: "unmatched", kind: "photo", candidates: [] }) && needsYou({ status: "unmatched", kind: "text", candidates: ["A1B2C3D4"] }) && !needsYou({ status: "matched", kind: "text", candidates: ["A1B2C3D4"] }));
check("connect state: no token", connectState(null, { configured: false }).state === "no_token");
check("connect state: webhook not set", connectState({ group_chat_id: null, group_title: null, reply_mode: "problems", webhook_set_at: null, bot_username: null }, { configured: true, webhook_ok: false, bot: "pt_bot" }).state === "not_connected");
check("connect state: no group yet", connectState({ group_chat_id: null, group_title: null, reply_mode: "problems", webhook_set_at: "x", bot_username: "pt_bot" }, { configured: true, webhook_ok: true, bot: "pt_bot" }).state === "no_group");
check("connect state: ready", connectState({ group_chat_id: -1, group_title: "Payments", reply_mode: "problems", webhook_set_at: "x", bot_username: "pt_bot" }, { configured: true, webhook_ok: true, bot: "pt_bot" }).line === "Receiving Payments as @pt_bot.");
const r = periodRange("today", new Date("2026-11-20T20:30:00Z"));
check("today starts at midnight Dhaka", r.from.toISOString() === "2026-11-20T18:00:00.000Z");
check("7 days back", periodRange("7d", new Date("2026-11-20T20:30:00Z")).from.toISOString() === "2026-11-13T20:30:00.000Z");
check("a typed TrxID is cleaned", cleanTrx(" dkj9 nwwleh ") === "DKJ9NWWLEH");

// private inbox first (migration 119)
check("dm: never opened the bot = group only", dmState(null) === "group_only" && dmState({ dm_since: null, dm_blocked_at: null }) === "group_only");
check("dm: opened the bot = private", dmState({ dm_since: "2026-11-20T10:00:00Z", dm_blocked_at: null }) === "private");
check("dm: refused = blocked", dmState({ dm_since: "2026-11-20T10:00:00Z", dm_blocked_at: "2026-11-20T11:00:00Z" }) === "blocked");
check("dm words exist for every state, and nobody is promised a group reply", (["private", "blocked", "group_only"] as const).every((k) => DM_WORDS[k].label && DM_WORDS[k].meaning && !/go to the group|posted in the group/.test(DM_WORDS[k].meaning)));
check("dm rows by id", dmById([{ tg_user_id: 5, dm_since: "x", dm_blocked_at: null }]).get(5)?.dm_since === "x" && dmById(null).size === 0);
const inv = inviteText("boss12339_bot");
check("invitation names the bot once per language and says Start", inv.split("@boss12339_bot").length === 3 && inv.includes("Start") && inv.includes("নম্বরসহ"));
check("invitation without a bot name still reads", inviteText(null).includes("our bot") && !inviteText("@x").includes("@@"));
check("welcome: the first private message explains, later ones point to the group", welcomeText(true).includes("ব্যক্তিগতভাবে") && welcomeText(false).includes("গ্রুপে") && !/\d{5,}/.test(welcomeText(true) + welcomeText(false)));

// copies of private notices to the owner (migration 121)
check("owner: not paired", ownerState(null) === "unset" && ownerState({ owner_chat_id: null, owner_copy: true }) === "unset");
check("owner: paired and on / off", ownerState({ owner_chat_id: 5, owner_copy: true }) === "on" && ownerState({ owner_chat_id: 5, owner_copy: null }) === "on" && ownerState({ owner_chat_id: 5, owner_copy: false }) === "off");
check("owner command keeps only the six digits", ownerCommand("482913") === "/owner 482913" && ownerCommand(" 48-29-13x ") === "/owner 482913");
check("owner words for every state", (["unset", "on", "off"] as const).every((k) => OWNER_WORDS[k].length > 10));
check("bot answers to /owner never carry a code", !/\d{4,}/.test(ownerClaimText("claimed") + ownerClaimText("wrong") + ownerClaimText("expired") + ownerClaimText("no_code")) && ownerClaimText("expired").includes("মেয়াদ শেষ") && ownerClaimText("claimed").includes("কপি"));
// ---- migration 124: the thumbs-down and the warning on a conflicting post (owner 2026-11-21: "name them") ----
const warn1 = conflictWarnText({ trx: "76CQOWIY", firstWho: "@Oli44443", swapped: false });
check("conflict warning names the first poster, carries the TrxID, asks to delete, in Bangla only", warn1.includes("@Oli44443") && warn1.includes("76CQOWIY") && !warn1.includes("delete this post") && warn1.includes("মুছে ফেলুন") && warn1.startsWith("👎"));
const warn2 = conflictWarnText({ trx: "76cqowiy", firstWho: " Bob\u0007 Smith ", swapped: true });
check("swapped warning says the transaction was confirmed for the other person; the name is cleaned, the TrxID upper-cased", warn2.includes("Bob Smith-এর লেনদেন বলে নিশ্চিত") && warn2.includes("76CQOWIY") && !/\u0007/.test(warn2));
check("warning with nobody known says 'someone else'", conflictWarnText({ trx: "X", firstWho: null, swapped: false }).includes("অন্য একজন"));
check("reaction mark: 👍 on a reacted match, 👎 on a reacted conflict (with the warning in words), pending shows the thumb to come, nothing otherwise",
  reactionMark({ reacted: true })?.emoji === "👍"
  && reactionMark({ reacted: true, react_kind: "down", warned: true })?.emoji === "👎" && /naming the person/.test(reactionMark({ reacted: true, react_kind: "down", warned: true })!.title)
  && /someone else/.test(reactionMark({ reacted: true, react_kind: "down", warned: true, warn_swapped: true })!.title)
  && reactionMark({ reacted: false, react_pending: true, react_kind: "down" })?.emoji === "👎"
  && reactionMark({ reacted: false }) === null);
// migration 127: the "payment not received" reply
check("not-found mark: nothing, sending, sent with the time, taken back",
  notFoundMark({}) === null
  && notFoundMark({ nf_pending: true, nf_trx: "DKL8QUSIOE" })?.text === "✉ not received (sending)"
  && notFoundMark({ nf_sent_at: "2026-11-21T12:00:00Z", nf_trx: "DKL8QUSIOE" }, () => "6:00 PM")?.text === "✉ not received (sent 6:00 PM)"
  && /DKL8QUSIOE/.test(notFoundMark({ nf_sent_at: "2026-11-21T12:00:00Z", nf_trx: "DKL8QUSIOE" })!.title)
  && notFoundMark({ nf_sent_at: "2026-11-21T12:00:00Z", nf_undone: true, nf_trx: "DKL8QUSIOE" })?.text === "✉ taken back"
  && notFoundMark({ nf_sent_at: "2026-11-21T12:00:00Z", nf_undone: true })?.tone === "idle");
check("not-found wait: whole minutes 5..180", notFoundWaitProblem("20") === null && notFoundWaitProblem("5") === null && notFoundWaitProblem("180") === null
  && notFoundWaitProblem("4") !== null && notFoundWaitProblem("181") !== null && notFoundWaitProblem("2.5") !== null && notFoundWaitProblem("") !== null && notFoundWaitProblem("-5") !== null);
check("not-found default text names the TrxID placeholder and matches the migration's words",
  NOT_FOUND_DEFAULT_TEXT.includes("{trx}") && NOT_FOUND_DEFAULT_TEXT.length <= 400
  && readFileSync(new URL("../supabase/migrations/20261122_127_telegram_not_found_reply.sql", import.meta.url), "utf8").includes("select '" + NOT_FOUND_DEFAULT_TEXT + "'::text;"));
check("not-found words say the bot takes the reply back", /deletes its own reply/.test(NOT_FOUND_WORDS.meaning) && /\{trx\}/.test(NOT_FOUND_WORDS.text));
check("conflict-warn words exist for the switch", CONFLICT_WARN_WORDS.label.length > 0 && CONFLICT_WARN_WORDS.on.includes("👎") && CONFLICT_WARN_WORDS.off.includes("no reaction"));

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
