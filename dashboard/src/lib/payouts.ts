// Payouts (migration 065, owner 2026-11-08): the owner ticks transactions, keeps a share (20% by default) and sends the
// rest to a number they type or paste. Pure words, arithmetic and checks for the Payout page; the database repeats every
// rule (create_payout / manual_payout), so nothing here is the only guard. No I/O.

/** The same folding as lib/walletNumbers (kept here so this file has no imports and runs in the node tests). */
function normalizeBdNumber(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let d = raw.replace(/\D/g, "");
  if (/^8801[0-9]{9}$/.test(d)) d = "0" + d.slice(3);
  return /^01[0-9]{9}$/.test(d) ? d : null;
}

export type PayoutStatus = "sending" | "paid" | "unsure" | "failed" | "cancelled";
export type PayoutMethod = "cash_in" | "send_money" | "manual";

export interface PayoutRow {
  id: string;
  method: PayoutMethod;
  status: PayoutStatus;
  device_id: string | null;
  provider: string | null;
  from_account: "agent" | "personal" | null;
  to_number: string | null;
  total_amount: number | string;
  fee_reserved?: number | string;
  fee_actual?: number | string | null;
  keep_pct: number | string;
  keep_amount: number | string;
  send_amount: number | string;
  command_id: string | null;
  trx_id: string | null;
  balance_after: number | string | null;
  error: string | null;
  note: string | null;
  created_at: string;
  paid_at: string | null;
  /** A payout recorded by hand for money that is not on the Payout list (migration 099); it has no payout_items. */
  extra?: boolean;
  /** A "failed" answer being checked against the wallet's own list (migration 108). */
  check_since?: string | null;
  check_done_at?: string | null;
  check_note?: string | null;
  for_trx?: string | null;
  for_device?: string | null;
  for_provider?: string | null;
}

export interface PayoutItemRow {
  payout_id: string;
  payment_id: string;
  amount: number | string;
  live: boolean;
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const num = (v: number | string | null | undefined) => (v == null ? 0 : Number(v) || 0);

/** The same split as the database's create_payout: whole taka sent, the rest kept (80% of Tk 497 sends Tk 397). A
 *  personal Send Money also sets aside bKash's fee, taken off what is sent, never off the share kept (owner 2026-11-08). */
export function splitPayout(total: number, keepPct: number, fee = 0): { keep: number; send: number; fee: number } {
  const keep2 = round2((total * keepPct) / 100);
  const send = Math.max(0, Math.floor(round2(total - keep2 - fee) + 1e-9));
  return { keep: round2(total - send - fee), send, fee };
}

/** A typed amount to send: whole taka, commas and Bangla digits allowed ("১২,৩০০" = 12300); null when it is not one. */
export function parseSendAmount(text: string): number | null {
  const t = text.replace(/[০-৯]/g, (d) => String(d.charCodeAt(0) - 0x09e6)).replace(/[\s,]/g, "").replace(/^tk/i, "");
  if (!/^\d{1,6}$/.test(t)) return null;
  return Number(t);
}

/** The keep share that makes the database send exactly `send` taka (owner 2026-11-09: "adjust the payout amount and the
 *  percentage adjusts by itself"). It is passed to create_payout unrounded, so the database's own split lands on the same
 *  whole taka; splitPayout is run on it to prove that before anything is sent. Null when `send` is more than the total
 *  less the fee, or below zero. */
export function keepPctFor(total: number, send: number, fee = 0): number | null {
  if (!(total > 0) || send < 0) return null;
  const keep = round2(total - send - fee);
  if (keep < 0) return null;
  const pct = (keep / total) * 100;
  return splitPayout(total, pct, fee).send === send ? pct : null;
}

/** A typed fee to set aside: 0 to 500 taka, up to two decimals; null when it is not one. */
export function parseFee(text: string): number | null {
  const t = text.replace(/[\s,]/g, "").replace(/^tk/i, "");
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(t)) return null;
  const n = Number(t);
  return n <= 500 ? n : null;
}

