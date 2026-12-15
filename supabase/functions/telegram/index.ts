// PayTrace Telegram bot (step 2, owner 2026-11-20): receives every message of the owner's payment group, keeps who posted
// what as a CLAIM (migrations 112/113), puts a thumbs-up on a post whose TrxID matched a transaction not yet paid out
// (and says nothing otherwise, unless the owner switches text replies on), and serves the OCR worker on the owner's VPS.
// Existing claim handling does not move money. Group operator requests delegate to the configured site operator.
//
// Who may call what:
//   Telegram itself     POST with header X-Telegram-Bot-Api-Secret-Token = a secret derived from the bot token at setup
//                       (one update per call; always answered 200 so Telegram does not retry forever)
//   the dashboard admin POST {"action":"setup"} registers the webhook; {"action":"status"} reads it; GET ?photo=<claim>
//                       streams a claim's photo (the bot token stays here, never in the browser)
//   the OCR worker      the SERVICE key as bearer: POST {"action":"ocr_next"}, {"action":"ocr_done"}, GET ?photo=<claim>
// verify_jwt=false: each path checks its own caller.
import { handleOperatorMessage, sendOperatorRequest, OperatorRetryError, type OperatorEnvelope, type OperatorConfig, type OperatorMessage } from "./operatorHandler.ts";
import { imageSource, type ImageMessage } from "./operatorRejection.ts";
import { formatOperatorResult } from "./operatorRequests.ts";
import { pollOcr, completeOcr } from "./operatorOcr.ts";
declare const EdgeRuntime:{waitUntil:(promise:Promise<unknown>)=>void};
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { corsHeaders } from "./cors.ts";
import { banglaNotice, conflictWarnText, ownerClaimText, replyFor, welcomeText, type ClaimStatus, type ReplyMode } from "./wording.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const BOT_TOKEN = (Deno.env.get("TELEGRAM_BOT_TOKEN") ?? "").trim();
const DASHBOARD_URL = (Deno.env.get("DASHBOARD_URL") ?? "https://paytrace.ashkawser54.workers.dev").replace(/\/+$/, "");
const WEBHOOK_URL = `${SUPABASE_URL}/functions/v1/telegram`;
const db = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

async function sha256hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function safeEqual(a: string, b: string): boolean {
  const ea = new TextEncoder().encode(a), eb = new TextEncoder().encode(b);
  let diff = ea.length ^ eb.length;
  for (let i = 0; i < Math.max(ea.length, eb.length); i++) diff |= (ea[i] ?? 0) ^ (eb[i] ?? 0);
  return diff === 0;
}

/** The webhook secret Telegram sends back with every update: derived from the bot token, so no second secret exists. */
const webhookSecret = async () => (await sha256hex(BOT_TOKEN + ":paytrace-telegram-webhook")).slice(0, 48);

/** The caller holds the service key (the OCR worker, or PayTrace's own functions). */
function isOurs(req: Request): boolean {
  const h = (req.headers.get("authorization") ?? "").trim();
  if (!h.toLowerCase().startsWith("bearer ") || !SERVICE_KEY) return false;
  return safeEqual(h.slice(7).trim(), SERVICE_KEY);
}

/** The signed-in dashboard admin (the database's own is_admin(), two-step rule included). */
async function isAdmin(req: Request): Promise<boolean> {
  const jwt = (req.headers.get("authorization") ?? "").match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!jwt || !ANON_KEY) return false;
  const asUser = createClient(SUPABASE_URL, ANON_KEY, { global: { headers: { Authorization: `Bearer ${jwt}` } }, auth: { persistSession: false } });
  const { data, error } = await asUser.rpc("is_admin");
  return !error && data === true;
}

