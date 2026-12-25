// Guards against a function being re-created from an OLD copy and losing a line a later migration added.
// 2026-11-22: migration 124 rebuilt tg_claim_judge2 from 113's body instead of 114's and lost the one line that
// writes the bot's @username onto a matched transaction; 109 posts showed "Set name" for a day. Rule: re-create a
// function from its NEWEST definition. These checks read the newest migration that defines each guarded function.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

let passed = 0, failed = 0;
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { passed++; console.log(`  ok   ${name}`); } else { failed++; console.log(`  FAIL ${name}`, extra ?? ""); }
}

const dir = join(import.meta.dirname ?? ".", "..", "supabase", "migrations");
const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();

/** The body of `fn` in the NEWEST migration that defines it (from its create line to the closing `end $$;`). */
export function newestBody(fn: string, read: (file: string) => string = (f) => readFileSync(join(dir, f), "utf8")): { file: string; body: string } | null {
  const head = `create or replace function public.${fn}(`;
  for (const f of [...files].reverse()) {
    const text = read(f);
    const at = text.lastIndexOf(head);
    if (at < 0) continue;
    const end = text.indexOf("end $$;", at);
    return { file: f, body: text.slice(at, end < 0 ? undefined : end + 7) };
  }
  return null;
}

// What each guarded function must still contain, and why.
const MUST_KEEP: Record<string, { line: string; why: string }[]> = {
  tg_claim_judge2: [
    { line: "perform public.payment_name_from_claim(c.id);", why: "the bot's @username on a matched transaction (114)" },
    { line: "update public.payment_names n set name = public.tg_person_name(c.tg_user_id)", why: "a changed name follows on the person's transactions (114)" },
    { line: "else coalesce(v_kind, react_kind) end", why: "👍 / 👎 by state (124; a post with parts is left to tg_post_reaction since 136)" },
    { line: "nf_unsend_pending = case when nf_message_id is not null then true else nf_unsend_pending end", why: "the 'payment not received' reply is taken back once the post means a transaction (127)" },
    { line: "else (nf_trx is not null and react_kind = 'down' and reacted_at is null) end", why: "a pending 👎 of that reply survives a re-judge that still finds nothing (127)" },
    { line: "perform pg_advisory_xact_lock(hashtext('tg_pay:' || x::text));", why: "two judges of one transaction wait for each other (136)" },
    { line: "or exists (select 1 from public.payout_plan_items pi where pi.payment_id = pay.id and pi.live) then", why: "first poster never takes a transaction already queued for payout (136)" },
    { line: "if paid or coalesce(earlier.matched_how, '') = 'owner'", why: "first poster never takes a transaction already paid out or given by the owner (136)" },
    { line: "cross join lateral public.tg_find_payment(array[w.t]) fp", why: "one post claims every TrxID it shows (136)" },
    { line: "where fp.payment_id is not null and fp.how in ('exact', 'normalized')", why: "a part is never made from a one-character guess (136)" },
  ],
  payment_name_from_claim: [
    { line: "c.status in ('matched', 'paid', 'held')", why: "the bot names a transaction only for the post that holds it (136)" },
  ],
  resolve_payout: [
    { line: "v_checking", why: "the owner may decide while the wallet check runs (125)" },
    { line: "o.method = 'manual' and not p_sent", why: "undo of a by-hand payout (065)" },
  ],
  resolve_commission_pay: [
    { line: "v_checking", why: "the owner may decide while the wallet check runs (125)" },
    { line: "update public.commission_payouts set voided_at = now()", why: "undo of a by-hand commission payment voids its record (068)" },
  ],
  payout_refusal: [
    { line: "coalesce(p.payout_override, false) then", why: "the owner's not_ours override, scoped to that one reason (130)" },
  ],
  tg_trx_near: [
    { line: "from public.agent_entries e", why: "never 'payment not received' about money the agent list shows (137)" },
  ],
  agent_near_posts: [
    { line: "having count(distinct h.transaction_id) = 1", why: "a two-character misread is matched only when exactly one listed TrxID fits (137)" },
    { line: "between cl.sent_at - interval '6 hours' and cl.sent_at + interval '5 minutes'", why: "only a payment made shortly before the post (137)" },
  ],
  agent_act: [
    { line: "e.agent_number = o.wallet_number", why: "an order on a number with no phone is credited only by an entry of that very number (135)" },
    { line: "agent_fold", why: "screenshot misreads matched to the agent list (133)" },
  ],
  gw_find_wallet_for_site: [
    { line: "not phoneless", why: "a number with no phone is never in the 'any main number' fallback (135)" },
  ],
  tg_not_found_due: [
    { line: "and not public.tg_wallet_moved(d.id, w->>'number', prov, r.sent_at, now())) then continue; end if;", why: "'not received' only once every agent wallet in use has caught up past the post (139)" },
    { line: "if public.tg_trx_near(t) then continue; end if;", why: "silent near a real TrxID, the agent list included (127/137)" },
  ],
  payout_refusal_manual: [
    { line: "coalesce(p.payout_override, false) then", why: "the owner's not_ours override, scoped to that one reason (130)" },
  ],
};

for (const [fn, keeps] of Object.entries(MUST_KEEP)) {
  const found = newestBody(fn);
  check(`${fn} is defined in some migration`, found !== null);
  if (!found) continue;
  for (const k of keeps) check(`${fn} (${found.file}) still has: ${k.why}`, found.body.includes(k.line), `missing: ${k.line}`);
}

// The guard itself notices a loss: 124's copy of tg_claim_judge2 lacks the name line.
const old124 = newestBody("tg_claim_judge2", (f) => (f.startsWith("20261121_124") ? readFileSync(join(dir, f), "utf8") : ""));
check("the guard would have caught 124 (its tg_claim_judge2 has no name line)", old124 !== null && !old124.body.includes("payment_name_from_claim(c.id)"));

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
