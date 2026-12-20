import { useEffect, useState } from "react";
import { must, sb, TELEGRAM_URL } from "@/lib/supabase";
import { useQuery } from "@/hooks/useQuery";
import { Screen } from "@/components/Screen";
import { PageHeader } from "@/components/PageHeader";
import { Confirm } from "@/components/Confirm";
import { PersonPayout } from "@/components/PersonPayout";
import { PayoutQueue } from "@/components/PayoutQueue";
import { PersonHistory } from "@/components/PersonHistory";
import { Switch } from "@/components/ui/switch";
import { useDevices } from "@/hooks/useDevices";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { dhakaTime } from "@/lib/dayMoney";
import {
  CONFLICT_WARN_WORDS, DM_WORDS, NOT_FOUND_DEFAULT_TEXT, NOT_FOUND_WORDS, OWNER_WORDS, REPLY_MODES, notFoundMark, notFoundWaitProblem, STATUS_ORDER, STATUS_WORDS, claimDetail, cleanTrx, connectState, dmById, dmState, inviteText, needsOwner, needsYou, ownerCommand, ownerState, paymentLine, periodRange, personLabel, partLabel, reactionMark, statusCounts, taka,
  type Claim, type ClaimStatus, type ReplyMode, type TelegramChat, type TelegramSettings, type TelegramUserDm, type UserSummary,
} from "@/lib/telegram";

type Period = "today" | "7d" | "30d";
interface BotStatus { configured?: boolean; bot?: string | null; webhook_ok?: boolean; pending?: number; last_error?: string | null }

const toneOf = (s: ClaimStatus): "ok" | "warn" | "bad" | "idle" => (STATUS_WORDS[s].tone === "muted" ? "idle" : STATUS_WORDS[s].tone);

/** Calls the telegram function as the signed-in admin. */
async function botCall(action: "setup" | "status"): Promise<BotStatus & { success?: boolean; message?: string }> {
  const { data } = await sb.auth.getSession();
  const token = data.session?.access_token;
  if (!token) return { success: false, message: "Sign in again." };
  const res = await fetch(TELEGRAM_URL, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ action }) });
  return (await res.json().catch(() => ({ success: false, message: `HTTP ${res.status}` }))) as BotStatus & { success?: boolean; message?: string };
}