// ---------- Telegram API ----------
async function tg(method: string, body: Record<string, unknown>): Promise<{ ok: boolean; result?: unknown; description?: string }> {
  if (!BOT_TOKEN) return { ok: false, description: "no bot token" };
  if (method === "sendMessage" && typeof body.text === "string") body = {...body, text: banglaNotice(body.text)};
  try {
    const res = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/${method}`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(8000),
    });
    return await res.json();
  } catch {
    // Never log the error: a fetch failure message can carry the token in the address.
    return { ok: false, description: "request failed" };
  }
}

/** The bot's one ordinary word: a thumbs-up on a post whose TrxID matched a transaction not yet paid out (owner
 *  2026-11-20: "if it finds a match it reacts to that post so I can see the bot did its job"). Nothing else gets a
 *  reaction. Pending ones are drained after every update and every OCR answer, so a claim matched later (a hold released,
 *  an owner's pick) is reacted to within the next message. */
const THUMBS_UP = { type: "emoji", emoji: "👍" };
const THUMBS_DOWN = { type: "emoji", emoji: "👎" };
async function drainReactions(): Promise<void> {
  try {
    // Migration 124: the row says which thumb (up on a match, down on a conflict); a changed kind replaces the old one.
    const { data } = await db.rpc("tg_react_next2", { p_limit: 5 });
    for (const r of (data ?? []) as Array<{ id: string; chat_id: number; message_id: number; kind: string }>) {
      const emoji = r.kind === "down" ? THUMBS_DOWN : THUMBS_UP;
      const ok = (await tg("setMessageReaction", { chat_id: r.chat_id, message_id: r.message_id, reaction: [emoji] })).ok;
      await db.rpc("tg_reacted", { p_claim: r.id, p_ok: ok });
      // A refused reaction (the bot not in the group, an old message) is not tried again on every message.
      if (!ok) await db.from("telegram_claims").update({ react_pending: false }).eq("id", r.id);
    }
  } catch (e) {
    console.error("reactions failed", e instanceof Error ? e.name : "error");
  }
}

/** Migration 124 (owner 2026-11-21): under a post whose TrxID another person posted first, the bot replies, naming that
 *  person and asking the poster to delete the post if it is not their transaction; and it deletes its own warning again
 *  when the owner's decision turns that post into the match. The database decides who gets what; this only sends. */
async function drainWarnings(): Promise<void> {
  try {
    const { data } = await db.rpc("tg_warn_next", { p_limit: 5 });
    for (const w of (data ?? []) as Array<{ id: string; chat_id: number; message_id: number; trx: string; first_who: string; swapped: boolean }>) {
      const text = conflictWarnText({ trx: w.trx, firstWho: w.first_who, swapped: w.swapped === true });
      const r = await tg("sendMessage", { chat_id: w.chat_id, text, reply_parameters: { message_id: w.message_id, allow_sending_without_reply: true } });
      await db.rpc("tg_warned", { p_claim: w.id, p_ok: r.ok, p_message_id: r.ok ? messageIdOf(r.result) : null });
    }
    const { data: gone } = await db.rpc("tg_unwarn_next", { p_limit: 5 });
    for (const u of (gone ?? []) as Array<{ id: string; chat_id: number; warn_message_id: number }>) {
      // Deleted or refused (too old, already gone): either way the warning is forgotten.
      await tg("deleteMessage", { chat_id: u.chat_id, message_id: u.warn_message_id });
      await db.rpc("tg_unwarned", { p_claim: u.id });
    }
  } catch (e) {
    console.error("warnings failed", e instanceof Error ? e.name : "error");
  }
}

/** Migration 127 (owner 2026-11-22): the "payment not received" reply under a screenshot whose TrxID nothing knows,
 *  decided and worded by the database (tg_not_found_due / the owner's text with {trx} filled in); sent as a reply to the
 *  post, plain text (no parse_mode, so the owner's words cannot be read as markup). When the post later means a
 *  transaction (the SMS arrives, the owner picks one), tg_claim_judge2 asks for the reply to be taken back and the
 *  bot deletes its own message. The 👎/👍 rides drainReactions. */
async function drainNotFound(): Promise<void> {
  try {
    const { data } = await db.rpc("tg_nf_next", { p_limit: 5 });
    for (const w of (data ?? []) as Array<{ id: string; chat_id: number; message_id: number; trx: string; text: string }>) {
      const text = String(w.text ?? "").slice(0, 1000);
      if (!text) { await db.rpc("tg_nf_sent", { p_claim: w.id, p_ok: false, p_message_id: null }); continue; }
      const r = await tg("sendMessage", { chat_id: w.chat_id, text, reply_parameters: { message_id: w.message_id, allow_sending_without_reply: true } });
      await db.rpc("tg_nf_sent", { p_claim: w.id, p_ok: r.ok, p_message_id: r.ok ? messageIdOf(r.result) : null });
    }
    const { data: gone } = await db.rpc("tg_nf_unsend_next", { p_limit: 5 });
    for (const u of (gone ?? []) as Array<{ id: string; chat_id: number; nf_message_id: number }>) {
      // Deleted or refused (too old, already gone): either way the reply is forgotten.
      await tg("deleteMessage", { chat_id: u.chat_id, message_id: u.nf_message_id });
      await db.rpc("tg_nf_unsent", { p_claim: u.id });
    }
  } catch (e) {
    console.error("not-found replies failed", e instanceof Error ? e.name : "error");
  }
}

async function reply(chatId: number, messageId: number, text: string): Promise<boolean> {
  const r = await tg("sendMessage", { chat_id: chatId, text: text.slice(0, 1000), reply_parameters: { message_id: messageId, allow_sending_without_reply: true }, disable_notification: true });
  return r.ok;
}

/** Step 5 (owner 2026-11-20): messages the database queued in telegram_outbox, today only the "payout sent" notice
 *  (migration 118 writes it when a payout tied to a Telegram person becomes paid) and the owner's copies (121/123).
 *  Migration 119/122: the person's PRIVATE chat (the text with the full number) when they have written to the bot; the
 *  GROUP reply (hidden number) only while the owner's group-fallback switch is on, else a refused private chat is given
 *  up on and the owner is told. Drained after every update, after every OCR answer, and by the pg_cron tick ("drain"). */
const DM_REFUSED = /blocked|initiate|not found|deactivated|forbidden/i;
async function drainOutbox(): Promise<number> {
  await drainOperatorReplies();
  let sent = 0;
  try {
    const { data } = await db.rpc("tg_outbox_next3", { p_limit: 5 });
    for (const o of (data ?? []) as Array<{ id: string; chat_id: number; reply_to: number | null; text: string; dm_chat_id: number | null; dm_text: string | null; group_ok: boolean }>) {
      let dmError: string | null = null, dmRefused = false;
      if (o.dm_chat_id && o.dm_text) {
        const d = await tg("sendMessage", { chat_id: o.dm_chat_id, text: String(o.dm_text).slice(0, 1000) });
        if (d.ok) {
          const mid = messageIdOf(d.result);
          await db.rpc("tg_outbox_done2", { p_id: o.id, p_ok: true, p_error: null, p_message_id: mid, p_where: "private", p_dm_error: null, p_dm_refused: false });
          sent++;
          continue;
        }
        dmError = String(d.description ?? "failed").slice(0, 200);
        dmRefused = DM_REFUSED.test(dmError);
      }
      // Migration 122: private only unless the owner switched the group fallback on (a copy to the owner is always a
      // plain message to the owner's own chat and comes with group_ok true). A refused private chat with the group off is
      // given up on at once; the database tells the owner it was not delivered.
      if (!o.group_ok) {
        if (dmError && !dmRefused) {
          // a passing failure (network, rate limit): keep the row for the next drain, up to 3 tries
          await db.rpc("tg_outbox_done2", { p_id: o.id, p_ok: false, p_error: "private chat: " + dmError, p_message_id: null, p_where: null, p_dm_error: dmError, p_dm_refused: false });
        } else {
          await db.rpc("tg_outbox_skip", { p_id: o.id, p_error: "private chat refused: " + (dmError ?? "no private chat") + " (group replies are off)", p_dm_refused: dmRefused });
        }
        continue;
      }
      const body: Record<string, unknown> = { chat_id: o.chat_id, text: String(o.text).slice(0, 1000) };
      if (o.reply_to) body.reply_parameters = { message_id: o.reply_to, allow_sending_without_reply: true };
      const r = await tg("sendMessage", body);
      await db.rpc("tg_outbox_done2", {
        p_id: o.id, p_ok: r.ok, p_error: r.ok ? null : String(r.description ?? "failed").slice(0, 200), p_message_id: r.ok ? messageIdOf(r.result) : null,
        p_where: r.ok ? "group" : null, p_dm_error: dmError, p_dm_refused: dmRefused,
      });
      if (r.ok) sent++;
    }
  } catch (e) {
    console.error("outbox failed", e instanceof Error ? e.name : "error");
  }
  return sent;
}

function messageIdOf(result: unknown): number | null {
  return result && typeof result === "object" ? Number((result as { message_id?: number }).message_id ?? 0) || null : null;
}

/** A message in a PRIVATE chat with the bot (migration 119): the person can now be messaged privately. Recorded, answered
 *  once with what that means, and nothing of it is kept as a claim (TrxIDs belong in the group, where the owner sees them). */
async function onPrivate(m: TgMessage): Promise<void> {
  const from = m.from;
  if (!from || !from.id) return;
  const name = [from.first_name, from.last_name].filter(Boolean).join(" ").slice(0, 120);
  const { data, error } = await db.rpc("tg_private_seen", { p_user_id: from.id, p_chat_id: m.chat.id, p_username: from.username ?? null, p_name: name || null });
  if (error) { console.error("tg_private_seen failed", error.code); return; }
  const first = (data as { first?: boolean } | null)?.first === true;
  const text = (m.text ?? "").trim();
  // "/owner <code>": the owner pairs this chat for copies of private notices (migration 121). The code never travels back.
  if (/^\/owner\b/i.test(text)) {
    const { data: c } = await db.rpc("tg_owner_claim", { p_user_id: from.id, p_chat_id: m.chat.id, p_text: text });
    const r = c as { claimed?: boolean; why?: string } | null;
    const why = r?.claimed ? "claimed" : r?.why === "expired" ? "expired" : r?.why === "no_code" ? "no_code" : "wrong";
    await tg("sendMessage", { chat_id: m.chat.id, text: ownerClaimText(why) });
    return;
  }
  // The first message (usually /start) is always answered; later ones only when they are a command or text, not a photo,
  // so a person who chats here is told once per message where TrxIDs go, and a photo never gets a reply (it is not read).
  if (first || text) await tg("sendMessage", { chat_id: m.chat.id, text: welcomeText(first), disable_notification: !first });
}

// ---------- claims ----------
interface Brief {
  id: string; status: ClaimStatus; kind: "photo" | "text"; ocr_status: "none" | "pending" | "done" | "failed";
  chat_id: number; message_id: number; kept?: boolean; again?: boolean;
  payment?: { trx_id?: string; amount?: number | string } | null;
}

async function replyMode(): Promise<ReplyMode> {
  const { data } = await db.from("telegram_settings").select("reply_mode").eq("id", true).maybeSingle();
  const m = data?.reply_mode;
  return m === "off" || m === "all" ? m : "problems";
}

/** Answers in the group when the claim's state asks for it, once per message. */
async function maybeReply(b: Brief | null): Promise<void> {
  try {
    if (!b || !b.kept || b.again || !b.chat_id || !b.message_id) return;
    const r = replyFor({ status: b.status, kind: b.kind, ocrStatus: b.ocr_status, trx: b.payment?.trx_id ?? null, amount: b.payment?.amount == null ? null : Number(b.payment.amount), mode: await replyMode() });
    if (!r) return;
    const { data: row } = await db.from("telegram_claims").select("replied_at").eq("id", b.id).maybeSingle();
    if (row?.replied_at) return;
    if (await reply(b.chat_id, b.message_id, r.text)) await db.rpc("tg_claim_replied", { p_claim: b.id, p_kind: r.kind });
  } catch (e) {
    console.error("reply failed", e instanceof Error ? e.name : "error");
  }
}

interface TgUser { id: number; is_bot?: boolean; username?: string; first_name?: string; last_name?: string }
interface TgPhoto { file_id: string; file_unique_id: string; width: number; height: number; file_size?: number }
interface TgMessage {
  message_id: number; date: number; media_group_id?: string;
  sender_chat?: unknown; forward_origin?: unknown; forward_date?: unknown; reply_to_message?: TgMessage;
  chat: { id: number; title?: string; type?: string; username?: string };
  from?: TgUser; text?: string; caption?: string; photo?: TgPhoto[];
  document?: { file_id: string; file_unique_id: string; mime_type?: string };
}

/** One update from Telegram: the message becomes a claim (or is only counted for its chat). */
async function onUpdate(update: { message?: TgMessage; channel_post?: TgMessage }): Promise<void> {
  const m = update.message ?? update.channel_post;
  if (!m || !m.chat || m.from?.is_bot) return;
  if (m.chat.type === "private") { await onPrivate(m); await drainOutbox(); return; }
  try {
    if (await handleOperatorMessage(m, operatorDeps)) { await drainOutbox(); return; }
  } catch { throw new OperatorRetryError(); }
  const from = m.from ?? { id: 0 };
  let kind = "other", fileId: string | null = null, fileUnique: string | null = null;
  const text = (m.text ?? m.caption ?? "").slice(0, 1000);
  if (m.photo && m.photo.length) {
    const best = [...m.photo].sort((a, b) => (b.width * b.height) - (a.width * a.height))[0];
    kind = "photo"; fileId = best.file_id; fileUnique = best.file_unique_id;
  } else if (m.document && (m.document.mime_type ?? "").startsWith("image/")) {
    kind = "photo"; fileId = m.document.file_id; fileUnique = m.document.file_unique_id;
  } else if (m.text) {
    kind = "text";
  }
  const name = [from.first_name, from.last_name].filter(Boolean).join(" ").slice(0, 120);
  const { data, error } = await db.rpc("tg_claim_add", {
    p_chat_id: m.chat.id, p_chat_title: m.chat.title ?? m.chat.username ?? "", p_chat_kind: m.chat.type ?? "",
    p_message_id: m.message_id, p_media_group: m.media_group_id ?? null,
    p_user_id: from.id, p_username: from.username ?? null, p_name: name || null,
    p_kind: kind, p_file_id: fileId, p_file_unique_id: fileUnique, p_text: text || null,
    p_sent_at: new Date((m.date || Math.floor(Date.now() / 1000)) * 1000).toISOString(),
  });
  if (error) { console.error("tg_claim_add failed", error.code); return; }
  await maybeReply(data as Brief | null);
  await drainReactions();
  await drainWarnings();
  await drainNotFound();
  await drainOutbox();
}

// Group staff requests have a separate queue; they never create payment claims.
async function drainOperatorReplies(): Promise<void> {
  const {data,error}=await db.rpc("tg_operator_reply_next");
  if(error) return;
  for(const job of data??[]) {
    const ok=await reply(job.chat_id,job.message_id,job.reply_text);
    await db.from("telegram_operator_jobs").update({reply_sent:ok,reply_lease_until:new Date().toISOString()})
      .eq("chat_id",job.chat_id).eq("message_id",job.message_id);
  }
}
const operatorDeps = {
  async config():Promise<OperatorConfig|null> {
    const {data,error}=await db.from("telegram_operator_config").select("enabled,group_chat_id,endpoint,signing_secret").eq("id",true).maybeSingle();
    if(error) throw new Error("operator configuration unavailable");
    return data as OperatorConfig|null;
  },
  async member(chat:number,user:number):Promise<unknown> {
    const result=await tg("getChatMember",{chat_id:chat,user_id:user});
    return result.ok?result.result:null;
  },
  async previous(chat:number,message:number):Promise<OperatorEnvelope|null> {
    const {data,error}=await db.from("telegram_operator_jobs").select("request").eq("chat_id",chat).eq("message_id",message).maybeSingle();
    if(error) throw new Error("operator request lookup unavailable");
    return data?.request as OperatorEnvelope|null;
  },
  async claim(request:OperatorEnvelope,retry:boolean):Promise<string> {
    const {data,error}=await db.rpc("tg_operator_claim",{p_request:request,p_retry:retry});
    if(error) throw new Error("operator claim unavailable");
    return data?.code??"disabled";
  },
  async complete(request:OperatorEnvelope,text:string):Promise<void> {
    const {error}=await db.from("telegram_operator_jobs").update({reply_text:text,reply_sent:false,lease_until:new Date().toISOString()})
      .eq("chat_id",request.chat_id).eq("message_id",request.message_id);
    if(error) throw new Error("operator result storage unavailable");
  },
  async evidence(m:OperatorMessage):Promise<string|{text:string;image:true}|null> {
    const source=imageSource({...m,reply_to_message:m.reply_to_message?.chat?m.reply_to_message as ImageMessage:undefined});
    if(!source) return '';
    const {data,error}=await db.rpc('tg_operator_image_enqueue',{p_message:m,p_file_id:source.file_id});
    if(error) throw new Error('operator image queue unavailable');
    if(data?.code==='ready') return {text:data.text??'',image:true};
    if(!['pending','done'].includes(data?.code)) {
      if(!await reply(m.chat.id,m.message_id,formatOperatorResult({code:data?.code??'unavailable'}))) throw new OperatorRetryError();
    }
    return null;
  },
  drain:drainOperatorReplies,dispatch:sendOperatorRequest,reply,
};

async function drainOperatorImages():Promise<void> {
  const {data,error}=await db.rpc('tg_operator_image_ready');
  if(error) throw new Error('operator images unavailable');
  for(const image of data??[]) {
    const m=image.message as OperatorMessage;
    try {
      if(Date.now()/1000-m.date>300) {
        // Expired OCR can only produce a stored explanation, never a newly dated financial action.
        const request:OperatorEnvelope={chat_id:m.chat.id,message_id:m.message_id,sender_id:m.from!.id,sender_name:m.from!.username??'',sent_at:m.date,action:{kind:'clarify',message:formatOperatorResult({code:'expired'})}};
        // A crash after dispatch may already have created a job with a different action. Preserve it.
        const previous=await operatorDeps.previous(m.chat.id,m.message_id);
        if(previous) {
          const claimed=await operatorDeps.claim(previous,false);
          if(claimed==='busy') throw new OperatorRetryError();
          if(claimed==='claimed') await operatorDeps.complete(previous,previous.action.kind==='clarify'?previous.action.message!:formatOperatorResult({code:'unavailable'}));
          if(!['claimed','done'].includes(claimed)) throw new OperatorRetryError();
        }else{
          const claimed=await operatorDeps.claim(request,false);
          if(claimed==='busy') throw new OperatorRetryError();
          if(claimed==='claimed') await operatorDeps.complete(request,request.action.message!);
          if(!['claimed','done'].includes(claimed)) throw new OperatorRetryError();
        }
        await operatorDeps.drain();
      }else{
        // Re-check group membership and live configuration after the worker's asynchronous OCR.
        await handleOperatorMessage(m,{...operatorDeps,evidence:async()=>({text:image.ocr_text??'',image:true})});
      }
      const {error:doneError}=await db.from('telegram_operator_images').update({done:true}).eq('id',image.id);
      if(doneError) throw new Error('operator image completion unavailable');
    }catch{
      // The leased row becomes available again on a later worker poll. Same message identity throughout.
      console.error('operator image delivery deferred');
    }
  }
}

function scheduleOperatorWork():void {
  EdgeRuntime.waitUntil((async()=>{await drainOperatorImages();await drainOperatorReplies();})().catch(()=>{console.error('operator background delivery deferred');}));
}

// ---------- the photo, for the worker and for the dashboard ----------
async function photo(claimId: string): Promise<Response> {
  if (!/^[0-9a-f-]{36}$/i.test(claimId)) return json({ success: false, message: "bad claim" }, 400);
  const { data: claim } = await db.from("telegram_claims").select("file_id").eq("id", claimId).maybeSingle();
  const c=claim??(await db.from('telegram_operator_images').select('file_id').eq('id',claimId).maybeSingle()).data;
  if (!c?.file_id) return json({ success: false, message: "no photo" }, 404);
  const f = await tg("getFile", { file_id: c.file_id });
  const path = (f.result as { file_path?: string } | undefined)?.file_path;
  if (!f.ok || !path) return json({ success: false, message: "telegram did not give the file" }, 502);
  const res = await fetch(`https://api.telegram.org/file/bot${BOT_TOKEN}/${path}`, { signal: AbortSignal.timeout(20000) }).catch(() => null);
  if (!res || !res.ok) return json({ success: false, message: "could not download the photo" }, 502);
  const type = res.headers.get("content-type") ?? "image/jpeg";
  return new Response(res.body, { status: 200, headers: { "content-type": type, "cache-control": "private, max-age=300" } });
}

// ---------- admin: connect and status ----------
async function setup(): Promise<Response> {
  if (!BOT_TOKEN) return json({ success: false, message: "The bot token (TELEGRAM_BOT_TOKEN) is not set in Supabase." }, 400);
  const me = await tg("getMe", {});
  const username = (me.result as { username?: string } | undefined)?.username ?? null;
  if (!me.ok || !username) return json({ success: false, message: "Telegram did not accept the bot token: " + (me.description ?? "") }, 502);
  const hook = await tg("setWebhook", { url: WEBHOOK_URL, secret_token: await webhookSecret(), allowed_updates: ["message", "channel_post"], max_connections: 10 });
  if (!hook.ok) return json({ success: false, message: "setWebhook refused: " + (hook.description ?? "") }, 502);
  await db.rpc("tg_webhook_set", { p_bot_username: username });
  return json({ success: true, bot: username, webhook: WEBHOOK_URL });
}

async function status(): Promise<Response> {
  if (!BOT_TOKEN) return json({ success: true, configured: false });
  const me = await tg("getMe", {});
  const info = await tg("getWebhookInfo", {});
  const w = (info.result ?? {}) as { url?: string; pending_update_count?: number; last_error_message?: string; last_error_date?: number };
  return json({
    success: true, configured: true, bot: (me.result as { username?: string } | undefined)?.username ?? null,
    webhook_ok: w.url === WEBHOOK_URL, pending: w.pending_update_count ?? 0,
    last_error: w.last_error_message ?? null, last_error_at: w.last_error_date ? new Date(w.last_error_date * 1000).toISOString() : null,
  });
}

// ---------- the OCR worker ----------
async function ocrNext(limit: unknown): Promise<Response> {
  const count=Math.max(1, Math.min(20, Number(limit) || 5));
  const claims=await pollOcr({
    async imageNext(){const {data,error}=await db.rpc('tg_operator_image_next',{p_limit:1}).abortSignal(AbortSignal.timeout(3000));if(error)throw error;return data??[];},
    async legacyNext(n){const {data,error}=await db.rpc('tg_ocr_next',{p_limit:n});if(error)throw error;return data??[];},
    schedule:scheduleOperatorWork,
  },count);
  return json({success:true,claims});
}

async function ocrDone(body: Record<string, unknown>): Promise<Response> {
  const id = String(body.claim_id ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ success: false, message: "bad claim" }, 400);
  const text = typeof body.text === "string" ? body.text.slice(0, 4000) : "";
  const result=await completeOcr({
    async isReceipt(claimId){const {data,error}=await db.from('telegram_claims').select('id').eq('id',claimId).maybeSingle();if(error)throw error;return !!data;},
    async legacyDone(claimId,value,ok){const {data,error}=await db.rpc('tg_ocr_done',{p_claim:claimId,p_text:value,p_ok:ok});if(error)throw error;return data;},
    async imageDone(claimId,value,ok){const {data,error}=await db.rpc('tg_operator_image_done',{p_id:claimId,p_text:value,p_ok:ok});if(error)throw error;return data===true;},
    schedule:scheduleOperatorWork,
  },id,text,body.ok===true);
  if(result.operator) return json({success:true,claim:result.data});
  const data=result.data;
  const b = { ...(data as Brief), kept: true } as Brief;
  await maybeReply(b);
  await drainReactions();
  await drainWarnings();
  await drainNotFound();
  await drainOutbox();
  return json({ success: true, claim: data });
}

