"use client";

import { useState } from "react";
import { Trash2 } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import type { BrandFact } from "@growth-os/db";
import { deleteBrandFactAction, saveBrandFactAction } from "./actions";

/** The numbers and claims the AI is allowed to quote for this brand. */
export function ApprovedFacts({ brandId, initial }: { brandId: string; initial: BrandFact[] }) {
  const [facts, setFacts] = useState(initial);
  const [statement, setStatement] = useState("");
  const [source, setSource] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res = await saveBrandFactAction(brandId, null, statement, source, true);
    setBusy(false);
    if (res.error || !res.data) setError(res.error ?? "Could not add the fact.");
    else {
      setFacts((f) => [...f, res.data!]);
      setStatement("");
      setSource("");
    }
  }

  async function remove(id: string) {
    setBusy(true);
    setError(null);
    const res = await deleteBrandFactAction(brandId, id);
    setBusy(false);
    if (res.error) setError(res.error);
    else setFacts((f) => f.filter((x) => x.id !== id));
  }

  return (
    <Card className="space-y-4">
      <div>
        <h2 className="text-base font-semibold text-foreground">Approved facts</h2>
        <p className="text-xs text-muted-foreground">Numbers and claims the AI may quote in your posts. Add only what you can back up.</p>
      </div>

      {error && (
        <p role="alert" className="panel !p-3 !bg-destructive/10 text-xs text-destructive">
          {error}
        </p>
      )}

      {facts.length === 0 ? (
        <p className="text-xs text-muted-foreground">No facts yet.</p>
      ) : (
        <ul className="space-y-2">
          {facts.map((f) => (
            <li key={f.id} className="panel flex items-start justify-between gap-3 !p-3 text-xs">
              <span className="min-w-0 flex-1">
                <span className="block text-sm text-foreground">{f.statement}</span>
                {f.source && <span className="block text-muted-foreground">Source: {f.source}</span>}
              </span>
              <button type="button" onClick={() => remove(f.id)} disabled={busy} aria-label={`Remove the fact: ${f.statement}`} className="rounded-lg p-1.5 text-muted-foreground hover:text-destructive disabled:opacity-40">
                <Trash2 className="h-4 w-4" />
              </button>
            </li>
          ))}
        </ul>
      )}

      <form onSubmit={add} className="flex flex-col gap-2 sm:flex-row">
        <input aria-label="Fact" required minLength={3} maxLength={500} value={statement} onChange={(e) => setStatement(e.target.value)} placeholder="The fact, in one sentence" className="input flex-[2] text-xs" />
        <input aria-label="Where it comes from" maxLength={300} value={source} onChange={(e) => setSource(e.target.value)} placeholder="Where it comes from (optional)" className="input flex-1 text-xs" />
        <Button type="submit" loading={busy} className="text-xs">
          Add fact
        </Button>
      </form>
    </Card>
  );
}
