// Which deposit numbers each website shows (migration 057). Pure: the page and the tests both use it.
//
// Only numbers on MAIN phones (wallet group "main", phone approved, number switched on) are candidates for a site's
// ordinary deposits. A partner phone's numbers (group = the partner's code) are never here: a partner's players reach
// them by the code the website sends. A site with no chosen number for a wallet type gets any main number, in turn,
// exactly as before, so the owner can switch over one site at a time — unless the site is STRICT (migration 111): then
// only ticked numbers may show, and a wallet type with no tick is refused.
// A number with NO phone (migration 135, device_id null) is shown ONLY by a site that ticked it: it is never part of the
// "any main number" fallback, so adding one changes no website until it is ticked.

/** Same figure as OFFLINE_AFTER_SEC in deviceHealth.ts (the page passes that one in; this is only the default, kept
 *  here so this file has no runtime imports and the tests can load it). */
export const DEFAULT_OFFLINE_AFTER_SEC = 90;

export interface NumberDevice {
  id: string;
  name: string;
  status: string;
  last_seen_at: string | null;
  default_group?: string | null;
}

export interface NumberWallet {
  id: string;
  /** null = a number no phone reads (135). */
  device_id: string | null;
  provider: string;
  wallet_number: string;
  method: "send_money" | "cash_out" | string;
  enabled: boolean;
  wallet_group: string | null;
}

export interface SiteAssignment {
  api_key_id: string;
  wallet_id: string;
  enabled: boolean;
}

export interface MainNumber {
  id: string;
  /** null = no phone reads this number. */
  deviceId: string | null;
  deviceName: string;
  provider: string;
  method: string;
  number: string;
  online: boolean;
  /** true = no phone reads it: shown only where ticked, credited by the agent list or by hand. */
  phoneless: boolean;
}

export const NO_PHONE = "No phone";

const PROVIDER_ORDER = ["bkash", "nagad", "rocket", "upay"];
const PROVIDER_NAME: Record<string, string> = { bkash: "bKash", nagad: "Nagad", rocket: "Rocket", upay: "Upay" };

export const methodLabel = (m: string): string => (m === "cash_out" ? "Cash Out (agent)" : m === "send_money" ? "Send Money" : m);
export const providerLabel = (p: string): string => PROVIDER_NAME[p] ?? p;

export function isOnline(lastSeen: string | null | undefined, now: number, offlineAfterSec = DEFAULT_OFFLINE_AFTER_SEC): boolean {
  if (!lastSeen) return false;
  const t = new Date(lastSeen).getTime();
  return Number.isFinite(t) && now - t < offlineAfterSec * 1000;
}

/** Every number a site could be given: main group, approved phone, switched on. Sorted by wallet, method, phone. */
export function mainNumbers(wallets: NumberWallet[], devices: NumberDevice[], now: number, offlineAfterSec = DEFAULT_OFFLINE_AFTER_SEC): MainNumber[] {
  const byId = new Map(devices.map((d) => [d.id, d]));
  const out: MainNumber[] = [];
  for (const w of wallets) {
    if (w.device_id === null) {
      if (w.enabled && (w.wallet_group ?? "main") === "main") {
        out.push({ id: w.id, deviceId: null, deviceName: NO_PHONE, provider: w.provider, method: w.method, number: w.wallet_number, online: false, phoneless: true });
      }
      continue;
    }
    const d = byId.get(w.device_id);
    if (!d || d.status !== "approved" || !w.enabled || (w.wallet_group ?? "main") !== "main") continue;
    out.push({ id: w.id, deviceId: d.id, deviceName: d.name || "Unnamed phone", provider: w.provider, method: w.method, number: w.wallet_number, online: isOnline(d.last_seen_at, now, offlineAfterSec), phoneless: false });
  }
  const rank = (p: string) => { const i = PROVIDER_ORDER.indexOf(p); return i < 0 ? 99 : i; };
  return out.sort((a, b) => rank(a.provider) - rank(b.provider) || a.method.localeCompare(b.method) || a.deviceName.localeCompare(b.deviceName) || a.number.localeCompare(b.number));
}

