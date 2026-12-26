// SMS parsers for bKash / Nagad / Rocket (exact formats) and Upay (generic, held for review).
// Pure functions, no I/O, so they can be unit tested anywhere.

export type Provider = "bkash" | "nagad" | "rocket" | "upay";
export type TxnType = "payment_received" | "send_money_received" | "cash_out" | "transfer_out" | "transfer_in" | "unknown";

/** What kind of money moved, for messages that are NOT a customer paying us (transfer_out / transfer_in):
 *  b2b = e-money between the agent and its distributor; cash_in = an agent put e-money into a wallet (out: this agent did
 *  it for a customer; in: an agent did it for this wallet); payment = a merchant/bill payment from the wallet; bill = a
 *  utility bill; loan = a bKash digital loan repayment. All of them move the balance, so they are stored to keep the
 *  balance chain whole, and none of them can ever credit an order. */
export type FlowKind = "b2b" | "cash_in" | "cash_out" | "payment" | "bill" | "loan" | "send_money";

export interface Parsed {
  provider: Provider;
  txnType: TxnType;
  trxId: string;
  amount: number;
  fee: number;
  commission: number;
  balance: number | null;
  counterparty: string | null;
  occurredAt: string | null; // ISO string, Bangladesh time (+06:00)
  confidence: "exact" | "generic"; // generic = format not verified against real samples
  /** For transfer_out / transfer_in only (see FlowKind). Real samples: Rocket B2B out and in, bKash agent cash-in (out),
   *  bKash cash-in received (in), bKash B2B Transfer (out), bKash merchant payment / bill / loan (out), Nagad B2B
   *  Received (in), Nagad agent Cash In (out). */
  flowKind?: FlowKind;
}

export type ParseResult =
  | { kind: "parsed"; data: Parsed }
  | { kind: "ignored"; reason: string }
  | { kind: "failed"; reason: string };

// Alphanumeric SMS sender IDs each provider uses.
export const SENDER_IDS: Record<Provider, string[]> = {
  bkash: ["bkash"],
  nagad: ["nagad"],
  rocket: ["16216"],
  upay: ["upay"],
};

export function senderMatchesProvider(sender: string | undefined | null, provider: Provider): boolean {
  if (!sender) return false;
  return SENDER_IDS[provider].includes(sender.trim().toLowerCase());
}

const NUM = "([\\d,]+(?:\\.\\d+)?)";

function num(s: string | undefined | null): number | null {
  if (s == null) return null;
  const n = parseFloat(s.replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
}

function pick(text: string, re: RegExp): string | null {
  const m = text.match(re);
  return m ? m[1] : null;
}

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

const iso = (y: number, mo: number, d: number, h: number, mi: number, s: number): string | null => {
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 59) return null;
  const p = (n: number) => String(n).padStart(2, "0");
  return `${y}-${p(mo)}-${p(d)}T${p(h)}:${p(mi)}:${p(s)}+06:00`;
};

