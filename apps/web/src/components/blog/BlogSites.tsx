"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, ExternalLink, Globe, KeyRound, Plus, RotateCw, Trash2 } from "lucide-react";
import { formatDistanceToNowStrict } from "date-fns";
import { SITE_KINDS, type LiveKit, type SiteKind } from "@growth-os/shared";
import type { BlogSite } from "@growth-os/db";
import { connectSiteAction, disconnectSiteAction, findSiteAction } from "@/app/(app)/blog/site-actions";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { EmptyState } from "@/components/ui/EmptyState";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";
import { BrandChoice, ConnectWebflow } from "./ConnectWebflow";
import { ConnectCustom } from "./ConnectCustom";

type Site = Pick<BlogSite, "id" | "brand_id" | "kind" | "name" | "url" | "account_name" | "status" | "settings" | "last_read_at">;
interface BlogSitesProps {
  sites: Site[];
  brands: { id: string; name: string }[];
  activeBrandId?: string;
  canManage: boolean;
}

/** The websites blog posts can be sent to. */
export function BlogSites({ sites, brands, activeBrandId, canManage }: BlogSitesProps) {
  const router = useRouter();
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();
  const [connecting, setConnecting] = useState<{ kind: SiteKind; brandId: string; address: string; kit?: LiveKit } | null>(null);
  const [leaving, setLeaving] = useState<Site | null>(null);
  const section = useRef<HTMLElement>(null);
  // "5 minutes ago" differs between the server and the browser, so it is only written in the browser.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  // The page arrives in pieces, so the browser has looked for "#websites" before it was there.
  useEffect(() => {
    if (window.location.hash === "#websites") section.current?.scrollIntoView();
  }, []);
  const Connect = connecting?.kind === "webflow" ? ConnectWebflow : connecting?.kind === "custom" ? ConnectCustom : ConnectWordPress;
  const shown = sites.filter((s) => s.status !== "disconnected");

  const disconnect = (site: Site) =>
    startTransition(async () => {
      const res = await disconnectSiteAction({ siteId: site.id });
      setLeaving(null);
      if (!res.ok) return notify(res.error.message, "error");
      if (site.kind === "custom") {
        notify("Disconnected. The website can no longer read your posts.", "success");
        return router.refresh();
      }
      const rest = site.kind === "webflow" ? "You can also delete the token in Webflow, in the site settings under Apps & integrations." : "You can also remove the “Growth OS” password in WordPress, under Users, Profile.";
      notify(res.data.revoked ? "Disconnected. The password was removed from WordPress too." : `Disconnected. ${rest}`, "success");
      router.refresh();
    });

  return (
    <section ref={section} id="websites" aria-labelledby="websites-heading" className="card mx-auto scroll-mt-24 max-w-5xl space-y-4 p-5 md:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="websites-heading" className="text-lg font-semibold text-foreground">Websites</h2>
          <p className="text-xs text-muted-foreground">Approved blog posts can be published here with one click.</p>
        </div>
        {canManage && brands.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {(["wordpress", "webflow", "custom"] as const).map((kind) => (
              <Button key={kind} type="button" onClick={() => setConnecting({ kind, brandId: activeBrandId ?? brands[0]!.id, address: "" })} className="min-h-[40px] !px-3.5 text-xs">
                <Plus className="h-4 w-4" />Connect {kind === "custom" ? "your own website" : SITE_KINDS[kind]}
              </Button>
            ))}
          </div>
        )}
      </div>

      {shown.length === 0 ? (
        <EmptyState icon={<Globe className="h-6 w-6" />} title="No website connected yet" hint={canManage ? "Connect WordPress, Webflow or a website you built to publish blog posts there." : "An owner or admin can connect a website."} />
      ) : (
        <ul className="divide-y divide-border/40">
          {shown.map((s) => (
            <li key={s.id} className="flex flex-col justify-between gap-3 py-3.5 first:pt-0 last:pb-0 sm:flex-row sm:items-center">
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-foreground">{s.name}</p>
                <p className="mt-0.5 truncate text-xs text-muted-foreground">
                  <a href={s.url} target="_blank" rel="noopener noreferrer" className="underline-offset-2 hover:underline">{s.url.replace("https://", "")}</a>
                  {` · ${SITE_KINDS[s.kind]}`}
                  {s.account_name && ` · ${s.kind === "webflow" ? "posts go to" : "posts as"} ${s.account_name}`}
                  {brands.length > 1 && ` · ${brands.find((b) => b.id === s.brand_id)?.name ?? "another brand"}`}
                </p>
                {s.kind === "custom" && mounted && (
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {s.last_read_at ? `The website last asked for its posts ${formatDistanceToNowStrict(new Date(s.last_read_at), { addSuffix: true })}.` : "The website has not asked for its posts yet. Put the key and the files on it."}
                  </p>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-2.5">
                <Badge tone={s.status === "active" ? "green" : "orange"}>{s.status === "active" ? "Connected" : "Needs reconnect"}</Badge>
                {canManage && s.status === "needs_reconnect" && (
                  <Button type="button" onClick={() => setConnecting({ kind: s.kind, brandId: s.brand_id, address: s.url })} className="min-h-[36px] !px-3 text-xs"><RotateCw className="h-3.5 w-3.5" />Reconnect</Button>
                )}
                {canManage && s.kind === "custom" && (
                  <button type="button" onClick={() => setConnecting({ kind: "custom", brandId: s.brand_id, address: s.url, kit: (s.settings as { kit?: LiveKit }).kit })} className="btn-ghost inline-flex min-h-[36px] items-center gap-1.5 rounded-xl px-3 text-xs"><KeyRound className="h-3.5 w-3.5" />New key</button>
                )}
                {canManage && (
                  <button type="button" onClick={() => setLeaving(s)} aria-label={`Disconnect ${s.name}`} className="rounded-lg p-2 text-muted-foreground hover:text-destructive"><Trash2 className="h-4 w-4" /></button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {connecting && (
        <Connect
          start={connecting}
          brands={brands}
          onClose={() => setConnecting(null)}
          onDone={(name) => {
            setConnecting(null);
            notify(`${name} is connected.`, "success");
            router.refresh();
          }}
        />
      )}
      <ConfirmDialog
        open={leaving !== null}
        title={`Disconnect ${leaving?.name ?? ""}?`}
        message={leaving?.kind === "custom" ? "The website can no longer read your posts, so they disappear from it. They stay here, and connecting again brings them back." : "New posts can no longer be sent there. Posts that are already on the website stay as they are."}
        confirmLabel="Disconnect"
        destructive
        busy={isPending}
        onConfirm={() => leaving && disconnect(leaving)}
        onCancel={() => setLeaving(null)}
      />
    </section>
  );
}

function ConnectWordPress({ start, brands, onClose, onDone }: { start: { brandId: string; address: string }; brands: { id: string; name: string }[]; onClose: () => void; onDone: (name: string) => void }) {
  const [isPending, startTransition] = useTransition();
  const [brandId, setBrandId] = useState(start.brandId);
  const [address, setAddress] = useState(start.address);
  const [site, setSite] = useState<{ name: string; url: string; authorizeUrl: string } | null>(null);
  const [login, setLogin] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);

  const find = () =>
    startTransition(async () => {
      setError(null);
      const res = await findSiteAction({ address });
      if (res.ok) setSite(res.data);
      else setError(res.error.message);
    });
  const connect = () =>
    startTransition(async () => {
      setError(null);
      const res = await connectSiteAction({ brandId, address, login, password });
      if (res.ok) onDone(res.data.name);
      else setError(res.error.message);
    });

  const button = "min-h-[40px] text-xs";
  return (
    <Modal open onClose={() => !isPending && onClose()} title="Connect WordPress" size="lg">
      {!site ? (
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            find();
          }}
        >
          <BrandChoice brands={brands} value={brandId} onChange={setBrandId} />
          <label className="block space-y-1.5">
            <span className="label">Website address</span>
            <input className="input !text-sm" inputMode="url" autoCapitalize="none" maxLength={500} value={address} onChange={(e) => setAddress(e.target.value)} placeholder="example.com" />
          </label>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" disabled={isPending} onClick={onClose} className={button}>Cancel</Button>
            <Button type="submit" loading={isPending} disabled={!address.trim()} className={button}>Next</Button>
          </div>
        </form>
      ) : (
        <form
          className="space-y-4"
          autoComplete="off"
          onSubmit={(e) => {
            e.preventDefault();
            connect();
          }}
        >
          <p className="flex items-center gap-2 text-sm text-foreground"><CheckCircle2 className="h-4 w-4 shrink-0 text-primary" /><span>Found <strong>{site.name}</strong> at {site.url.replace("https://", "")}</span></p>
          <ol className="list-decimal space-y-2 pl-5 text-sm text-muted-foreground">
            <li>Open WordPress with the button below. Sign in if it asks you to, as someone who may publish posts.</li>
            <li>Choose <strong className="text-foreground">Yes, I approve of this connection</strong>. WordPress then shows a new password.</li>
            <li>Copy that password and paste it here.</li>
          </ol>
          <a href={site.authorizeUrl} target="_blank" rel="noopener noreferrer" className={`btn-ghost inline-flex items-center gap-1.5 rounded-xl px-3.5 ${button}`}>
            <ExternalLink className="h-4 w-4" />Open WordPress
          </a>
          <label className="block space-y-1.5">
            <span className="label">WordPress username or email</span>
            <input className="input !text-sm" name="wp-user" autoComplete="off" autoCapitalize="none" maxLength={200} value={login} onChange={(e) => setLogin(e.target.value)} />
          </label>
          <label className="block space-y-1.5">
            <span className="label">The new password from WordPress</span>
            <input className="input !text-sm" name="wp-application-password" type="password" autoComplete="new-password" maxLength={200} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Six groups of four characters" />
          </label>
          <p className="text-xs text-muted-foreground">This is not your normal password. It works only for this connection, we keep it encrypted, and you can remove it in WordPress at any time.</p>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <div className="flex justify-between gap-2">
            <Button type="button" variant="ghost" disabled={isPending} onClick={() => { setSite(null); setError(null); }} className={button}>Back</Button>
            <Button type="submit" loading={isPending} disabled={!login.trim() || !password.trim()} className={button}>Connect</Button>
          </div>
        </form>
      )}
    </Modal>
  );
}
