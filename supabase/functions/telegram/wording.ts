// What the bot writes back in the group, and when. Pure, no I/O, unit tested (tests/telegram.test.ts).
//
// The bot's ordinary word is a thumbs-up REACTION on a matched post (sent by index.ts, not here). TEXT replies follow the
// owner's reply mode (telegram_settings.reply_mode), OFF by default (owner 2026-11-20: no match = no reaction, no reply):
// problems = only when something needs the poster (TrxID unreadable, transaction held, already submitted); all = also a
// short "received" on every match. Replies are Bengali only. "Received" never says "found" or "verified" (the 2026-11-04 lesson: পাওয়া গেছে reads as
// proven), because a match only means PayTrace holds that TrxID; paying out is a separate, human step.

export type ReplyMode = "off" | "problems" | "all";
export type ClaimStatus = "new" | "unmatched" | "matched" | "paid" | "held" | "duplicate" | "conflict" | "review" | "ignored";

export interface ReplyInput {
  status: ClaimStatus;
  kind: "photo" | "text";
  ocrStatus: "none" | "pending" | "done" | "failed";
  trx?: string | null;
  amount?: number | null;
  mode: ReplyMode;
}

const taka = (n: number) => "৳" + Number(n).toLocaleString("bn-BD", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const clean = (s: unknown, max = 20) => String(s ?? "").replace(/[^A-Za-z0-9]/g, "").toUpperCase().slice(0, max);

/** The reply to send for a claim in this state, or null for silence. A photo whose OCR has not run yet is never answered
 *  (the answer comes after the read); a conflict is answered neutrally (the group is public). */
export function replyFor(i: ReplyInput): { kind: string; text: string } | null {
  if (i.mode === "off") return null;
  const trx = clean(i.trx);
  switch (i.status) {
    case "new":
      return null;
    case "matched":
      if (i.mode !== "all") return null;
      return { kind: "received", text: `✅ TrxID ${trx} জমা হয়েছে${i.amount != null ? ` (${taka(i.amount)})` : ""}। প্রসেস করা হবে।` };
    case "held":
      return { kind: "held", text: `⏳ TrxID ${trx} যাচাই করা হচ্ছে। একটু অপেক্ষা করুন।` };
    case "unmatched":
      // A photo is asked for the TrxID as text only once its OCR is finished (or has given up).
      if (i.kind === "photo" && i.ocrStatus === "pending") return null;
      return { kind: "ask_trx", text: "❓ TrxID পড়া যায়নি। অনুগ্রহ করে TrxID-টি লিখে রিপ্লাই দিন।" };
    case "duplicate":
      return { kind: "duplicate", text: `ℹ️ TrxID ${trx} আগেই জমা দেওয়া হয়েছে।` };
    case "conflict":
      return { kind: "conflict", text: `⚠️ TrxID ${trx} আগেই জমা হয়েছে; অ্যাডমিন দেখবেন।` };
    case "paid":
    case "review":
    case "ignored":
      return null;
  }
}

/** What the bot says when a person opens a private chat with it (migration 119): the one way Telegram lets a bot
 *  message a person privately is after that person wrote to it first, so this confirms what they get for it. `first`
 *  = the first private message from this person; later ones get a shorter line. Never a number, never an amount. */
export function welcomeText(first: boolean): string {
  if (first) {
    return "✅ ধন্যবাদ! এখন থেকে আপনার পেমেন্ট পাঠানো হলে খবরটি এখানে ব্যক্তিগতভাবে পাবেন।";
  }
  return "ℹ️ এই চ্যাটে শুধু পেমেন্টের খবর আসে। TrxID বা স্ক্রিনশট গ্রুপে পোস্ট করুন।";
}

/** The bot's answer to "/owner <code>" in a private chat (migration 121): the owner pairs their own chat with a one-time
 *  code from the dashboard, and from then on gets a copy of every private notice. Never repeats the code. */
export function ownerClaimText(why: "claimed" | "wrong" | "expired" | "no_code"): string {
  switch (why) {
    case "claimed":
      return "✅ এই চ্যাটটি এখন মালিকের। প্রতিটি ব্যক্তিগত পেমেন্ট নোটিশের একটি কপি এখানে আসবে।";
    case "expired":
      return "⌛ কোডটির মেয়াদ শেষ। ড্যাশবোর্ডে নতুন কোড নিন।";
    default:
      return "❌ কোডটি মেলেনি। ড্যাশবোর্ডের কোডটি আবার দেখুন।";
  }
}

/** Migration 124 (owner 2026-11-21: "reply to the second person, give a thumbs down and tell him to remove it; name
 *  them"). Under a post whose TrxID another person posted first: who posted it first, and please delete this post if it
 *  is not yours. `swapped`: the owner decided the OTHER way, so this (earlier) post is the wrong one and the transaction
 *  is confirmed as that person's. The name is a Telegram @username or display name: cleaned, never markup. */
export function conflictWarnText(i: { trx: string | null | undefined; firstWho: string | null | undefined; swapped: boolean }): string {
  const trx = clean(i.trx);
  const who = String(i.firstWho ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 40) || "অন্য একজন";
  if (i.swapped) {
    return `👎 TrxID ${trx} ${who}-এর লেনদেন বলে নিশ্চিত হয়েছে। অনুগ্রহ করে এই পোস্টটি মুছে ফেলুন।`;
  }
  return `👎 TrxID ${trx} আগেই ${who} জমা দিয়েছেন। এটি আপনার লেনদেন না হলে এই পোস্টটি মুছে ফেলুন।`;
}

/** Presentation-only localization of legacy bilingual payment notices; identifiers and amounts are preserved. */
export function banglaNotice(text:string):string {
  const hasBengaliPayment=text.includes('পেমেন্ট পাঠানো হয়েছে');
  return text.split('\n').filter(line=>!(hasBengaliPayment && /^(?:Paid: Tk |Your payment was sent: Tk )/.test(line)))
    .map(line=>/[\u0980-\u09ff]/.test(line)?line.replace(/ \/ (?:sent privately to |sent in the GROUP to |NOT sent to ).*$/,':'):line)
    .join('\n').replace(/\bTk (?=\d)/g,'৳');
}
