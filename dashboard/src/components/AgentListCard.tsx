import { useEffect, useState } from "react";
import { ListChecks } from "lucide-react";
import { sb } from "@/lib/supabase";
import { tk, when } from "@/lib/format";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

type Status = {
  state: { phase?: string } | null;
  last_ok_at: string | null;
  last_error: string | null;
  last_error_at: string | null;
  entries: number;
  newest: string | null;
  made_7d: number;
  released_7d: number;
  reversed: { trx_id: string | null; amount: number | null; provider: string | null; status: string | null; deleted: boolean; at: string }[];
};

/** Settings: how the copy of the agent transaction list stands (migration 132, function agent-sync). */
export function AgentListCard() {
  const [s, setS] = useState<Status | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    const load = () =>
      sb.rpc("agent_api_status").then(({ data, error }) => {
        if (!live) return;
        if (error) setErr(error.message);
        else { setErr(null); setS(data as Status | null); }
      });
    load();
    const t = setInterval(load, 30_000);
    return () => { live = false; clearInterval(t); };
  }, []);

  const working = s?.last_ok_at && !s.last_error;
  return (
    <Card>
      <CardHeader>
        <div className="flex items-center gap-2">
          <ListChecks className="h-5 w-5 text-primary" aria-hidden />
          <CardTitle>Agent transaction list</CardTitle>
        </div>
        <CardDescription>
          Read every minute. A bKash or Nagad Cash Out found there counts as real: a held payment is released, a deposit
          or Telegram post whose SMS never came is paid like an SMS one. Nothing is ever paid twice.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        {err ? <p className="text-status-bad">Could not read the status: {err}</p> : null}
        {!s ? (
          <p className="text-muted-foreground">Loading…</p>
        ) : (
          <>
            <p className={working ? "text-status-ok" : s.last_error ? "text-status-warn" : "text-muted-foreground"}>
              {working
                ? `Working. Last read ${when(s.last_ok_at)}${s.state?.phase === "snapshot" ? " (still reading the whole list)" : ""}.`
                : s.last_error
                  ? `Not reading: ${s.last_error} (${when(s.last_error_at)}).`
                  : "Not started yet."}
            </p>
            <p className="text-muted-foreground">
              {s.entries.toLocaleString("en-US")} entries copied · newest {when(s.newest)} · last 7 days: {s.made_7d} payments
              made from the list, {s.released_7d} held payments released
            </p>
            {s.reversed.length ? (
              <div className="rounded-md border border-status-warn/40 bg-status-warn/10 p-2">
                <p className="font-medium text-status-warn">Used as real, then reversed or removed in the list (check these yourself):</p>
                <ul className="mt-1 space-y-0.5">
                  {s.reversed.map((r, i) => (
                    <li key={i}>
                      {r.provider === "nagad" ? "Nagad" : "bKash"} {r.trx_id ?? "?"} · {tk(r.amount)} ·{" "}
                      {r.deleted ? "removed" : (r.status ?? "?")} · {when(r.at)}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </>
        )}
      </CardContent>
    </Card>
  );
}
