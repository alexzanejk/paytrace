import { useState } from "react";
import { ShieldCheck } from "lucide-react";
import { sb } from "@/lib/supabase";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

/** A payment ignored as "not one of this phone's wallets" (owner 2026-12-16, after asking why 76HHQYMR was ignored):
 *  the owner can mark THIS ONE eligible for the Payout page specifically. Nothing else about it changes — it stays
 *  ignored, out of totals, commission and the ledger, and the database refuses the override for any other reason
 *  (a fake-SMS hold cannot be bypassed this way). */
export function PayoutOverride({
  paymentId, on, note, onChanged,
}: { paymentId: string; on: boolean; note: string | null | undefined; onChanged: () => void }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");

  async function save(turnOn: boolean, reason: string | null) {
    setBusy(true); setProblem("");
    const { error } = await sb.rpc("set_payout_override", { p_payment: paymentId, p_on: turnOn, p_note: reason });
    setBusy(false);
    if (error) { setProblem(error.message); return; }
    setEditing(false);
    setText("");
    onChanged();
  }

  if (on) {
    return (
      <div className="rounded-lg border border-status-ok/40 bg-status-ok/10 p-3 text-xs">
        <p className="flex items-center gap-1.5 font-medium text-status-ok">
          <ShieldCheck className="h-3.5 w-3.5" aria-hidden /> Allowed for payout, even though it is ignored as not this phone's wallet
        </p>
        {note ? <p className="mt-1 text-muted-foreground">Your note: {note}</p> : null}
        <p className="mt-1 text-muted-foreground">It still stays ignored everywhere else — not in totals, commission or the ledger.</p>
        <Button size="sm" variant="outline" className="mt-2 h-7" disabled={busy} onClick={() => save(false, null)}>
          Take back (ignore it for payout too)
        </Button>
        {problem ? <p className="mt-1 text-status-bad">{problem}</p> : null}
      </div>
    );
  }
  return (
    <div className="rounded-lg border border-dashed border-input p-3 text-xs">
      <p className="font-medium">Ignored: not one of this phone's wallets</p>
      <p className="mt-1 text-muted-foreground">
        PayTrace could not tell this is really your money (the SIM it arrived on has no wallet of this kind saved in the
        app). If you know it is yours, you can allow it for the Payout page only — nothing else about it changes.
      </p>
      {editing ? (
        <div className="mt-2 space-y-2">
          <Textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Why is this really yours?"
            aria-label="Why this payment is really yours"
            className="h-16 text-xs"
            maxLength={300}
            autoFocus
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" className="h-7" disabled={busy || !text.trim()} onClick={() => save(true, text)}>Allow for payout</Button>
            <Button size="sm" variant="ghost" className="h-7" disabled={busy} onClick={() => { setEditing(false); setText(""); setProblem(""); }}>Back</Button>
          </div>
          {problem ? <p className="text-status-bad">{problem}</p> : null}
        </div>
      ) : (
        <Button size="sm" variant="outline" className="mt-2 h-7" onClick={() => setEditing(true)}>Allow for payout anyway</Button>
      )}
    </div>
  );
}
