/** The agent number a payment arrived at, on the Payout page (owner 2026-12-30). The database works it out
 *  (`agent_number(payments)`, migration 144: the agent transaction list first, else the wallet set up in the phone app);
 *  this file only turns it into filter choices and words. */

// A small copy of the wallet names, so this file runs in the tests without the "@/" path setup.
const NAMES: Record<string, string> = { bkash: "bKash", nagad: "Nagad", rocket: "Rocket", upay: "Upay" };

export interface AgentNumberRow {
  provider: string;
  number: string;
  phones: string[] | null;
  listed: boolean;
}

/** The filter's own value for "no number could be found". */
export const NO_AGENT = "none";

/** One filter value per wallet type and number: the same number can be a bKash AND a Nagad wallet. */
export function agentKey(provider: string, number: string): string {
  return `${provider}|${number}`;
}

export function readAgentKey(key: string): { provider: string; number: string } | null {
  const m = /^([a-z0-9_]+)\|(01[0-9]{9})$/.exec(key);
  return m ? { provider: m[1], number: m[2] } : null;
}

/** "bKash 01704241450 · Vivo V2120" or "· in the agent list" when no phone has it set up. */
export function agentLabel(r: AgentNumberRow): string {
  const phones = (r.phones ?? []).filter(Boolean);
  const where = phones.length ? phones.join(", ") : r.listed ? "agent list" : "";
  return `${NAMES[r.provider] ?? r.provider} ${r.number}${where ? ` · ${where}` : ""}`;
}

/** The choices of the "All agent numbers" filter, wallet type then number, and "Number not known" last. */
export function agentOptions(rows: AgentNumberRow[]): { value: string; label: string }[] {
  const seen = new Set<string>();
  const out: { value: string; label: string }[] = [];
  for (const r of [...rows].sort((a, b) => a.provider.localeCompare(b.provider) || a.number.localeCompare(b.number))) {
    if (!/^01[0-9]{9}$/.test(r.number)) continue;
    const key = agentKey(r.provider, r.number);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ value: key, label: agentLabel(r) });
  }
  out.push({ value: NO_AGENT, label: "Agent number not known" });
  return out;
}

/** The short line on a transaction: where the money arrived. */
export function arrivedLine(number: string | null | undefined): string {
  return number ? `to ${number}` : "agent number not known";
}