// ---------- routing ----------
async function handle(req: Request): Promise<Response> {
  const url = new URL(req.url);
  if (req.method === "GET") {
    const claim = url.searchParams.get("photo");
    if (!claim) return json({ success: true, message: "PayTrace Telegram bot" });
    if (!(isOurs(req) || await isAdmin(req))) return json({ success: false, message: "not allowed" }, 401);
    return await photo(claim);
  }
  if (req.method !== "POST") return json({ success: false, message: "method not allowed" }, 405);
  let body: Record<string, unknown> = {};
  try {
    const text = await req.text();
    if (text.length > 200000) return json({ success: false, message: "payload too large" }, 413);
    body = JSON.parse(text || "{}");
  } catch {
    return json({ success: false, message: "invalid JSON" }, 400);
  }
  // Telegram's own call carries the secret header and never an action.
  const given = req.headers.get("x-telegram-bot-api-secret-token");
  if (given !== null) {
    if (!BOT_TOKEN || !safeEqual(given, await webhookSecret())) return json({ success: false, message: "wrong secret" }, 403);
    try { await onUpdate(body as { message?: TgMessage }); } catch (e) {
      if(e instanceof OperatorRetryError) return json({ok:false,retry:true},503);
      console.error("update failed", e instanceof Error ? e.name : "error");
    }
    return json({ ok: true });
  }
  const action = String(body.action ?? "");
  // The pg_cron tick: send what waits. Unauthenticated on purpose (like gateway/deliver): it can only send messages the
  // database already decided to send, sooner.
  if (action === "drain") {
    await drainReactions();
    await drainWarnings();
    await drainNotFound();
    return json({ success: true, sent: await drainOutbox() });
  }
  if (action === "ocr_next" || action === "ocr_done") {
    if (!isOurs(req)) return json({ success: false, message: "not allowed" }, 401);
    return action === "ocr_next" ? await ocrNext(body.limit) : await ocrDone(body);
  }
  if (action === "setup" || action === "status") {
    if (!(await isAdmin(req))) return json({ success: false, message: "admins only" }, 401);
    return action === "setup" ? await setup() : await status();
  }
  return json({ success: false, message: "unknown action" }, 404);
}

const DASHBOARD_ORIGIN = new URL(DASHBOARD_URL).origin;
const LEGACY_DASHBOARD_ORIGIN = "https://paytrace.ashkawser54.workers.dev";

Deno.serve(async (req) => {
  const cors = corsHeaders(req.headers.get("origin"), [DASHBOARD_ORIGIN, LEGACY_DASHBOARD_ORIGIN]);
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  const res = await handle(req);
  for (const [k, v] of Object.entries(cors)) res.headers.set(k, v);
  return res;
});