/** The fee line on a paid personal send: what was set aside and what bKash really charged. */
export function feeLine(reserved: number, actual: number | null): string {
  if (!reserved && actual == null) return "";
  if (actual == null) return `${taka(reserved)} set aside for the bKash fee (the real fee shows when bKash's SMS arrives)`;
  const diff = round2(reserved - actual);
  if (Math.abs(diff) < 0.005) return `bKash fee ${taka(actual)}, exactly what was set aside`;
  return diff > 0
    ? `bKash fee ${taka(actual)}; ${taka(reserved)} was set aside, so ${taka(diff)} stays with you`
    : `bKash fee ${taka(actual)}; only ${taka(reserved)} was set aside, so ${taka(-diff)} more came out of the wallet`;
}

/** A typed keep share: 0 to 100, up to two decimals; null when it is not one. */
export function parsePct(text: string): number | null {
  const t = text.replace(/[%\s]/g, "");
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(t)) return null;
  const n = Number(t);
  return n >= 0 && n <= 100 ? n : null;
}

/** A typed amount of money: commas, "Tk" and Bangla digits allowed, up to two decimals ("১২,৩০০.৫" = 12300.5);
 *  null when it is not one or is not above 0. */
export function parseMoney(text: string): number | null {
  const t = text.replace(/[০-৯]/g, (d) => String(d.charCodeAt(0) - 0x09e6)).replace(/[\s,]/g, "").replace(/^tk/i, "");
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(t)) return null;
  const n = Number(t);
  return n > 0 ? n : null;
}

/** A payout recorded by hand for money not on the list (migration 099): what came in, what was paid out, what you keep.
 *  An empty "paid out" box means "the default share": the rest is worked out in whole taka like a normal payout. */
export function extraSplit(receivedText: string, sentText: string, defaultPct: number):
  { received: number; sent: number; keep: number; pct: number } | { problem: string } {
  const received = parseMoney(receivedText);
  if (received == null) return { problem: "Type the amount that came in." };
  let sent: number | null;
  if (!sentText.trim()) {
    sent = splitPayout(received, defaultPct).send;
    if (sent <= 0) return { problem: "Type the amount you paid out." };
  } else {
    sent = parseMoney(sentText);
    if (sent == null) return { problem: "Type the amount you paid out (more than 0)." };
  }
  if (sent > received) return { problem: "You paid out more than came in. Check the two amounts." };
  const keep = round2(received - sent);
  return { received, sent, keep, pct: round2((keep / received) * 100) };
}

/** "01612667190" -> "0161 266 7190", easy to read back before sending. */
export const groupDigits = (n: string): string => (n.length === 11 ? `${n.slice(0, 4)} ${n.slice(4, 7)} ${n.slice(7)}` : n);

/** The receiving number, typed twice (owner 2026-11-08: typed or pasted, never picked from a list, so a second entry has to
 *  catch a typo). Returns the number when both are the same Bangladesh mobile number, else the reason in words. */
export function checkNumbers(first: string, second: string): { number: string | null; problem: string } {
  const a = normalizeBdNumber(first);
  if (!first.trim()) return { number: null, problem: "Type or paste the number to send to." };
  if (!a) return { number: null, problem: "That is not a Bangladesh mobile number (11 digits starting 01)." };
  if (!second.trim()) return { number: null, problem: "Type the number a second time to check it." };
  const b = normalizeBdNumber(second);
  if (b !== a) return { number: null, problem: "The two numbers are not the same. Check both." };
  return { number: a, problem: "" };
}

/** Holds that are only an order question still count as real money (migration 061); a fake-SMS suspicion does not. */
const ORDER_ONLY_HOLDS = ["amount_mismatch", "paid_before_order", "wrong_phone", "phone_mismatch", "order_expired_before_payment"];

export interface PayablePayment {
  id: string;
  txn_type: string;
  status: string;
  chain_status: string | null;
  review_reason: string | null;
  /** The owner's override for a payment ignored as "not_ours" (migration 130): on the Payout page only, and only
   *  for this one reason — it can never bypass a fake-SMS hold such as balance_chain_mismatch. */
  payout_override?: boolean;
}

