// Pure helpers for the agent transaction list (the owner's "Agent Control" Transaction API). No network, no database:
// tested in tests/agentApi.test.ts.

export const DEFAULT_BASE = "https://agent.xn--bnq875cj52amsb.click";
export const PAGE = 500; // the API's largest page

/** Where the copy stands. `snapshot`: reading the full list page by page (cursor = the next page, null = the first);
 *  `changes`: following the change feed from `after`. Sequences are only comparable inside one journal. */
export type SyncState = { phase: "snapshot" | "changes"; journal: string | null; after: number | null; cursor: string | null };

export function firstState(): SyncState {
  return { phase: "snapshot", journal: null, after: null, cursor: null };
}

export function readState(v: unknown): SyncState {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const phase = o.phase === "changes" ? "changes" : "snapshot";
  const journal = typeof o.journal === "string" && o.journal ? o.journal : null;
  const after = typeof o.after === "number" && Number.isSafeInteger(o.after) && o.after >= 0 ? o.after : null;
  const cursor = typeof o.cursor === "string" && o.cursor ? o.cursor : null;
  // Following changes needs both a journal and a position; anything less starts over with a full read.
  if (phase === "changes" && (journal === null || after === null)) return firstState();
  return { phase, journal, after, cursor };
}

/** The next address to ask. A cursor carries the filters with it, but the API wants the same limit (and, for changes,
 *  nothing else changed) on every page of one chain. */
export function nextUrl(base: string, s: SyncState): string {
  const q = new URLSearchParams({ limit: String(PAGE) });
  if (s.phase === "snapshot") {
    if (s.cursor) q.set("cursor", s.cursor);
    return `${base}/api/v1/transactions?${q}`;
  }
  if (s.cursor) q.set("cursor", s.cursor);
  else {
    q.set("after", String(s.after ?? 0));
    if (s.journal) q.set("journal_id", s.journal);
  }
  return `${base}/api/v1/transactions/changes?${q}`;
}

export type Page = { journal: string | null; hasMore: boolean; nextCursor: string | null; nextAfter: number | null; data: unknown[]; freshness: unknown };

export function readPage(body: unknown): Page | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  if (!Array.isArray(b.data)) return null;
  const p = (b.pagination ?? {}) as Record<string, unknown>;
  const m = (b.meta ?? {}) as Record<string, unknown>;
  const nextAfter = typeof p.next_after === "number" && Number.isSafeInteger(p.next_after) ? p.next_after : null;
  return {
    journal: typeof m.journal_id === "string" && m.journal_id ? m.journal_id : null,
    hasMore: p.has_more === true,
    nextCursor: typeof p.next_cursor === "string" && p.next_cursor ? p.next_cursor : null,
    nextAfter,
    data: b.data,
    freshness: Array.isArray(m.freshness) ? m.freshness.slice(0, 50) : [],
  };
}

/** Where the copy stands after a page has been SAVED. Never moves past a page that was not saved. */
export function afterPage(s: SyncState, page: Page): SyncState {
  const journal = page.journal ?? s.journal;
  if (page.hasMore && page.nextCursor) return { ...s, journal, cursor: page.nextCursor };
  // The chain is finished: next time ask for what came after it, without a cursor.
  return { phase: "changes", journal, after: page.nextAfter ?? s.after ?? 0, cursor: null };
}

export type Entry = {
  entry_id: string; sequence: number; deleted: boolean; provider: string | null; agent_number: string | null;
  transaction_id: string | null; kind: string | null; source_category: string | null; direction: string | null;
  amount: number | null; fee: number | null; commission: number | null; counterparty: string | null; status: string | null;
  occurred_at: string | null; observed_at: string | null; recorded_at: string | null;
};

const text = (v: unknown, max: number): string | null =>
  typeof v === "string" && v.trim() ? v.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max) : null;
const time = (v: unknown): string | null => (typeof v === "string" && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null);
/** Money comes in poisha (whole numbers); taka with two decimals goes to the database. */
const money = (v: unknown): number | null => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v / 100 : null);

/** One list item or change event, checked. Anything malformed is dropped (null), never guessed. */
export function readEntry(v: unknown): Entry | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const id = typeof o.entry_id === "string" && /^txe_[0-9a-f]{16,128}$/.test(o.entry_id) ? o.entry_id : null;
  const seq = typeof o.sequence === "number" && Number.isSafeInteger(o.sequence) && o.sequence >= 0 ? o.sequence : null;
  if (!id || seq === null) return null;
  const deleted = o.operation === "delete";
  const provider = o.provider === "bkash" || o.provider === "nagad" ? o.provider : null;
  const trx = text(o.transaction_id, 40);
  return {
    entry_id: id, sequence: seq, deleted, provider,
    agent_number: text(o.agent_number, 20),
    transaction_id: trx && /^[A-Za-z0-9._-]+$/.test(trx) ? trx.toUpperCase() : null,
    kind: text(o.kind, 20)?.toLowerCase() ?? null,
    source_category: text(o.source_category, 60),
    direction: text(o.direction, 10)?.toLowerCase() ?? null,
    amount: money(o.amount_minor), fee: money(o.fee_minor), commission: money(o.commission_minor),
    counterparty: text(o.counterparty, 30), status: text(o.status, 40),
    occurred_at: time(o.occurred_at), observed_at: time(o.source_observed_at), recorded_at: time(o.recorded_at),
  };
}

/** The list's own word that the money did NOT stay (owner 2026-12-18: everything found is real, except an entry the
 *  list itself marks as reversed, failed or cancelled). */
export function saysNotPaid(status: string | null): boolean {
  return status !== null && /revers|refund|fail|cancel|declin|reject|void/i.test(status);
}

/** Why the API refused, in words for the dashboard. */
export function httpWords(status: number, code: string | null): string {
  if (status === 401) return "the key was refused (revoked, expired or wrong): make a new one and save it in Supabase";
  if (status === 403) return "the key may not read this list";
  if (status === 409) return "the list was rebuilt on the agent site: reading it again from the start";
  if (status === 429) return "asked too often: waiting";
  if (status >= 500) return "the agent site is not answering right now";
  return `the agent site answered ${status}${code ? ` (${code})` : ""}`;
}

/** The owner's Telegram line when an entry that already backed a payment turns reversed, failed, cancelled or removed.
 *  Plain text; every value from outside is cleaned. */
export function reversedText(r: { trx_id?: unknown; amount?: unknown; status?: unknown; deleted?: unknown; provider?: unknown }): string {
  const c = (v: unknown, n = 40) => String(v ?? "?").replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, n);
  const how = r.deleted === true ? "removed from the agent list" : `marked "${c(r.status)}" in the agent list`;
  return `⚠️ ${c(r.provider === "nagad" ? "Nagad" : "bKash")} TrxID ${c(r.trx_id)} (Tk ${c(r.amount, 20)}) was used as a real payment but is now ${how}. ` +
    "Nothing was undone: check it yourself on the dashboard (Transactions, search the TrxID).";
}