export function isChosen(assignments: SiteAssignment[], keyId: string, walletId: string): boolean {
  return assignments.some((a) => a.api_key_id === keyId && a.wallet_id === walletId && a.enabled);
}

export interface PlanEntry {
  provider: string;
  method: string;
  /** The numbers this site will be given for this wallet type, in rotation. */
  numbers: MainNumber[];
  /** true = the site chose nothing for this wallet type, so any main number may show. */
  fallback: boolean;
  /** true = nothing can be shown for this wallet type, so deposits of this type are refused: the site is strict and
   *  ticked nothing, or the only numbers of this type have no phone and are not ticked for this site. */
  refused: boolean;
  /** true = refused because the only numbers of this type have no phone (never in the fallback) and none is ticked. */
  phonelessOnly: boolean;
}

/** For one site: what each wallet type will show. One entry per wallet type that has at least one main number. */
export function sitePlan(keyId: string, numbers: MainNumber[], assignments: SiteAssignment[], strict = false): PlanEntry[] {
  const kinds = new Map<string, MainNumber[]>();
  for (const n of numbers) {
    const k = `${n.provider}|${n.method}`;
    const list = kinds.get(k);
    if (list) list.push(n);
    else kinds.set(k, [n]);
  }
  const out: PlanEntry[] = [];
  for (const [, all] of kinds) {
    const chosen = all.filter((n) => isChosen(assignments, keyId, n.id));
    const none = chosen.length === 0;
    const phones = all.filter((n) => !n.phoneless);
    const pool = none ? (strict ? [] : phones) : chosen;
    out.push({
      provider: all[0].provider, method: all[0].method, numbers: pool,
      fallback: none && !strict && pool.length > 0, refused: pool.length === 0, phonelessOnly: none && !strict && phones.length === 0,
    });
  }
  return out;
}

/** "bKash · Cash Out (agent): 01711111111, 01722222222 (in turn)" or "...: not chosen, any main number may show". */
export function planLine(e: PlanEntry): string {
  const head = `${providerLabel(e.provider)} · ${methodLabel(e.method)}`;
  if (e.refused && e.phonelessOnly) return `${head}: only numbers with no phone, and none is ticked for this site, so its ${providerLabel(e.provider)} deposits are REFUSED`;
  if (e.refused) return `${head}: no number ticked, so this site's ${providerLabel(e.provider)} deposits are REFUSED (only ticked numbers may show)`;
  if (e.fallback) return `${head}: not chosen, any main number may show (${e.numbers.map((n) => n.number).join(", ")})`;
  const list = e.numbers.map((n) => (n.phoneless ? `${n.number} (no phone)` : n.number)).join(", ");
  return `${head}: ${list}${e.numbers.length > 1 ? " (in turn)" : ""}`;
}

/** How many wallet types a site has left unchosen. */
export const unchosenCount = (plan: PlanEntry[]): number => plan.filter((e) => e.fallback).length;
/** How many wallet types a strict site refuses (nothing ticked). */
export const refusedCount = (plan: PlanEntry[]): number => plan.filter((e) => e.refused).length;
/** The switch's own words. */
export const STRICT_WORDS = {
  label: "Only ticked numbers may show on this site",
  on: "Only the numbers ticked for this site are shown. A wallet type with no tick is refused on this site.",
  off: "A wallet type with no tick is given any main number, in turn (so a new site works before anything is ticked).",
};

/** Numbers with no phone (135), switched on or off, for the page that manages them. */
export function phonelessNumbers(wallets: NumberWallet[]): NumberWallet[] {
  const rank = (p: string) => { const i = PROVIDER_ORDER.indexOf(p); return i < 0 ? 99 : i; };
  return wallets.filter((w) => w.device_id === null).sort((a, b) => rank(a.provider) - rank(b.provider) || a.wallet_number.localeCompare(b.wallet_number));
}

/** What a number with no phone means, said once on the page. */
export const PHONELESS_WORDS = {
  title: "Numbers with no phone",
  intro:
    "A number no PayTrace phone reads. It shows only on the websites you tick it for below, never on any other site, and takes its turn with the other ticked numbers.",
  credit:
    "No phone sees its SMS, so a deposit to it is credited only when the agent transaction list shows that exact number received that TrxID and amount, or when you credit it yourself on Review.",
};