/** Why a transaction cannot be paid out, in words, or null when it can (the database's payout_refusal, mirrored). */
export function payoutRefusal(p: PayablePayment, taken: Set<string>): string | null {
  const notOurs = p.review_reason === "not_ours";
  if (notOurs && !p.payout_override) return "Not one of this phone's wallets";
  if (!["cash_out", "send_money_received", "payment_received"].includes(p.txn_type)) return "Not money received";
  if (notOurs && p.payout_override) return taken.has(p.id) ? "Already paid out" : null;
  const counted = ["unmatched", "matched", "tracked_only"].includes(p.status) ||
    (p.status === "review" && p.chain_status === "ok" && ORDER_ONLY_HOLDS.some((h) => (p.review_reason ?? "").startsWith(h)));
  if (!counted) return p.status === "review" ? HELD_REFUSAL : "Not counted";
  if (taken.has(p.id)) return "Already paid out";
  return null;
}

export const HELD_REFUSAL = "Held for review";

/** A held transaction can still be ticked, but only to be marked paid BY HAND (owner 2026-11-11, migration 092): it stays held
 *  on Review, and no phone ever sends money for it. Ignored, not-ours and other refusals are never tickable. */
export function tickableRefusal(why: string | null): boolean {
  return why === null || why === HELD_REFUSAL;
}

/** At most this many transactions in one payout (the database's own limit). */
export const MOST_TICKS = 200;

/** Ticks outlive the list (owner 2026-11-14: "selecting one you can't search another"). After each load, decide which
 *  ticks stay. `list` = the rows on screen, `picked` = fresh copies of ticked rows that are NOT on screen, `asked` = the
 *  off-screen ids that load asked the database for. A tick is dropped only on fresh evidence: its row came back and can
 *  no longer be paid, or it was asked for and did not come back. A tick nobody has checked yet is kept. */
export function settleTicks<T extends PayablePayment>(
  ticked: string[], list: T[], picked: T[], asked: string[], taken: Set<string>,
): { keep: string[]; dropped: { id: string; why: string }[] } {
  const fresh = new Map<string, T>();
  for (const r of picked) fresh.set(r.id, r);
  for (const r of list) fresh.set(r.id, r);
  const wasAsked = new Set(asked);
  const keep: string[] = [];
  const dropped: { id: string; why: string }[] = [];
  for (const id of ticked) {
    const row = fresh.get(id);
    if (row) {
      const why = payoutRefusal(row, taken);
      if (tickableRefusal(why)) keep.push(id); else dropped.push({ id, why: why! });
    } else if (wasAsked.has(id)) {
      dropped.push({ id, why: "No longer in PayTrace" });
    } else {
      keep.push(id);
    }
  }
  return { keep, dropped };
}

/** The ticked rows in the order they were ticked: the freshest copy of each (on screen, else re-read, else as ticked). */
export function tickedRows<T extends { id: string }>(ticked: string[], list: T[], picked: T[], kept: Map<string, T>): T[] {
  const onScreen = new Map(list.map((r) => [r.id, r]));
  const reRead = new Map(picked.map((r) => [r.id, r]));
  return ticked.map((id) => onScreen.get(id) ?? reRead.get(id) ?? kept.get(id)).filter((r): r is T => !!r);
}

/** The tick at the top of the list: adds every payable row on screen to the ticks (up to the limit), or, when they are
 *  all ticked already, takes just those off. Ticks on rows that are not on screen are never touched. */
export function toggleShown(ticked: string[], shownIds: string[], most = MOST_TICKS): string[] {
  const have = new Set(ticked);
  if (shownIds.length > 0 && shownIds.every((id) => have.has(id))) {
    const off = new Set(shownIds);
    return ticked.filter((id) => !off.has(id));
  }
  const out = [...ticked];
  for (const id of shownIds) {
    if (out.length >= most) break;
    if (!have.has(id)) { out.push(id); have.add(id); }
  }
  return out;
}

