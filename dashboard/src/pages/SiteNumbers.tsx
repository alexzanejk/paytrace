import { useState, type FormEvent } from "react";
import { OFFLINE_AFTER_SEC } from "@/lib/deviceHealth";
import { must, sb } from "@/lib/supabase";
import { useQuery } from "@/hooks/useQuery";
import { Screen } from "@/components/Screen";
import { PageHeader } from "@/components/PageHeader";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { normalizeBdNumber } from "@/lib/walletNumbers";
import { EmptyRow } from "@/components/Empty";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  mainNumbers, methodLabel, planLine, providerLabel, sitePlan, isChosen, unchosenCount, refusedCount, STRICT_WORDS,
  phonelessNumbers, PHONELESS_WORDS, NO_PHONE,
  type MainNumber, type NumberDevice, type NumberWallet, type SiteAssignment,
} from "@/lib/siteNumbers";

interface SiteRow { id: string; name: string; strict_numbers?: boolean }

/** Which deposit numbers each website shows: every number on a main phone down the side, a tick per website.
 *  A website with no tick for a wallet type is given any main number, in turn, as before. */
export function SiteNumbers() {
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState("");

  const { data, error, loading, refresh } = useQuery(
    async () => {
      const [sites, devices, wallets, assignments] = await Promise.all([
        sb.from("api_keys").select("id,name,strict_numbers").is("revoked_at", null).order("name"),
        sb.from("devices").select("id,name,status,last_seen_at,default_group"),
        sb.from("device_wallets").select("id,device_id,provider,wallet_number,method,enabled,wallet_group"),
        sb.from("site_wallets").select("api_key_id,wallet_id,enabled"),
      ]);
      return {
        sites: must(sites) as SiteRow[],
        devices: must(devices) as NumberDevice[],
        wallets: must(wallets) as NumberWallet[],
        assignments: must(assignments) as SiteAssignment[],
      };
    },
    [],
    { refreshMs: 30000 },
  );

  const now = Date.now();
  const sites = data?.sites ?? [];
  const numbers: MainNumber[] = data ? mainNumbers(data.wallets, data.devices, now, OFFLINE_AFTER_SEC) : [];
  const assignments = data?.assignments ?? [];
  const phoneless = data ? phonelessNumbers(data.wallets) : [];
  const partnerPhones = (data?.devices ?? []).filter((d) => d.status === "approved" && (d.default_group ?? "main") !== "main");

  async function setStrict(site: SiteRow, on: boolean) {
    setBusy(`strict:${site.id}`);
    setNote("");
    const { error: err } = await sb.rpc("set_key_strict_numbers", { p_id: site.id, p_on: on });
    setBusy(null);
    if (err) setNote(err.message);
    else setNote(on ? `${site.name}: only ticked numbers may show now.` : `${site.name}: a wallet type with no tick is given any main number again.`);
    refresh();
  }

  async function toggle(site: SiteRow, n: MainNumber, on: boolean) {
    const key = `${site.id}:${n.id}`;
    setBusy(key);
    setNote("");
    const { error: err } = await sb.rpc("set_site_wallet", { p_key: site.id, p_wallet: n.id, p_on: on });
    setBusy(null);
    if (err) setNote(err.message);
    else setNote(on ? `${site.name} now shows ${n.number} for ${providerLabel(n.provider)} ${methodLabel(n.method)}.` : `${n.number} removed from ${site.name}.`);
    refresh();
  }

  return (
    <Screen loading={loading} error={error} hasData={!!data}>
      <PageHeader
        title="Numbers by site"
        description="Tick the deposit numbers each website may show its customers."
        help={<><p>Numbers on your MAIN phones are listed, and numbers with no phone (added below).</p><p>A website with no tick for a wallet type is given any main PHONE number, in turn. A number with no phone shows only where it is ticked.</p></>}
      />

      <Card className="mb-4 p-4 text-sm text-muted-foreground">
        <p>
          <span className="font-medium text-foreground">How a number is picked.</span> When a website creates a deposit, PayTrace looks at the ticked numbers for that wallet type (for example Nagad Cash Out) and gives the customer one of them: a number on an online phone first, then the one handed out longest ago. Partner phones are not here: a partner's players get the partner's own numbers through the code the website sends.
          {partnerPhones.length ? ` Partner phones now: ${partnerPhones.map((d) => `${d.name || "Unnamed"} (${d.default_group})`).join(", ")}.` : ""}
        </p>
      </Card>

      <Card className="overflow-x-auto p-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Number</TableHead>
              <TableHead>Phone</TableHead>
              {sites.map((s) => <TableHead key={s.id} className="text-center">{s.name}</TableHead>)}
            </TableRow>
          </TableHeader>
          <TableBody>
            {numbers.length === 0 ? (
              <EmptyRow cols={2 + sites.length} text="No numbers yet. Add them on the Phones page under Deposit numbers, or below as a number with no phone." />
            ) : (
              numbers.map((n) => (
                <TableRow key={n.id}>
                  <TableCell>
                    <div className="font-mono text-sm">{n.number}</div>
                    <div className="text-xs text-muted-foreground">{providerLabel(n.provider)} · {methodLabel(n.method)}</div>
                  </TableCell>
                  <TableCell>
                    {n.phoneless ? <Badge tone="warn">{NO_PHONE}</Badge> : (
                      <>
                        <div className="text-sm">{n.deviceName}</div>
                        <Badge tone={n.online ? "ok" : "bad"}>{n.online ? "Online" : "Offline"}</Badge>
                      </>
                    )}
                  </TableCell>
                  {sites.map((s) => {
                    const on = isChosen(assignments, s.id, n.id);
                    const key = `${s.id}:${n.id}`;
                    return (
                      <TableCell key={s.id} className="text-center">
                        <input
                          type="checkbox"
                          className="h-5 w-5 cursor-pointer accent-primary"
                          checked={on}
                          disabled={busy !== null}
                          onChange={(e) => void toggle(s, n, e.target.checked)}
                          aria-label={`${s.name} shows ${n.number} (${providerLabel(n.provider)} ${methodLabel(n.method)})`}
                        />
                        {busy === key ? <span className="block text-[10px] text-muted-foreground">saving…</span> : null}
                      </TableCell>
                    );
                  })}
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </Card>
      {note ? <p className="mt-2 text-sm text-muted-foreground">{note}</p> : null}

      <PhonelessCard numbers={phoneless} onChanged={refresh} />

      <h2 className="mb-2 mt-6 text-base font-semibold">What each website shows right now</h2>
      <div className="grid gap-3 md:grid-cols-2">
        {sites.map((s) => {
          const strict = s.strict_numbers === true;
          const plan = sitePlan(s.id, numbers, assignments, strict);
          const open = unchosenCount(plan);
          const refused = refusedCount(plan);
          return (
            <Card key={s.id} className="p-4">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-semibold">{s.name}</h3>
                {plan.length === 0 ? <Badge tone="bad">No numbers at all</Badge> : refused ? <Badge tone="bad">{refused} wallet type{refused === 1 ? "" : "s"} refused</Badge> : open ? <Badge tone="warn">{open} not chosen</Badge> : <Badge tone="ok">All chosen</Badge>}
              </div>
              <label className="mb-2 flex items-start justify-between gap-3 rounded-md border border-border p-2">
                <span className="min-w-0 text-sm">
                  {STRICT_WORDS.label}
                  <span className="block text-xs text-muted-foreground">{strict ? STRICT_WORDS.on : STRICT_WORDS.off}</span>
                </span>
                <Switch checked={strict} disabled={busy === `strict:${s.id}`} aria-label={`${STRICT_WORDS.label} (${s.name})`} onCheckedChange={(on) => void setStrict(s, on)} />
              </label>
              {plan.length === 0 ? (
                <p className="text-sm text-muted-foreground">No main phone has a number yet, so this site's deposits are refused.</p>
              ) : (
                <ul className="grid gap-1 text-sm">
                  {plan.map((e) => (
                    <li key={`${e.provider}|${e.method}`} className={e.refused ? "text-status-bad" : e.fallback ? "text-status-warn" : ""}>{planLine(e)}</li>
                  ))}
                </ul>
              )}
            </Card>
          );
        })}
      </div>
    </Screen>
  );
}

const PHONELESS_PROVIDERS = ["bkash", "nagad", "rocket", "upay"] as const;
const SELECT = "h-10 rounded-lg border border-input bg-card px-3 text-sm";

/** Numbers no phone reads (migration 135): add one, switch one on or off. Ticking it for a site is done in the table
 *  above, like any other number. */
function PhonelessCard({ numbers, onChanged }: { numbers: NumberWallet[]; onChanged: () => void }) {
  const [provider, setProvider] = useState<string>("bkash");
  const [method, setMethod] = useState<string>("cash_out");
  const [number, setNumber] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState("");

  async function save(id: string | null, p: string, n: string, m: string, enabled: boolean) {
    setBusy(id ?? "new");
    setMsg("");
    const { error } = await sb.rpc("set_phoneless_wallet", { p_id: id, p_provider: p, p_number: n, p_method: m, p_enabled: enabled });
    setBusy(null);
    if (error) { setMsg(error.message); return false; }
    onChanged();
    return true;
  }

  async function add(e: FormEvent) {
    e.preventDefault();
    const n = normalizeBdNumber(number);
    if (!n) { setMsg("Type an 11-digit number starting 01 (for example 01711111111)."); return; }
    if (await save(null, provider, n, method, true)) {
      setNumber("");
      setMsg(`${n} added. Tick it in the table above for the websites that should show it.`);
    }
  }

  return (
    <Card className="mt-4 p-4">
      <h2 className="text-base font-semibold">{PHONELESS_WORDS.title}</h2>
      <p className="mt-1 text-sm text-muted-foreground">{PHONELESS_WORDS.intro}</p>
      <p className="mt-1 text-sm text-status-warn">{PHONELESS_WORDS.credit}</p>
      {numbers.length ? (
        <ul className="mt-3 grid gap-2">
          {numbers.map((w) => (
            <li key={w.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border p-2">
              <span className="min-w-0">
                <span className="font-mono text-sm">{w.wallet_number}</span>
                <span className="block text-xs text-muted-foreground">{providerLabel(w.provider)} · {methodLabel(w.method)}{w.enabled ? "" : " · switched off (shows nowhere)"}</span>
              </span>
              <Switch
                checked={w.enabled}
                disabled={busy !== null}
                aria-label={`${w.wallet_number} may show on ticked websites`}
                onCheckedChange={(on) => void save(w.id, w.provider, w.wallet_number, w.method, on)}
              />
            </li>
          ))}
        </ul>
      ) : null}
      <form onSubmit={(e) => void add(e)} className="mt-3 grid gap-2 sm:grid-cols-[auto_auto_minmax(0,1fr)_auto]">
        <select className={SELECT} value={provider} onChange={(e) => setProvider(e.target.value)} aria-label="Wallet">
          {PHONELESS_PROVIDERS.map((p) => <option key={p} value={p}>{providerLabel(p)}</option>)}
        </select>
        <select className={SELECT} value={method} onChange={(e) => setMethod(e.target.value)} aria-label="How the customer pays">
          <option value="cash_out">Cash Out (agent)</option>
          <option value="send_money">Send Money</option>
        </select>
        <Input value={number} onChange={(e) => setNumber(e.target.value)} inputMode="tel" placeholder="01XXXXXXXXX" aria-label="Number" />
        <Button type="submit" disabled={busy !== null || !number.trim()}>{busy === "new" ? "Adding…" : "Add number"}</Button>
      </form>
      {msg ? <p className="mt-2 text-sm text-muted-foreground">{msg}</p> : null}
    </Card>
  );
}