/** The photo of a claim, fetched with the admin's token (the bot token never reaches the browser). */
async function photoUrl(claimId: string): Promise<string> {
  const { data } = await sb.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error("Sign in again.");
  const res = await fetch(`${TELEGRAM_URL}?photo=${encodeURIComponent(claimId)}`, { headers: { authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`The photo could not be fetched (HTTP ${res.status}).`);
  return URL.createObjectURL(await res.blob());
}

/** Telegram claims: what people posted in the payment group, which stored transaction each one names, and who is owed
 *  what. Step 2 of the Telegram plan: nothing here pays anyone. */
export function TelegramClaims() {
  const [period, setPeriod] = useState<Period>("today");
  const [filter, setFilter] = useState<ClaimStatus | "all" | "needs">("needs");
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [bot, setBot] = useState<BotStatus | null>(null);
  const devices = useDevices();

  const { data, error, loading, refresh } = useQuery(
    async () => {
      const { from, to } = periodRange(period);
      const [settings, chats, claims, users, pay, dms] = await Promise.all([
        sb.from("telegram_settings").select("group_chat_id,group_title,reply_mode,webhook_set_at,bot_username,payout_reply,owner_chat_id,owner_user_id,owner_set_at,owner_copy,payout_group_fallback,conflict_warn,not_found_reply,not_found_wait_min,not_found_text").eq("id", true).maybeSingle(),
        sb.from("telegram_chats").select("chat_id,title,kind,last_seen_at,messages").order("last_seen_at", { ascending: false }).limit(20),
        sb.rpc("tg_claims", { p_from: from.toISOString(), p_to: to.toISOString(), p_status: null }),
        sb.rpc("tg_user_summary", { p_from: from.toISOString() }),
        sb.from("payout_settings").select("keep_pct,send_money_fee").limit(1),
        sb.from("telegram_users").select("tg_user_id,dm_since,dm_blocked_at,dm_blocked_why,username").not("dm_since", "is", null),
      ]);
      const ps = (must(pay) as { keep_pct: number | string; send_money_fee?: number | string }[])[0];
      return {
        settings: (must(settings) as TelegramSettings | null),
        chats: must(chats) as TelegramChat[],
        claims: (must(claims) as Claim[] | null) ?? [],
        users: (must(users) as UserSummary[] | null) ?? [],
        dms: dmById(must(dms) as TelegramUserDm[] | null),
        keepPct: Number(ps?.keep_pct ?? 20),
        sendFee: Number(ps?.send_money_fee ?? 10),
      };
    },
    [period],
    { refreshMs: 20000 },
  );

  useEffect(() => {
    let alive = true;
    botCall("status").then((s) => { if (alive) setBot(s); }).catch(() => {});
    return () => { alive = false; };
  }, []);

  const claims = data?.claims ?? [];
  const counts = statusCounts(claims);
  const shown = filter === "all" ? claims : filter === "needs" ? claims.filter(needsYou) : claims.filter((c) => c.status === filter);
  const connect = connectState(data?.settings ?? null, bot);

  async function act(key: string, run: () => PromiseLike<{ error: { message: string } | null } | void>, done: string) {
    setBusy(key);
    setNote("");
    try {
      const r = await run();
      if (r && r.error) setNote(r.error.message);
      else setNote(done);
    } catch (e) {
      setNote(e instanceof Error ? e.message : "Something went wrong.");
    }
    setBusy(null);
    refresh();
  }

  async function connectBot() {
    setBusy("connect");
    setNote("");
    const r = await botCall("setup");
    // The "add it to the group" steps only while no group is chosen yet; once one is, a reconnect just says so.
    setNote(r.success
      ? (data?.settings?.group_chat_id ? `Connected as @${r.bot}.` : `Connected as @${r.bot}. Now add the bot to the group (as an admin), post one message there, and pick the group below.`)
      : (r.message ?? "Could not connect."));
    setBot(await botCall("status").catch(() => null));
    setBusy(null);
    refresh();
  }

  return (
    <Screen loading={loading} error={error} hasData={!!data}>
      <PageHeader
        title="Telegram"
        description="Payment screenshots posted in your group, matched to the transactions PayTrace holds."
        help={
          <>
            <p>The bot receives every message of the chosen group. A photo is read by the OCR worker on your VPS; the TrxID it finds, or one typed as text, is looked for among the transactions PayTrace holds that are not paid out yet. Found: the post gets a thumbs-up from the bot and is tied to the person, named by their Telegram @username (never by anything typed in the post). Not found, already paid out, or unclear: nothing happens to the post.</p>
            <p className="mt-2">A screenshot never proves a payment by itself; a held transaction stays held. One TrxID is one claim: the same person again is a duplicate, another person first is a conflict for you to decide. Nothing on this page pays anyone: the Payout page does that, and "who is owed what" below is what it will start from.</p>
            <p className="mt-2">The @username travels to the Payout page as the name on each matched transaction; a name you type on the Payout page itself always wins over the bot's.</p>
          </>
        }
      />
      {note ? <p className="mb-4 rounded-lg border border-status-warn bg-status-warn-bg p-3 text-sm text-status-warn" role="status">{note}</p> : null}

      <Card className="mb-4 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="font-semibold">The bot</h3>
            <p className="break-words text-sm text-muted-foreground">{connect.line} {connect.next}</p>
            {bot?.last_error ? <p className="mt-1 text-xs text-status-warn">Telegram's last error: {bot.last_error}{bot.pending ? ` · ${bot.pending} waiting` : ""}</p> : null}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant={connect.state === "ready" ? "outline" : "default"} disabled={busy === "connect"} onClick={connectBot}>
              {connect.state === "ready" ? "Reconnect" : "Connect the bot"}
            </Button>
            <Button size="sm" variant="ghost" onClick={async () => setBot(await botCall("status").catch(() => null))}>Check</Button>
          </div>
        </div>
        <div className="mt-4 grid gap-3 md:grid-cols-2">
          <div className="min-w-0">
            <label className="text-xs text-muted-foreground">The group the bot listens to</label>
            <Select value={data?.settings?.group_chat_id ? String(data.settings.group_chat_id) : ""} onValueChange={(v) => act("group", () => sb.rpc("tg_set_group", { p_chat_id: Number(v) }), "Group chosen. Messages posted there from now on are kept.")}>
              <SelectTrigger className="min-w-0 [&>span]:truncate"><SelectValue placeholder={data?.chats.length ? "Pick the group" : "No chat seen yet: post one message in the group"} /></SelectTrigger>
              <SelectContent>
                {(data?.chats ?? []).map((c) => (
                  <SelectItem key={c.chat_id} value={String(c.chat_id)}>{c.title || c.chat_id} · {c.kind} · {c.messages} msg</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="min-w-0">
            <label className="text-xs text-muted-foreground">Text replies in the group (the thumbs-up on a match is always on)</label>
            <Select value={data?.settings?.reply_mode ?? "problems"} onValueChange={(v) => act("mode", () => sb.rpc("tg_set_reply_mode", { p_mode: v as ReplyMode }), "Saved.")}>
              <SelectTrigger className="min-w-0 [&>span]:truncate"><SelectValue /></SelectTrigger>
              <SelectContent>
                {REPLY_MODES.map((m) => <SelectItem key={m.id} value={m.id}>{m.label}</SelectItem>)}
              </SelectContent>
            </Select>
            <p className="mt-1 text-xs text-muted-foreground">{REPLY_MODES.find((m) => m.id === (data?.settings?.reply_mode ?? "problems"))?.meaning}</p>
          </div>
        </div>
        <label className="mt-3 flex items-start gap-3 text-sm">
          <Switch checked={data?.settings?.payout_reply !== false} disabled={busy === "payout_reply"} aria-label="Tell the person when their payout is paid"
            onCheckedChange={(on) => act("payout_reply", () => sb.rpc("tg_set_payout_reply", { p_on: on }), on ? "On: the bot tells the person when a payout is paid." : "Off: no payout notices.")} />
          <span>
            <span className="font-medium">Tell the person when their payout is paid</span>
            <span className="block text-xs text-muted-foreground">
              Private only: a person who has opened the bot (pressed Start once) gets a private message with the amount, the full number and the TrxID.
              A person who has not gets nothing, and you are told. Separate from the text replies above.
            </span>
          </span>
        </label>
        <label className="mt-2 flex items-start gap-3 text-sm">
          <Switch checked={data?.settings?.payout_group_fallback === true} disabled={busy === "group_fallback"} aria-label="Also reply in the group when the person has no private chat"
            onCheckedChange={(on) => act("group_fallback", () => sb.rpc("tg_set_group_fallback", { p_on: on }), on ? "On: people without a private chat get a reply in the group (number hidden)." : "Off: private only.")} />
          <span>
            <span className="font-medium">Also reply in the group when the person has no private chat</span>
            <span className="block text-xs text-muted-foreground">Off by default. When on, a person who never pressed Start gets a reply under their own post in the group, with the middle digits hidden.</span>
          </span>
        </label>
        <label className="mt-2 flex items-start gap-3 text-sm">
          <Switch checked={data?.settings?.conflict_warn !== false} disabled={busy === "conflict_warn"} aria-label={CONFLICT_WARN_WORDS.label}
            onCheckedChange={(on) => act("conflict_warn", () => sb.rpc("tg_set_conflict_warn", { p_on: on }), on ? CONFLICT_WARN_WORDS.on : CONFLICT_WARN_WORDS.off)} />
          <span>
            <span className="font-medium">{CONFLICT_WARN_WORDS.label}</span>
            <span className="block text-xs text-muted-foreground">{CONFLICT_WARN_WORDS.meaning}</span>
          </span>
        </label>
        <NotFoundCard settings={data?.settings ?? null} busy={busy} act={act} />
        <div className="mt-3 rounded-lg border border-border bg-muted/40 p-3 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium">Invitation to pin in the group</span>
            <Button size="sm" variant="outline" aria-label="Copy the invitation" onClick={() => {
              const text = inviteText(data?.settings?.bot_username);
              navigator.clipboard?.writeText(text).then(() => setNote("Invitation copied. Paste it in the group and pin it."), () => setNote("Could not copy; select the text and copy it by hand."));
            }}>Copy the invitation</Button>
          </div>
          <p className="mt-1 whitespace-pre-line text-xs text-muted-foreground">{inviteText(data?.settings?.bot_username)}</p>
          <p className="mt-1 text-xs text-muted-foreground">Telegram lets a bot write to a person only after that person wrote to it first. People who never press Start keep getting the group reply.</p>
        </div>
        <OwnerCopyCard settings={data?.settings ?? null} dms={data?.dms ?? new Map()} busy={busy} act={act} />
      </Card>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        {(["today", "7d", "30d"] as Period[]).map((p) => (
          <Button key={p} size="sm" variant={period === p ? "default" : "outline"} onClick={() => setPeriod(p)}>{p === "today" ? "Today" : p === "7d" ? "7 days" : "30 days"}</Button>
        ))}
        <span className="mx-1 text-muted-foreground">·</span>
        <Button size="sm" variant={filter === "needs" ? "default" : "outline"} onClick={() => setFilter("needs")}>Needs you ({needsOwner(claims)})</Button>
        <Button size="sm" variant={filter === "all" ? "default" : "outline"} onClick={() => setFilter("all")}>All ({claims.length})</Button>
        {STATUS_ORDER.filter((s) => counts[s] > 0).map((s) => (
          <Button key={s} size="sm" variant={filter === s ? "default" : "outline"} onClick={() => setFilter(s)}>{STATUS_WORDS[s].label} ({counts[s]})</Button>
        ))}
      </div>

      <div className="grid gap-3">
        {shown.length === 0 ? <Card className="p-6 text-center text-sm text-muted-foreground">{claims.length === 0 ? "No messages kept in this period yet." : "Nothing in this view."}</Card> : null}
        {shown.map((c) => <ClaimRow key={c.id} claim={c} busy={busy} act={act} />)}
      </div>

      <UsersCard users={data?.users ?? []} claims={claims} devices={devices} keepPct={data?.keepPct ?? 20} sendFee={data?.sendFee ?? 10} dms={data?.dms ?? new Map()} onChanged={refresh} />
      <PayoutQueue nameOf={devices.nameOf} refreshKey={data} />
    </Screen>
  );
}

function ClaimRow({ claim: c, busy, act }: { claim: Claim; busy: string | null; act: (key: string, run: () => PromiseLike<{ error: { message: string } | null } | void>, done: string) => Promise<void> }) {
  const [pick, setPick] = useState("");
  const [picking, setPicking] = useState(false);
  const [img, setImg] = useState<string | null>(null);
  const [imgErr, setImgErr] = useState("");
  const w = STATUS_WORDS[c.status];
  const detail = claimDetail(c);

  async function showPhoto() {
    if (img) { setImg(null); return; }
    setImgErr("");
    try { setImg(await photoUrl(c.id)); } catch (e) { setImgErr(e instanceof Error ? e.message : "no photo"); }
  }

  async function pickTrx() {
    const trx = cleanTrx(pick);
    if (trx.length < 6) return;
    await act(`pick:${c.id}`, async () => {
      const { data: rows, error } = await sb.from("payments").select("id,trx_id,provider,amount").eq("trx_id", trx).limit(2);
      if (error) return { error };
      if (!rows || rows.length === 0) return { error: { message: `PayTrace holds no transaction with TrxID ${trx}.` } };
      if (rows.length > 1) return { error: { message: `TrxID ${trx} exists on two wallets; pick it on the Transactions page instead.` } };
      return sb.rpc("tg_claim_pick", { p_claim: c.id, p_payment: rows[0].id });
    }, `Claim tied to TrxID ${trx}.`);
    setPicking(false);
  }

  const mark = reactionMark(c);
  const nfm = notFoundMark(c, dhakaTime);
  return (
    <Card className="p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={toneOf(c.status)} title={w.meaning}>{w.label}</Badge>
            {mark ? <span title={mark.title} aria-label={mark.emoji === "👍" ? "thumbs-up sent" : "thumbs-down sent"}>{mark.emoji}</span> : null}
            {nfm ? <Badge tone={nfm.tone} title={nfm.title}>{nfm.text}</Badge> : null}
            {partLabel(c) ? <Badge tone="idle" title="The post showed several TrxIDs; each one is judged on its own row. The post gets one reaction.">{partLabel(c)}</Badge> : null}
            {c.lost_first ? <Badge tone="warn" title="This person posted the TrxID first, but it had already been paid out, queued or given to the later poster, so it was not moved. No 👎 and no warning were sent to them.">Posted first</Badge> : null}
            <span className="font-medium">{personLabel(c)}</span>
            <span className="text-xs text-muted-foreground">id {c.tg_user_id} · {dhakaTime(c.sent_at)} · {c.kind === "photo" ? "photo" : "text"}</span>
          </div>
          <p className="mt-1 text-sm">{paymentLine(c.payment)}</p>
          {detail ? <p className="text-xs text-muted-foreground">{detail}</p> : null}
          {c.kind === "text" && c.payment === null && c.candidates.length === 0 ? <p className="text-xs text-muted-foreground">no TrxID-shaped text in the message</p> : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {c.kind === "photo" ? <Button size="sm" variant="outline" onClick={showPhoto}>{img ? "Hide photo" : "Photo"}</Button> : null}
          {c.status !== "ignored" ? (
            <Button size="sm" variant="outline" onClick={() => setPicking((v) => !v)}>Pick transaction</Button>
          ) : null}
          {c.status === "held" || c.status === "review" ? (
            <Button size="sm" variant="ghost" disabled={busy === `re:${c.id}`} onClick={() => act(`re:${c.id}`, () => sb.rpc("tg_claim_rejudge", { p_claim: c.id }), "Checked again.")}>Check again</Button>
          ) : null}
          {c.status !== "ignored" ? (
            <Confirm title="Ignore this message?" description="It stays in the list as ignored and counts for nothing. The transaction itself is not touched." confirmLabel="Ignore" onConfirm={() => act(`ig:${c.id}`, () => sb.rpc("tg_claim_ignore", { p_claim: c.id, p_note: "ignored on the dashboard" }), "Ignored.")}>
              <Button size="sm" variant="ghost" disabled={busy === `ig:${c.id}`}>Ignore</Button>
            </Confirm>
          ) : null}
        </div>
      </div>
      {picking ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Input value={pick} onChange={(e) => setPick(e.target.value)} placeholder="TrxID as PayTrace holds it" className="w-56" aria-label="TrxID" />
          <Button size="sm" disabled={cleanTrx(pick).length < 6 || busy === `pick:${c.id}`} onClick={pickTrx}>Tie to this TrxID</Button>
          <span className="text-xs text-muted-foreground">The duplicate and held rules still apply.</span>
        </div>
      ) : null}
      {imgErr ? <p className="mt-2 text-xs text-status-warn">{imgErr}</p> : null}
      {img ? <img src={img} alt="the posted screenshot" className="mt-3 max-h-[70vh] max-w-full rounded-lg border" /> : null}
    </Card>
  );
}

/** Copies of private notices to the owner (migration 121). Pairing is by a one-time code the owner sends to the bot from
 *  their own Telegram, never by picking a name: a wrong pick would send full numbers to a stranger. */
/** Migration 127: the switch, the wait and the words of the "payment not received" reply. Saved together through
 *  tg_set_not_found (null = unchanged; an empty text = the default words). */
function NotFoundCard({ settings, busy, act }: {
  settings: TelegramSettings | null; busy: string | null;
  act: (key: string, run: () => PromiseLike<{ error: { message: string } | null } | void>, done: string) => Promise<void>;
}) {
  const on = settings?.not_found_reply !== false;
  const [wait, setWait] = useState(String(settings?.not_found_wait_min ?? 20));
  const [text, setText] = useState(settings?.not_found_text ?? NOT_FOUND_DEFAULT_TEXT);
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    if (editing) return;
    setWait(String(settings?.not_found_wait_min ?? 20));
    setText(settings?.not_found_text ?? NOT_FOUND_DEFAULT_TEXT);
  }, [settings?.not_found_wait_min, settings?.not_found_text, editing]);
  const waitProblem = notFoundWaitProblem(wait);
  const textProblem = text.trim().length > 400 ? "At most 400 characters" : !text.includes("{trx}") && text.trim() ? "Keep {trx} in the text so the person sees which TrxID" : null;
  const changed = wait !== String(settings?.not_found_wait_min ?? 20) || text !== (settings?.not_found_text ?? NOT_FOUND_DEFAULT_TEXT);
  return (
    <div className="mt-3 rounded-lg border border-border p-3 text-sm">
      <label className="flex items-start gap-3">
        <Switch checked={on} disabled={busy === "not_found"} aria-label={NOT_FOUND_WORDS.label}
          onCheckedChange={(v) => act("not_found", () => sb.rpc("tg_set_not_found", { p_on: v, p_wait_min: null, p_text: null }), v ? NOT_FOUND_WORDS.on : NOT_FOUND_WORDS.off)} />
        <span>
          <span className="font-medium">{NOT_FOUND_WORDS.label}</span>
          <span className="block text-xs text-muted-foreground">{NOT_FOUND_WORDS.meaning}</span>
        </span>
      </label>
      <div className="mt-3 grid gap-3 sm:grid-cols-[10rem_minmax(0,1fr)]">
        <label className="block">
          <span className="text-xs font-medium">Wait (minutes)</span>
          <Input inputMode="numeric" value={wait} aria-label="Minutes to wait before replying" aria-invalid={!!waitProblem}
            onChange={(e) => { setEditing(true); setWait(e.target.value); }} />
          <span className="block text-xs text-muted-foreground">{waitProblem ?? NOT_FOUND_WORDS.wait}</span>
        </label>
        <label className="block">
          <span className="text-xs font-medium">The reply</span>
          <Textarea rows={3} value={text} aria-label="The reply text" aria-invalid={!!textProblem} maxLength={400}
            onChange={(e) => { setEditing(true); setText(e.target.value); }} />
          <span className="block text-xs text-muted-foreground">{textProblem ?? NOT_FOUND_WORDS.text} · {text.trim().length}/400</span>
        </label>
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button size="sm" disabled={!changed || !!waitProblem || !!textProblem || busy === "not_found_save"} aria-label="Save the reply settings"
          onClick={() => act("not_found_save", async () => {
            const r = await sb.rpc("tg_set_not_found", { p_on: null, p_wait_min: Number(wait), p_text: text.trim() === NOT_FOUND_DEFAULT_TEXT ? "" : text });
            if (!r.error) setEditing(false);
            return r;
          }, NOT_FOUND_WORDS.saved)}>Save</Button>
        {text !== NOT_FOUND_DEFAULT_TEXT ? <Button size="sm" variant="outline" onClick={() => { setEditing(true); setText(NOT_FOUND_DEFAULT_TEXT); }}>Default words</Button> : null}
      </div>
    </div>
  );
}

function OwnerCopyCard({ settings, dms, busy, act }: {
  settings: TelegramSettings | null; dms: Map<number, TelegramUserDm>; busy: string | null;
  act: (key: string, run: () => PromiseLike<{ error: { message: string } | null } | void>, done: string) => Promise<void>;
}) {
  const state = ownerState(settings);
  const [code, setCode] = useState<string | null>(null);
  const who = settings?.owner_user_id ? (dms.get(settings.owner_user_id)?.username ? "@" + dms.get(settings.owner_user_id)!.username : "user " + settings.owner_user_id) : "";
  const bot = settings?.bot_username ? "@" + settings.bot_username : "the bot";
  async function getCode() {
    await act("owner_code", async () => {
      const { data, error } = await sb.rpc("tg_owner_code");
      if (error) return { error };
      setCode(String((data as { code?: string } | null)?.code ?? ""));
      return { error: null };
    }, "Code made. Send it to the bot within 10 minutes.");
  }
  return (
    <div className="mt-3 rounded-lg border border-border bg-muted/40 p-3 text-sm" aria-label="Copies of private notices to you">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">Copies of private notices to you</span>
        {state === "unset" ? (
          <Button size="sm" variant="outline" disabled={busy === "owner_code"} onClick={getCode}>Get a code</Button>
        ) : (
          <div className="flex items-center gap-2">
            <Switch checked={state === "on"} disabled={busy === "owner_copy"} aria-label="Copy private notices to me"
              onCheckedChange={(on) => act("owner_copy", () => sb.rpc("tg_set_owner_copy", { p_on: on }), on ? "On: copies come to your chat." : "Off: no copies.")} />
            <Confirm title="Stop the copies?" description="Your chat is unpaired and no copy is sent until you pair again with a new code. Nothing else changes." confirmLabel="Stop"
              onConfirm={() => act("owner_clear", () => sb.rpc("tg_clear_owner"), "Unpaired.")}>
              <Button size="sm" variant="ghost" disabled={busy === "owner_clear"}>Stop</Button>
            </Confirm>
          </div>
        )}
      </div>
      <p className="mt-1 text-xs text-muted-foreground">
        {state === "unset" ? OWNER_WORDS.unset : `${OWNER_WORDS[state]} Paired with ${who}${settings?.owner_set_at ? " on " + dhakaTime(settings.owner_set_at) : ""}.`}
      </p>
      {code ? (
        <div className="mt-2 rounded-md border border-primary/40 bg-background p-3">
          <p className="text-xs text-muted-foreground">Open {bot} in Telegram (a private chat, not the group) and send exactly this line, within 10 minutes:</p>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <code className="rounded bg-muted px-2 py-1 font-mono text-base" aria-label="Owner code">{ownerCommand(code)}</code>
            <Button size="sm" variant="outline" onClick={() => navigator.clipboard?.writeText(ownerCommand(code))}>Copy</Button>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">The bot answers once it is paired; this card updates on the next refresh.</p>
        </div>
      ) : state !== "unset" ? (
        <Button size="sm" variant="ghost" className="mt-1 px-0" disabled={busy === "owner_code"} onClick={getCode}>Pair a different Telegram account</Button>
      ) : null}
    </div>
  );
}

function UsersCard({ users, claims, devices, keepPct, sendFee, dms, onChanged }: {
  users: UserSummary[]; claims: Claim[]; devices: ReturnType<typeof useDevices>; keepPct: number; sendFee: number; dms: Map<number, TelegramUserDm>; onChanged: () => void;
}) {
  const owed = users.filter((u) => u.matched > 0);
  const [paying, setPaying] = useState<number | null>(null);
  const [history, setHistory] = useState<number | null>(null);
  return (
    <Card className="mt-6 p-4">
      <h3 className="font-semibold">Who is owed what (this period)</h3>
      <p className="mb-3 text-sm text-muted-foreground">Matched transactions not yet in a payout, per person. <b>Pay out</b> sends all of a person's matched transactions in one go to a number you type; several people queue up and the phone sends them one after another.</p>
      {owed.length === 0 ? <p className="text-sm text-muted-foreground">Nobody yet.</p> : (
        <div className="grid gap-2">
          {owed.map((u) => (
            <div key={u.tg_user_id} className="rounded-lg border p-3 text-sm">
             <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <span className="font-medium">{personLabel(u)}</span>
                <span className="ml-2 text-xs text-muted-foreground">id {u.tg_user_id}{u.last_number ? ` · last paid to ${u.last_number}` : ""}</span>
                {(() => { const d = DM_WORDS[dmState(dms.get(u.tg_user_id))]; return <Badge tone={d.tone === "ok" ? "ok" : d.tone === "warn" ? "warn" : "idle"} className="ml-2 align-middle" title={d.meaning}>{d.label}</Badge>; })()}
                <div className="text-xs text-muted-foreground">
                  {u.matched} matched{u.held ? ` · ${u.held} held` : ""}{u.open ? ` · ${u.open} to look at` : ""}{u.conflicts ? ` · ${u.conflicts} conflict` : ""} · last {dhakaTime(u.last_at)}
                </div>
              </div>
              <div className="flex items-center gap-3">
                <div className="text-base font-semibold tabular-nums">{taka(u.matched_total)}</div>
                <Button size="sm" variant="ghost" onClick={() => setHistory(history === u.tg_user_id ? null : u.tg_user_id)} aria-label={`History of ${personLabel(u)}`}>History</Button>
                <Button size="sm" variant={paying === u.tg_user_id ? "outline" : "default"} onClick={() => setPaying(paying === u.tg_user_id ? null : u.tg_user_id)} aria-label={`Pay out ${personLabel(u)}`}>
                  {paying === u.tg_user_id ? "Close" : "Pay out"}
                </Button>
              </div>
             </div>
             {history === u.tg_user_id ? <PersonHistory userId={u.tg_user_id} label={personLabel(u)} onClose={() => setHistory(null)} /> : null}
             {paying === u.tg_user_id ? (
               <PersonPayout user={u} claims={claims} devices={devices} defaultPct={keepPct} defaultFee={sendFee} onDone={() => { setPaying(null); onChanged(); }} onClose={() => setPaying(null)} />
             ) : null}
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