/** What to say when ticks were taken off by a re-check. */
export function droppedLine(dropped: { id: string; why: string }[], trxOf: (id: string) => string | undefined): string {
  if (!dropped.length) return "";
  const names = dropped.slice(0, 3).map((d) => `${trxOf(d.id) ?? "one transaction"} (${d.why.toLowerCase()})`).join(", ");
  const more = dropped.length > 3 ? ` and ${dropped.length - 3} more` : "";
  return `${dropped.length === 1 ? "A ticked transaction was" : `${dropped.length} ticked transactions were`} taken out: ${names}${more}.`;
}

/** The payout a transaction belongs to now (the live one), from the item rows. */
export function liveItemsByPayment(items: PayoutItemRow[]): Map<string, string> {
  const m = new Map<string, string>();
  for (const i of items) if (i.live) m.set(i.payment_id, i.payout_id);
  return m;
}

export const PAYOUT_WORDS: Record<PayoutStatus, { label: string; tone: "ok" | "warn" | "bad" | "idle" }> = {
  sending: { label: "Sending…", tone: "idle" },
  paid: { label: "Paid", tone: "ok" },
  unsure: { label: "Check the wallet", tone: "warn" },
  failed: { label: "Failed, not sent", tone: "bad" },
  cancelled: { label: "Cancelled", tone: "idle" },
};

export const METHOD_WORDS: Record<PayoutMethod, string> = { cash_in: "Cash In", send_money: "Send Money", manual: "paid by hand" };

