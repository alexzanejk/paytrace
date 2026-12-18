// PayTrace agent-list sync: once a minute (pg_cron) it copies the owner's agent transaction list (the "Agent Control"
// Transaction API, read-only) into `agent_entries`, then lets the database use it (`agent_act`, migration 132):
// held payments released, deposits whose SMS never came paid, Telegram posts matched. Takes no input and returns no data;
// everything it writes is idempotent, so a repeated call is harmless.
// Secret (the owner sets it in Supabase, never in code or chat): AGENT_TRANSACTION_API_KEY. Optional AGENT_API_URL.
// Without the key it does nothing but say so on the dashboard.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { afterPage, DEFAULT_BASE, firstState, httpWords, nextUrl, readEntry, readPage, readState, reversedText, type SyncState } from "./logic.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const db = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });
const KEY = (Deno.env.get("AGENT_TRANSACTION_API_KEY") ?? "").trim();
const BASE = (Deno.env.get("AGENT_API_URL") ?? DEFAULT_BASE).replace(/\/+$/, "");
const TG_TOKEN = (Deno.env.get("TELEGRAM_BOT_TOKEN") ?? "").trim();
const TG_CHAT = (Deno.env.get("TELEGRAM_CHAT_ID") ?? "").trim();
const BUDGET_MS = 40_000;
const MAX_PAGES = 40;

const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json", "cache-control": "no-store" } });

async function save(state: SyncState | null, error: string | null, freshness: unknown = null) {
  await db.rpc("agent_state_save", { p_state: state, p_error: error, p_freshness: freshness });
}

async function tell(text: string) {
  if (!TG_TOKEN || !TG_CHAT) return;
  try {
    const r = await fetch(`https://api.telegram.org/bot${TG_TOKEN}/sendMessage`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: TG_CHAT, text: text.slice(0, 3500), disable_web_page_preview: true }),
      signal: AbortSignal.timeout(5000),
    });
    await r.body?.cancel();
  } catch {
    console.error("telegram request failed"); // never log the error itself: it can contain the token
  }
}

/** Reads pages until the copy is up to date, the time budget is spent or something fails. Each page is saved before the
 *  position moves past it. */
async function sync(): Promise<{ pages: number; entries: number; error: string | null }> {
  const { data: raw } = await db.rpc("agent_state_get");
  let state = readState(raw);
  let pages = 0, entries = 0, freshness: unknown = null;
  const started = Date.now();
  while (pages < MAX_PAGES && Date.now() - started < BUDGET_MS) {
    let res: Response;
    try {
      res = await fetch(nextUrl(BASE, state), {
        headers: { authorization: `Bearer ${KEY}`, accept: "application/json" }, signal: AbortSignal.timeout(15_000),
      });
    } catch {
      return { pages, entries, error: "the agent site could not be reached" };
    }
    let body: unknown = null;
    try { body = await res.json(); } catch { body = null; }
    if (!res.ok) {
      const code = (body as { error?: { code?: unknown } } | null)?.error?.code;
      if (res.status === 409) await save(firstState(), null); // a new journal: read everything again
      return { pages, entries, error: httpWords(res.status, typeof code === "string" ? code.slice(0, 40) : null) };
    }
    const page = readPage(body);
    if (!page) return { pages, entries, error: "the agent site sent an answer PayTrace cannot read" };
    // A journal that changed under a running chain: start over.
    if (state.journal && page.journal && page.journal !== state.journal) {
      await save(firstState(), null);
      return { pages, entries, error: "the list was rebuilt on the agent site: reading it again from the start" };
    }
    const rows = page.data.map(readEntry).filter((e) => e !== null);
    if (rows.length) {
      const { error } = await db.rpc("agent_entries_put", { p_rows: rows, p_journal: page.journal ?? state.journal });
      if (error) return { pages, entries, error: "could not save the entries" };
    }
    entries += rows.length;
    pages++;
    freshness = page.freshness;
    const before = state;
    state = afterPage(state, page);
    await save(state, null, freshness);
    // Caught up: the change feed had nothing more.
    if (before.phase === "changes" && !page.hasMore) break;
  }
  return { pages, entries, error: null };
}

Deno.serve(async () => {
  if (!KEY) {
    await save(null, "no key yet: make a read-only key on the agent site and save it in Supabase as AGENT_TRANSACTION_API_KEY");
    return json({ ok: false, reason: "no_key" });
  }
  const s = await sync();
  if (s.error) await save(null, s.error);
  // Use what is there even when this read stopped early: what was saved is complete per entry.
  const { data: did, error } = await db.rpc("agent_act");
  if (error) console.error("agent_act failed", error.code);
  const d = (did ?? {}) as {
    released?: unknown[]; credited?: unknown[]; posts?: unknown[]; rescued?: unknown[]; reversed?: Record<string, unknown>[];
  };
  for (const r of d.reversed ?? []) await tell(reversedText(r));
  if ((d.credited?.length ?? 0) > 0 || (d.released?.length ?? 0) > 0 || (d.rescued?.length ?? 0) > 0) {
    await fetch(`${SUPABASE_URL}/functions/v1/gateway/deliver`, {
      method: "POST", headers: { authorization: `Bearer ${SERVICE_KEY}` }, body: "{}", signal: AbortSignal.timeout(10_000),
    }).then((x) => x.body?.cancel()).catch(() => {});
  }
  return json({
    ok: !s.error, pages: s.pages, entries: s.entries,
    released: d.released?.length ?? 0, credited: d.credited?.length ?? 0, posts: d.posts?.length ?? 0, rescued: d.rescued?.length ?? 0, reversed: d.reversed?.length ?? 0,
  });
});