// SMS times are Bangladesh local time. Two layouts are in use:
//   bKash / Nagad  "17/09/2026 18:04"
//   Rocket         "28-AUG-26 11:04:50 pm"
function parseDate(text: string): string | null {
  const named = text.match(/(\d{1,2})-([A-Za-z]{3})-(\d{2,4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?/i);
  if (named) {
    const [, dd, mon, yy, HH, MI, SS, ampm] = named;
    const mo = MONTHS[mon.toLowerCase()];
    if (mo) {
      const year = yy.length === 2 ? 2000 + +yy : +yy;
      let h = +HH;
      const half = ampm?.toLowerCase();
      if (half === "pm" && h < 12) h += 12;
      if (half === "am" && h === 12) h = 0;
      return iso(year, mo, +dd, h, +MI, SS ? +SS : 0);
    }
  }
  const m = text.match(/(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})[,\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return null;
  const [, dd, mm, yyyy, HH, MI, SS] = m;
  return iso(+yyyy, +mm, +dd, +HH, +MI, SS ? +SS : 0);
}

const FAILURE_WORDS = /\b(failed|unsuccessful|reversed|reversal|refund(?:ed)?|cancell?ed|declined|insufficient|invalid|otp|verification code|pin)\b/i;

export function normalize(raw: string): string {
  return raw.replace(/\r/g, "").replace(/[ \t]+/g, " ").trim();
}

export function detectProvider(text: string, hint?: string | null): Provider | null {
  const h = (hint ?? "").toLowerCase();
  if (h === "bkash" || h === "nagad" || h === "rocket" || h === "upay") return h;
  if (/A\/C\s*Balance/i.test(text) && /TxnId\s*:/i.test(text)) return "rocket";
  if (/TxnID\s*:/i.test(text) && /Amount\s*:/i.test(text)) return "nagad";
  if (/TrxID\s+[A-Z0-9]{6,}/i.test(text)) return "bkash";
  return null;
}

/** The payer as bKash names them: a number ("01712345678"), a masked one ("0171XXXX678"), or an account NAME that may
 *  carry its number at the end; the number is kept when there is one, so the payer-digits checks still work. */
function payerOf(s: string): string {
  const t = s.trim();
  const nums = t.match(/01\d{9}/g);
  if (nums) return nums[nums.length - 1];
  if (/^[\dXx*]+$/.test(t)) return t;
  return t.slice(0, 40);
}

function parseBkash(text: string): ParseResult {
  let txnType: TxnType | null = null;
  let amount: number | null = null;
  let who: string | null = null;
  let flow: FlowKind | undefined;

  let m = text.match(new RegExp(`Cash\\s*Out\\s+Tk\\s*${NUM}\\s+from\\s+([\\dXx*]+)`, "i"));
  if (m) {
    txnType = "cash_out"; amount = num(m[1]); who = m[2];
  } else if ((m = text.match(new RegExp(`You have received payment\\s+Tk\\s*${NUM}\\s+from\\s+(.+?)\\.\\s*(?:Fee|Balance|TrxID)`, "i")))) {
    txnType = "payment_received"; amount = num(m[1]); who = payerOf(m[2]);
  } else if ((m = text.match(new RegExp(`You have received\\s+Tk\\s*${NUM}\\s+from\\s+(.+?)\\.\\s*(?:Fee|Balance|TrxID)`, "i")))) {
    // The payer is usually a number, but a merchant account is named ("You have received Tk 500.00 from SMART HAIR
    // CUTTING SALOON_0161XXXXXXX 0161XXXXXXX." real 2026-11-05, unreadable until then: a customer's Tk 500 went uncredited).
    txnType = "send_money_received"; amount = num(m[1]); who = payerOf(m[2]);
  } else if ((m = text.match(new RegExp(`Cash\\s*In\\s+Tk\\s*${NUM}\\s+to\\s+([\\dXx*]+)\\s+successful`, "i")))) {
    // The AGENT's own cash-in receipt (real sample 2026-11-04): money LEFT the agent wallet. Never a customer payment.
    txnType = "transfer_out"; flow = "cash_in"; amount = num(m[1]); who = m[2];
  } else if ((m = text.match(new RegExp(`Cash\\s*Out\\s+Tk\\s*${NUM}\\s+to\\s+([\\dXx*]+)\\s+successful`, "i")))) {
    // The wallet's OWN cash-out at an agent ("Cash Out Tk 7,000.00 to 01704241450 successful. Fee Tk 129.50 ..."; 10 real
    // messages in the log by 2026-11-04): money LEFT this wallet. Never a customer payment.
    txnType = "transfer_out"; flow = "cash_out"; amount = num(m[1]); who = m[2];
  } else if ((m = text.match(new RegExp(`Cash\\s*In\\s+Tk\\s*${NUM}\\s+from\\s+([\\dXx*]+)\\s+successful`, "i")))) {
    // Money put INTO this wallet by an agent (real sample 2026-11-04). Held for a person: it could be a customer who paid at
    // an agent counter, or the owner's own top-up; it is never credited by itself.
    txnType = "transfer_in"; flow = "cash_in"; amount = num(m[1]); who = m[2];
  } else if ((m = text.match(new RegExp(`Send\\s*Money\\s+Tk\\s*${NUM}\\s+to\\s+([\\dXx*]+)\\s+(?:is\\s+)?successful`, "i")))) {
    // A personal account's own Send Money (owner 2026-11-08, personal accounts): money LEFT the wallet. Layout from
    // general knowledge ("Send Money Tk 500.00 to 01712345678 successful. Ref 1. Fee Tk 5.00. Balance Tk ..."), not yet
    // seen in a real sample; a mismatch only leaves it unread, as before.
    txnType = "transfer_out"; flow = "send_money"; amount = num(m[1]); who = m[2];
  } else if ((m = text.match(new RegExp(`B2B\\s+Transfer\\s+Tk\\s*${NUM}\\s+to\\s+([\\dXx*]+)\\s+successful`, "i")))) {
    // e-money sent to the distributor (real sample 2026-11-04).
    txnType = "transfer_out"; flow = "b2b"; amount = num(m[1]); who = m[2];
  } else if ((m = text.match(new RegExp(`Payment(?:\\s+of)?\\s+Tk\\s*${NUM}\\s+to\\s+(.+?)\\s+(?:is\\s+)?successful`, "i")))) {
    // A merchant payment from the wallet ("Payment Tk 589.00 to 01... successful. Ref 12." / "Payment of Tk 829.00 to Doctime Limited-RM... is successful.").
    txnType = "transfer_out"; flow = "payment"; amount = num(m[1]); who = m[2].slice(0, 40);
  } else if (/Bill\s+successfully\s+paid/i.test(text) && (m = text.match(new RegExp(`Amount\\s*:\\s*Tk\\s*${NUM}`, "i")))) {
    txnType = "transfer_out"; flow = "bill"; amount = num(m[1]); who = pick(text, /Biller\s*:\s*([^\n]+)/i)?.slice(0, 40) ?? null;
  } else if ((m = text.match(new RegExp(`Loan\\s+Repayment\\s+of\\s+Tk\\s*${NUM}\\s+is\\s+successful`, "i")))) {
    txnType = "transfer_out"; flow = "loan"; amount = num(m[1]); who = null;
  }
  if (!txnType || amount == null) return { kind: "failed", reason: "bkash: unrecognized message layout" };

  // "TrxID DK46191BOA" in most messages, "TrxID: DK4..." in the bill receipt.
  const trx = pick(text, /TrxID\s*:?\s*([A-Z0-9]{6,})/i);
  if (!trx) return { kind: "failed", reason: "bkash: no TrxID" };

  return {
    kind: "parsed",
    data: {
      provider: "bkash",
      txnType,
      trxId: trx.toUpperCase(),
      amount,
      fee: num(pick(text, new RegExp(`Fee\\s*:?\\s*Tk\\s*${NUM}`, "i"))) ?? 0,
      // bKash SMS does not state agent commission; the balance chain recovers it on the server.
      commission: 0,
      balance: num(pick(text, new RegExp(`Balance\\s*:?\\s*Tk\\s*${NUM}`, "i"))),
      counterparty: who,
      occurredAt: parseDate(text),
      confidence: "exact",
      ...(flow ? { flowKind: flow } : {}),
    },
  };
}

function parseNagad(text: string): ParseResult {
  const header = text.split("\n").map((l) => l.trim()).find((l) => l.length > 0) ?? "";
  let txnType: TxnType | null = null;
  let flow: FlowKind | undefined;
  // The two agent-side layouts come FIRST: "B2B Received." also contains the word "received" and must never be read as
  // a customer's Send Money (real samples 2026-11-04: 17 of them in 14 days, each one a hole in the balance chain).
  if (/^B2B\s+Received/i.test(header)) { txnType = "transfer_in"; flow = "b2b"; }
  else if (/^Cash\s*In\s+Successful/i.test(header)) { txnType = "transfer_out"; flow = "cash_in"; }
  // A personal account RECEIVING a cash-in from an agent ("Cash In Received. / Amount: Tk 45000.00 / Uddokta: 01... /
  // TxnID: ..."; real sample 2026-12-26). Not a customer's Send Money: until then it fell to the generic "received"
  // test below and showed on the Payout page (36 of them since 1 Nov). Held like bKash's cash-in received.
  else if (/^Cash\s*In\s+Received/i.test(header)) { txnType = "transfer_in"; flow = "cash_in"; }
  // A personal account's own Send Money ("Money Sent." header; layout from general knowledge, not yet a real sample).
  else if (/^Money\s+Sent/i.test(header)) { txnType = "transfer_out"; flow = "send_money"; }
  else if (/cash\s*out/i.test(header)) txnType = "cash_out";
  else if (/payment\s+received/i.test(header)) txnType = "payment_received";
  else if (/money\s+received|received/i.test(header)) txnType = "send_money_received";
  if (!txnType) return { kind: "failed", reason: "nagad: unrecognized header" };

  const amount = num(pick(text, new RegExp(`^\\s*Amount\\s*:\\s*Tk\\.?\\s*${NUM}`, "im")));
  // "TxnID:" in customer receipts, "TrxID:" in the B2B Received message.
  const trx = pick(text, /^\s*T(?:xn|rx)\s?ID\s*:\s*([A-Z0-9]{6,})/im);
  if (amount == null || !trx) return { kind: "failed", reason: "nagad: missing amount or TxnID" };

  return {
    kind: "parsed",
    data: {
      provider: "nagad",
      txnType,
      trxId: trx.toUpperCase(),
      amount,
      fee: num(pick(text, new RegExp(`^\\s*Fee\\s*:\\s*Tk\\.?\\s*${NUM}`, "im"))) ?? 0,
      commission: num(pick(text, new RegExp(`^\\s*Comm(?:ission)?\\s*:\\s*Tk\\.?\\s*${NUM}`, "im"))) ?? 0,
      // "Balance:" in customer receipts, "Bal:" in the B2B Received message.
      balance: num(pick(text, new RegExp(`^\\s*Bal(?:ance)?\\s*:\\s*(?:Tk\\.?\\s*)?${NUM}`, "im"))),
      counterparty: pick(text, /^\s*(?:Customer|Sender|From|Receiver|To|Uddokta)\s*:\s*([\dXx*+\-]+)/im),
      occurredAt: parseDate(text),
      confidence: "exact",
      ...(flow ? { flowKind: flow } : {}),
    },
  };
}

// Rocket (sender 16216), confirmed against a real agent receipt:
//   "B2C: Cash-Out from A/C: ***460 Tk500.00 Comm:Tk2.10; A/C Balance: Tk36,068.90.
//    TxnId: 6889402212 Date:28-AUG-26 11:04:50 pm"
//
// B2B outgoing (owner's real sample): the AGENT sends e-money to the distributor (DSO). Not a customer payment:
//   "B2B: Cash-Out to A/C: ***238 Tk1,040.00, Your A/C Balance: Tk16.18.TxnId: 7096347555 Date:28-OCT-26 12:49:03 pm."
// The balance FALLS by the amount, so the server keeps it only to keep the balance chain right.
// B2B incoming (real sample 2026-11-01): the distributor sent e-money to the agent. Money IN, but never a customer payment:
//   "B2B: Cash-In from A/C: ***238 Tk500.00, Your A/C Balance: Tk546.59.TxnId: 7103... Date:01-NOV-26 11:14:45 pm."
function parseRocketB2B(text: string): ParseResult | null {
  let incoming = false;
  let m = text.match(new RegExp(`B2B\\s*:?\\s*Cash[\\s-]*Out\\s+to\\s+A/C\\s*:?\\s*([*\\dXx]+)\\s+Tk\\.?\\s*${NUM}`, "i"));
  if (!m) {
    m = text.match(new RegExp(`B2B\\s*:?\\s*Cash[\\s-]*In\\s+from\\s+A/C\\s*:?\\s*([*\\dXx]+)\\s+Tk\\.?\\s*${NUM}`, "i"));
    incoming = true;
  }
  if (!m) return null;
  const amount = num(m[2]);
  if (amount == null) return null;
  const trx = pick(text, /TxnId\s*:?\s*([A-Z0-9]{6,})/i);
  if (!trx) return { kind: "failed", reason: "rocket: no TxnId" };
  return {
    kind: "parsed",
    data: {
      provider: "rocket",
      txnType: incoming ? "transfer_in" : "transfer_out",
      trxId: trx.toUpperCase(),
      amount,
      fee: num(pick(text, new RegExp(`Fee\\s*:?\\s*Tk\\.?\\s*${NUM}`, "i"))) ?? 0,
      commission: 0,
      balance: num(pick(text, new RegExp(`A/C\\s*Balance\\s*:?\\s*Tk\\.?\\s*${NUM}`, "i"))),
      counterparty: m[1],
      occurredAt: parseDate(text),
      confidence: "exact",
      flowKind: "b2b",
    },
  };
}

// Agent cash-in (owner's real message, 2026-11-08): the AGENT put e-money into a customer's account. Money OUT, with commission:
//   "B2C: Cash-In to A/C: ***024 Tk28,300.00 Comm:Tk134.37;, Your A/C Balance: Tk181.51 TxnId: 7139105204 Date:08-NOV-26 ..."
// 28,347.14 - 28,300 + 134.37 = 181.51. Before this, the generic reader took it for money RECEIVED and held it for review.
function parseRocketCashIn(text: string): ParseResult | null {
  const m = text.match(new RegExp(`B2C\\s*:?\\s*Cash[\\s-]*In\\s+to\\s+A/C\\s*:?\\s*([*\\dXx]+)\\s+Tk\\.?\\s*${NUM}`, "i"));
  if (!m) return null;
  const amount = num(m[2]);
  if (amount == null) return null;
  const trx = pick(text, /TxnId\s*:?\s*([A-Z0-9]{6,})/i);
  if (!trx) return { kind: "failed", reason: "rocket: no TxnId" };
  return {
    kind: "parsed",
    data: {
      provider: "rocket",
      txnType: "transfer_out",
      trxId: trx.toUpperCase(),
      amount,
      fee: num(pick(text, new RegExp(`Fee\\s*:?\\s*Tk\\.?\\s*${NUM}`, "i"))) ?? 0,
      commission: num(pick(text, new RegExp(`Comm(?:ission)?\\s*:?\\s*Tk\\.?\\s*${NUM}`, "i"))) ?? 0,
      balance: num(pick(text, new RegExp(`A/C\\s*Balance\\s*:?\\s*Tk\\.?\\s*${NUM}`, "i"))),
      counterparty: m[1],
      occurredAt: parseDate(text),
      confidence: "exact",
      flowKind: "cash_in",
    },
  };
}

function parseRocket(text: string): ParseResult | null {
  const b2b = parseRocketB2B(text);
  if (b2b) return b2b;
  const cashIn = parseRocketCashIn(text);
  if (cashIn) return cashIn;
  const m = text.match(
    new RegExp(`Cash[\\s-]*Out\\s+from\\s+A/C\\s*:?\\s*([*\\dXx]+)\\s+Tk\\.?\\s*${NUM}`, "i"),
  );
  if (!m) return null;
  const [, account, rawAmount] = m;
  const amount = num(rawAmount);
  if (amount == null) return null;
  const trx = pick(text, /TxnId\s*:?\s*([A-Z0-9]{6,})/i);
  if (!trx) return { kind: "failed", reason: "rocket: no TxnId" };
  return {
    kind: "parsed",
    data: {
      provider: "rocket",
      txnType: "cash_out",
      trxId: trx.toUpperCase(),
      amount,
      fee: num(pick(text, new RegExp(`Fee\\s*:?\\s*Tk\\.?\\s*${NUM}`, "i"))) ?? 0,
      commission: num(pick(text, new RegExp(`Comm(?:ission)?\\s*:?\\s*Tk\\.?\\s*${NUM}`, "i"))) ?? 0,
      balance: num(pick(text, new RegExp(`A/C\\s*Balance\\s*:?\\s*Tk\\.?\\s*${NUM}`, "i"))),
      counterparty: account,
      occurredAt: parseDate(text),
      confidence: "exact",
    },
  };
}

// Rocket (other layouts) / Upay: no verified samples yet. Best-effort extraction; the server holds these for review.
function parseGeneric(provider: Provider, text: string): ParseResult {
  const trx = pick(text, /(?:Trx\s?ID|Txn\s?ID|TID|Transaction\s?ID)\s*[:\-]?\s*([A-Z0-9]{6,})/i);
  const amount = num(pick(text, new RegExp(`Tk\\.?\\s*${NUM}`, "i")));
  if (!trx || amount == null) return { kind: "failed", reason: `${provider}: could not find TrxID and amount` };
  if (/\bB2B\b/i.test(text)) return { kind: "failed", reason: `${provider}: unrecognized B2B layout (not a customer payment)` };
  const isCashOut = /cash[\s-]*out/i.test(text);
  const received = /received|credited|cash\s*in/i.test(text);
  return {
    kind: "parsed",
    data: {
      provider,
      txnType: isCashOut ? "cash_out" : received ? "send_money_received" : "unknown",
      trxId: trx.toUpperCase(),
      amount,
      fee: num(pick(text, new RegExp(`Fee\\s*[:\\-]?\\s*Tk\\.?\\s*${NUM}`, "i"))) ?? 0,
      commission: num(pick(text, new RegExp(`Comm(?:ission)?\\s*[:\\-]?\\s*Tk\\.?\\s*${NUM}`, "i"))) ?? 0,
      balance: num(pick(text, new RegExp(`Balance\\s*[:\\-]?\\s*Tk\\.?\\s*${NUM}`, "i"))),
      counterparty: pick(text, /(?:from|sender|customer)\s*[:\-]?\s*([\dXx*+]{7,})/i),
      occurredAt: parseDate(text),
      confidence: "generic",
    },
  };
}

export function parseSms(raw: string, providerHint?: string | null): ParseResult {
  const text = normalize(raw);
  if (!text) return { kind: "ignored", reason: "empty" };
  if (FAILURE_WORDS.test(text) && !/\bsuccessful\b/i.test(text)) {
    return { kind: "ignored", reason: "failure/reversal/OTP message" };
  }
  const provider = detectProvider(text, providerHint);
  if (!provider) return { kind: "failed", reason: "unknown provider" };
  if (provider === "bkash") return parseBkash(text);
  if (provider === "nagad") return parseNagad(text);
  if (provider === "rocket") {
    const exact = parseRocket(text);
    if (exact) return exact;
  }
  return parseGeneric(provider, text);
}
