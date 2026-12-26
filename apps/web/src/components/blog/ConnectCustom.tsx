"use client";

import { useState, useTransition } from "react";
import { Copy, Download } from "lucide-react";
import { LIVE_KITS, type LiveKit } from "@growth-os/shared";
import { connectCustomAction } from "@/app/(app)/blog/site-actions";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";
import { BrandChoice } from "./ConnectWebflow";

/**
 * A website someone built. Nothing is sent to it: it reads its posts with a key, which is shown once, here, together
 * with the files that do the reading.
 */
export function ConnectCustom({ start, brands, onClose, onDone }: { start: { brandId: string; address: string; kit?: LiveKit }; brands: { id: string; name: string }[]; onClose: () => void; onDone: (name: string) => void }) {
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();
  const [brandId, setBrandId] = useState(start.brandId);
  const [address, setAddress] = useState(start.address);
  const [kit, setKit] = useState<LiveKit>(start.kit ?? "php");
  const [made, setMade] = useState<{ key: string; name: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const connect = () =>
    startTransition(async () => {
      setError(null);
      const res = await connectCustomAction({ brandId, address, kit });
      if (res.ok) setMade(res.data);
      else setError(res.error.message);
    });
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(made!.key);
      notify("Key copied.", "success");
    } catch {
      notify("It could not be copied. Select the key and copy it yourself.", "error");
    }
  };

  const button = "min-h-[40px] text-xs";
  return (
    <Modal open onClose={() => (made ? onDone(made.name) : !isPending && onClose())} title="Connect your own website" size="lg">
      {!made ? (
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            connect();
          }}
        >
          <p className="text-sm text-muted-foreground">For a website built with code. It shows your approved posts by itself. If you are not sure what it is made with, ask whoever looks after it.</p>
          <BrandChoice brands={brands} value={brandId} onChange={setBrandId} />
          <label className="block space-y-1.5">
            <span className="label">Address of the blog page</span>
            <input className="input !text-sm" inputMode="url" autoCapitalize="none" maxLength={500} value={address} onChange={(e) => setAddress(e.target.value)} placeholder="example.com/blog" />
          </label>
          <div role="radiogroup" aria-label="What the website is made with" className="space-y-1.5">
            <span className="label">Made with</span>
            <div className="flex flex-wrap gap-2">
              {LIVE_KITS.map((k) => (
                <button key={k.id} type="button" role="radio" aria-checked={kit === k.id} onClick={() => setKit(k.id)} className={`rounded-xl border px-3.5 py-2 text-sm font-semibold text-foreground transition-colors ${kit === k.id ? "border-primary bg-[var(--fill-secondary)]" : "border-border hover:bg-[var(--fill-tertiary)]"}`}>
                  {k.name}
                </button>
              ))}
            </div>
          </div>
          {start.address && <p className="text-xs text-muted-foreground">This makes a new key. The old one stops working, so put the new one on the website.</p>}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" disabled={isPending} onClick={onClose} className={button}>Cancel</Button>
            <Button type="submit" loading={isPending} disabled={!address.trim()} className={button}>Make the key</Button>
          </div>
        </form>
      ) : (
        <div className="space-y-4">
          <div className="space-y-1.5">
            <span className="label">Your key</span>
            <div className="flex gap-2">
              <input readOnly aria-label="Your key" className="input min-w-0 flex-1 !text-xs font-mono" value={made.key} onFocus={(e) => e.target.select()} />
              <Button type="button" onClick={copy} className={button}><Copy className="h-4 w-4" />Copy</Button>
            </div>
            <p className="text-xs text-[var(--accent-orange)]">Copy it now. It is not shown again. If you lose it, make a new one.</p>
          </div>
          <ol className="list-decimal space-y-2 pl-5 text-sm text-muted-foreground">
            <li>Download the files and put them on your website. The file README.txt inside says where.</li>
            <li>Add the key where README.txt says.</li>
            <li>Open your blog page. In Channels you will see that the website has asked for its posts.</li>
          </ol>
          <a href={`/api/blog/kit?kit=${kit}`} download className={`btn-ghost inline-flex items-center gap-1.5 rounded-xl px-3.5 ${button}`}>
            <Download className="h-4 w-4" />Download the files
          </a>
          <div className="flex justify-end">
            <Button type="button" onClick={() => onDone(made.name)} className={button}>Done</Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