const WALLET: Record<string, string> = { bkash: "bKash", nagad: "Nagad", rocket: "Rocket", upay: "Upay" };
const taka = (n: number) => "Tk " + n.toLocaleString("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: 2 });

/** One sentence for a paid transaction's details: what was sent, where, how, from which phone, and what was kept. */
export function payoutLine(p: PayoutRow, phoneName: (id: string | null) => string): string {
  const to = p.to_number ? ` to ${groupDigits(p.to_number)}` : "";
  const from = p.method === "manual" ? (p.extra && p.for_trx ? ` for TrxID ${p.for_trx}` : "") : ` from ${phoneName(p.device_id)}'s ${WALLET[p.provider ?? ""] ?? p.provider ?? ""}${p.from_account === "personal" ? " (personal)" : ""}`;
  const how = p.method === "manual" ? " paid by hand" : ` by ${METHOD_WORDS[p.method]}`;
  const trx = p.trx_id ? ` · TrxID ${p.trx_id}` : "";
  const kept = ` · kept ${taka(num(p.keep_amount))} (${num(p.keep_pct)}%) of ${taka(num(p.total_amount))}`;
  const fee = feeLine(num(p.fee_reserved), p.fee_actual == null ? null : num(p.fee_actual));
  return `${taka(num(p.send_amount))}${to}${how}${from}${trx}${kept}${fee ? " · " + fee : ""}`;
}

/** A payout the phone called failed although the wallet's SMS shows it went, after which the same transactions were
 *  paid again (migration 106: the server once handed one order to the phone twice). `again` is the payout that now
 *  holds the transactions. */
export function paidTwiceLine(first: PayoutRow, again: PayoutRow | undefined, phoneName: (id: string | null) => string): string {
  const one = `${taka(num(first.send_amount))}${first.trx_id ? ` (TrxID ${first.trx_id})` : ""} from ${phoneName(first.device_id)}`;
  const two = again
    ? `${taka(num(again.send_amount))}${again.trx_id ? ` (TrxID ${again.trx_id})` : ""} from ${phoneName(again.device_id)}`
    : "a second payout";
  const to = first.to_number ? ` to ${groupDigits(first.to_number)}` : "";
  return `Paid twice${to}: ${one}, then ${two} for the same transactions. ${taka(num(first.send_amount))} too much went out.`;
}

/** The word for a payout's state. A payout the phone called failed is first checked against the wallet's own list
 *  (migration 108); while that runs it stays taken and reads "Checking the wallet". */
export function payoutWord(p: { status: PayoutStatus; check_since?: string | null; check_done_at?: string | null }): { label: string; tone: "ok" | "warn" | "bad" | "idle" } {
  if (p.status === "sending" && p.check_since && !p.check_done_at) return { label: "Checking the wallet…", tone: "warn" };
  return PAYOUT_WORDS[p.status];
}

/** A check is still running: a failed send whose transactions stay taken while the wallet is read (migration 108). */
export function isChecking(p: { status: PayoutStatus | string; check_since?: string | null; check_done_at?: string | null }): boolean {
  return p.status === "sending" && !!p.check_since && !p.check_done_at;
}

/** Whether the owner may say "sent" / "NOT sent" now: an unsure payout, or one PayTrace is still checking
 *  (migration 125: the answer ends the check; a wallet PayTrace cannot read turns unsure on its own within a minute). */
export function canDecide(p: { status: PayoutStatus | string; check_since?: string | null; check_done_at?: string | null }): boolean {
  return p.status === "unsure" || isChecking(p);
}

/** Shown with the buttons while the check is still running. */
export const CHECKING_HELP =
  "PayTrace is still checking the wallet's own list. If you already know whether the money went, decide now: your answer ends the check.";

/** What an unsure payout needs from the owner. */
export const UNSURE_HELP =
  "The phone stopped after typing the PIN, so PayTrace cannot tell whether the money went. Check the wallet (its statement on the phone card, or the SMS), then say which. The transactions stay taken until you do, so they can never be paid twice.";

export interface WalletAccount { provider: string; number: string; slot: number; found: boolean; kind?: "agent" | "personal"; app?: boolean; n?: number }

/** The personal accounts a phone reports, each with its number on the phone (1 or 2; owner 2026-11-17: "phone name, bKash 1,
 *  bKash 2"). A newer app says which is which (`n`); an older one lists account 1 first, so the order is used and the account
 *  is marked unconfirmed (an older app can only ever send from account 1). */
export function personalAccounts<T extends { provider: string; kind?: string; n?: number }>(wallets: T[] | null | undefined): Array<T & { n: number; confirmed: boolean }> {
  const seen: Record<string, number> = {};
  const out: Array<T & { n: number; confirmed: boolean }> = [];
  for (const w of wallets ?? []) {
    if (w.kind !== "personal") continue;
    seen[w.provider] = (seen[w.provider] ?? 0) + 1;
    const confirmed = w.n === 1 || w.n === 2;
    out.push({ ...w, n: confirmed ? (w.n as number) : seen[w.provider], confirmed });
  }
  return out;
}

/** How an account is named everywhere: "bKash 1" / "bKash 2" for personal accounts, "bKash agent" for the agent wallet. */
export function accountName(provider: string, account: "agent" | "personal", n?: number): string {
  const w = WALLET[provider] ?? provider;
  return account === "personal" ? `${w} ${n ?? 1}` : `${w} agent`;
}

export interface SenderOption {
  key: string;
  deviceId: string;
  provider: string;
  account: "agent" | "personal";
  /** Which personal account on the phone (1 or 2); unset for an agent wallet. */
  personalN?: number;
  label: string;
  /** Empty when this sender can send now; otherwise why not, in words. */
  why: string;
}

/** The wallets a payout can be sent from: every bKash, Nagad and Rocket account saved in the app of an approved phone. An
 *  agent sends by Cash In (needs the phone's send-money switch); a personal bKash account sends by Send Money (also needs the
 *  phone's personal-accounts switch). Personal Nagad and Rocket wait for a recording of their Send Money menu. */
/** Wallets that can send money at all. Rocket was added 2026-11-09 (its phone-side Cash In existed since 2026-11-02). */
export const SENDS = ["bkash", "nagad", "rocket"];

/** Rocket's PIN screen never repeats the number and amount back (the owner accepted this 2026-11-02), so say so before sending. */
export const ROCKET_NOTE =
  "Rocket asks for the PIN on a bare screen that does not repeat the number and amount, so the wallet cannot confirm them back. PayTrace types both into Rocket's own boxes first and stops if a box is refused.";

export function senderOptions(
  phones: Array<{ id: string; name: string; status: string; allow_cashin?: boolean; allow_personal?: boolean; info: { wallets?: WalletAccount[] } | null }>,
): SenderOption[] {
  const out: SenderOption[] = [];
  for (const d of phones) {
    if (d.status !== "approved") continue;
    const listed = new Set<string>();
    const numbered = personalAccounts(d.info?.wallets);
    for (const w of d.info?.wallets ?? []) {
      if (!SENDS.includes(w.provider)) continue;
      const account = w.kind === "personal" ? "personal" : "agent";
      // Each personal account is its own sender, "bKash 1" / "bKash 2" (owner 2026-11-17).
      const p = account === "personal" ? numbered.find((x) => x === w || (x.number === w.number && x.provider === w.provider)) : undefined;
      const one = `${w.provider}:${account}:${p?.n ?? 0}`;
      if (listed.has(one)) continue;
      listed.add(one);
      const why = !d.allow_cashin
        ? "Sending money is switched off for this phone (Phones page, \"What the dashboard may do\")."
        : account === "personal" && w.provider !== "bkash"
          ? `Sending from a personal ${WALLET[w.provider]} account is not built yet: it needs your recording of its Send Money menu.`
          : account === "personal" && !d.allow_personal
            ? "Personal accounts are switched off for this phone (Phones page)."
            : p && p.n === 2 && !p.confirmed
              ? "Update this phone's PayTrace app first: its current version can only send from bKash 1."
              : "";
      out.push({
        key: `${d.id}:${w.provider}:${account}${p ? `:${p.n}` : ""}`,
        deviceId: d.id,
        provider: w.provider,
        account,
        ...(p ? { personalN: p.n } : {}),
        label: `${d.name || "Unnamed phone"} · ${accountName(w.provider, account, p?.n)}${account === "personal" ? " (personal)" : ""} · ${w.number}`,
        why,
      });
    }
  }
  return out.sort((a, b) => (a.why ? 1 : 0) - (b.why ? 1 : 0) || a.label.localeCompare(b.label));
}

/** How a sender moves the money: an agent wallet by Cash In, a personal account by Send Money. */
export const sendMethod = (account: "agent" | "personal"): PayoutMethod => (account === "personal" ? "send_money" : "cash_in");

/** Why a send of this size cannot go, or "" (the wallet's and PayTrace's limits per send). */
export function sendProblem(send: number, method: PayoutMethod): string {
  if (method === "manual") return "";
  if (send < 100) return `Tk ${send} is under the Tk 100 one send can carry. Tick more transactions together.`;
  if (send > 50000) return `Tk ${send.toLocaleString("en-IN")} is over the Tk 50,000 one send can carry. Tick fewer.`;
  return "";
}

/** The numbers paid before, newest first and each once, for one-tap reuse (nothing has to be saved beforehand). */
export function recentNumbers(payouts: PayoutRow[], limit = 6): string[] {
  const seen: string[] = [];
  for (const p of [...payouts].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))) {
    if (p.to_number && !seen.includes(p.to_number) && p.status !== "failed" && p.status !== "cancelled") seen.push(p.to_number);
    if (seen.length >= limit) break;
  }
  return seen;
}

/** Said before the owner settles a payment the phone could not vouch for. Both answers are final, so both ask first. */
export const SENT_WARNING = "Only say this after you saw it in the wallet. It will show as Paid and is never sent again.";
export const NOT_SENT_WARNING = "Only say this after checking the wallet. The money becomes payable again, so a wrong answer pays it twice.";

/** Which transactions the Payout page lists at all (a PostgREST "or" filter): everything that is not ignored, plus an
 *  ignored CASH OUT filed as another wallet's ("not_ours"), which the owner may allow for payout by hand (migration 130).
 *  Every other ignored row (our own transfers, cash-ins, B2B) can never be paid, so it is not shown. */
export const PAYOUT_SHOWN_OR = "status.neq.ignored,and(txn_type.eq.cash_out,review_reason.eq.not_ours)";
