"use client";

import React, { useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Share2,
  CheckCircle2,
  AlertCircle,
  Activity,
  RotateCw,
  Trash2,
  Clock,
  Sparkles,
} from "lucide-react";
import { PlatformBadge } from "@/components/ui/PlatformBadge";
import { Badge } from "@/components/ui/Badge";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Modal } from "@/components/ui/Modal";
import { EmptyState } from "@/components/ui/EmptyState";
import { useToast } from "@/components/ui/Toast";
import type { SocialAccount, Brand } from "@growth-os/db";
import { PLATFORM_LIMITS, platformSummary, type PlatformKey } from "@growth-os/shared";
import { checkChannelAction } from "@/app/(app)/settings/channels/actions";

interface ChannelsClientProps {
  brands: Brand[];
  accounts: SocialAccount[];
  canManage: boolean;
  activeBrandId?: string;
  /** Platforms this server can connect right now (the others show "Coming soon"). */
  connectable: string[];
  /** Account id -> when its login stops working, only for logins that cannot renew themselves and expire within 7 days. */
  expiring: Record<string, string>;
  /** Account id -> posts waiting on the schedule, and comment automations switched on. */
  waitingPosts: Record<string, number>;
  automations: Record<string, number>;
  /** Channels the plan allows; -1 is unlimited, null unknown. */
  channelLimit: number | null;
}

const ERROR_MESSAGES: Record<string, string> = {
  expired: "That connection link expired. Please try again.",
  invalid_state: "That connection link was not valid.",
  forbidden: "Only owners and admins can connect channels.",
  mfa: "Finish two-factor sign-in first.",
  cancelled: "You cancelled the connection. Nothing was changed.",
  access_denied: "You cancelled or denied access on the platform. Nothing was changed.",
  callback_not_approved: "The callback URL is not approved in the platform's app settings.",
  invalid_request: "The platform rejected the OAuth request parameters.",
  unauthorized_client: "This app is not authorized for that platform's OAuth flow.",
  platform_rejected: "The platform did not accept the connection. Check that the account has a channel or profile and that you accepted every permission, then try again.",
  plan_limit: "Your plan's channel limit is reached.",
  connect_failed: "Something went wrong. Please try again.",
  server: "Something went wrong. Please try again.",
};

const META_PICKER_MESSAGES: Record<string, string> = {
  no_pages: "No Facebook Pages were found on that account.",
  no_content_task: "None of your Facebook Pages grant content-creation access.",
  no_accounts:
    "No Instagram Business or Creator accounts were shared. Make sure your Instagram account is switched to a Business or Creator account and selected during login.",
  pending_expired: "Your selection session expired. Please connect again.",
  pending_invalid: "That selection session is no longer valid. Please try again.",
};

interface MetaPickerOption {
  id: string;
  label: string;
  sublabel: string | null;
}

const PLATFORMS_TO_CONNECT = [
  { platform: "instagram", name: "Instagram" },
  { platform: "facebook", name: "Facebook" },
  { platform: "linkedin", name: "LinkedIn" },
  { platform: "youtube", name: "YouTube" },
  { platform: "x", name: "X (Twitter)" },
] as const;

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** What disconnecting will really do, with this channel's own numbers. */
function disconnectWarning(account: SocialAccount, waiting: number, automations: number): string {
  const parts = [`Growth OS will delete its login for ${account.display_name}. Past posts and their results are kept.`];
  parts.push(
    waiting > 0
      ? `${plural(waiting, "scheduled post")} will fail when due, unless you reconnect first.`
      : "Nothing is scheduled on it.",
  );
  if (automations > 0) parts.push(`${plural(automations, "comment automation")} will pause.`);
  if (account.platform === "facebook" || account.platform === "instagram") {
    parts.push("You can also remove Growth OS in your Meta Business settings.");
  }
  return parts.join(" ");
}

function formatChannelDate(iso: string): string {
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(iso));
}

export function ChannelsClient({
  brands,
  accounts,
  canManage,
  activeBrandId,
  connectable,
  expiring,
  waitingPosts,
  automations,
  channelLimit,
}: ChannelsClientProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const connected = searchParams.get("connected");
  const errorParam = searchParams.get("error");
  const connectStatus = searchParams.get("connect");
  const connectPlatform = searchParams.get("platform");
  const pendingParam = searchParams.get("pending");
  const toast = useToast();

  const [connectingPlatform, setConnectingPlatform] = useState<string | null>(null);
  const [disconnectAccount, setDisconnectAccount] = useState<SocialAccount | null>(null);
  const [disconnecting, setDisconnecting] = useState(false);

  // Meta (Facebook Page / Instagram Account) picker state
  const [pickerPendingId, setPickerPendingId] = useState<string | null>(null);
  const [pickerPlatform, setPickerPlatform] = useState<"facebook" | "instagram">("facebook");
  const [pickerLoading, setPickerLoading] = useState(false);
  const [pickerOptions, setPickerOptions] = useState<MetaPickerOption[]>([]);
  const [pickerError, setPickerError] = useState<string | null>(null);
  const [selectedOptionId, setSelectedOptionId] = useState<string>("");
  const [finalizingPicker, setFinalizingPicker] = useState(false);
  const handledPickerRef = useRef(false);
  const [connectBrandId, setConnectBrandId] = useState(activeBrandId || brands[0]?.id || "");
  const [checkingId, setCheckingId] = useState<string | null>(null);

  useEffect(() => {
    if (handledPickerRef.current) return;
    const isMetaPicker =
      ((connectStatus === "select_page" && connectPlatform === "facebook") ||
        (connectStatus === "select_account" && connectPlatform === "instagram")) &&
      pendingParam;
    if (!isMetaPicker || (connectPlatform !== "facebook" && connectPlatform !== "instagram")) return;

    handledPickerRef.current = true;
    const targetPlatform = connectPlatform;
    setPickerPlatform(targetPlatform);
    setPickerPendingId(pendingParam);
    setPickerLoading(true);
    setPickerOptions([]);
    setPickerError(null);
    setSelectedOptionId("");

    if (typeof window !== "undefined") {
      window.history.replaceState(null, "", window.location.pathname);
    }

    void (async () => {
      try {
        const res = await fetch("/api/social/meta/pages", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ pendingId: pendingParam }),
        });
        const json = (await res.json().catch(() => null)) as {
          data?: {
            pages?: Array<{ id: string; name: string; category: string | null }>;
            accounts?: Array<{ id: string; username: string | null }>;
            reason?: string;
          };
          error?: { message?: string };
        } | null;

        if (!res.ok) {
          setPickerError(json?.error?.message || "Could not load accounts. Please try again.");
          return;
        }

        const payload = json?.data;
        const options: MetaPickerOption[] =
          targetPlatform === "instagram"
            ? (payload?.accounts ?? []).map((a) => ({
                id: a.id,
                label: a.username ? `@${a.username}` : a.id,
                sublabel: "Instagram Professional account",
              }))
            : (payload?.pages ?? []).map((p) => ({
                id: p.id,
                label: p.name,
                sublabel: p.category,
              }));

        if (options.length === 0) {
          const fallback = targetPlatform === "instagram" ? "no_accounts" : "no_pages";
          setPickerError(
            (payload?.reason && META_PICKER_MESSAGES[payload.reason]) ||
              META_PICKER_MESSAGES[fallback],
          );
          return;
        }

        setPickerOptions(options);
        setSelectedOptionId(options[0].id);
      } catch {
        setPickerError("Could not load accounts. Please try again.");
      } finally {
        setPickerLoading(false);
      }
    })();
  }, [connectStatus, connectPlatform, pendingParam]);

  const handleFinalizeMetaSelection = async () => {
    if (!pickerPendingId || !selectedOptionId) return;
    setFinalizingPicker(true);
    try {
      const res = await fetch("/api/social/meta/finalize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pendingId: pickerPendingId, targetId: selectedOptionId }),
      });
      const json = (await res.json().catch(() => null)) as {
        data?: { displayName?: string; otherBrandId?: string | null };
        error?: { message?: string };
      } | null;

      if (!res.ok) {
        toast.notify(json?.error?.message || "Could not complete connection.", "error");
        return;
      }

      const name = json?.data?.displayName || (pickerPlatform === "instagram" ? "Instagram" : "Facebook Page");
      const elsewhere = brands.find((b) => b.id === json?.data?.otherBrandId)?.name;
      toast.notify(elsewhere ? `${name} was already on ${elsewhere}, so it was reconnected there.` : `${name} connected`, "success");
      setPickerPendingId(null);
      router.refresh();
    } catch {
      toast.notify("Could not complete connection. Please try again.", "error");
    } finally {
      setFinalizingPicker(false);
    }
  };

  // Group accounts by brand (a disconnected channel is gone from the list; connecting it again brings it back)
  const accountsByBrand = new Map<string, SocialAccount[]>();
  for (const acc of accounts.filter((a) => a.status !== "disconnected")) {
    const list = accountsByBrand.get(acc.brand_id) || [];
    list.push(acc);
    accountsByBrand.set(acc.brand_id, list);
  }

  // Handle Connect
  const handleConnect = async (platform: string, brandId: string) => {
    if (!canManage) {
      toast.notify("Only workspace owners and admins can connect channels.", "error");
      return;
    }

    setConnectingPlatform(platform);
    try {
      const res = await fetch("/api/social/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ brandId, platform }),
      });
      const data = await res.json();
      if (res.ok && data?.data?.url) {
        window.location.href = data.data.url;
      } else {
        toast.notify(data?.error?.message || "Failed to generate connection link.", "error");
      }
    } catch {
      toast.notify("Could not connect channel. Please try again.", "error");
    } finally {
      setConnectingPlatform(null);
    }
  };

  const handleReconnect = (account: SocialAccount) => {
    handleConnect(account.platform, account.brand_id);
  };

  const handleCheck = async (account: SocialAccount) => {
    setCheckingId(account.id);
    try {
      const res = await checkChannelAction({ accountId: account.id });
      if (!res.ok) toast.notify(res.error.message, "error");
      else {
        toast.notify(
          res.data.working ? `${account.display_name} is working.` : `${account.display_name} needs reconnecting.`,
          res.data.working ? "success" : "error",
        );
        router.refresh();
      }
    } finally {
      setCheckingId(null);
    }
  };

  const used = accounts.filter((a) => a.status !== "disconnected").length;
  const connectBrand = brands.find((b) => b.id === connectBrandId);
  const otherBrand = brands.find((b) => b.id === searchParams.get("other_brand"));

  const handleConfirmDisconnect = async () => {
    if (!disconnectAccount) return;
    setDisconnecting(true);
    try {
      const res = await fetch("/api/social/disconnect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accountId: disconnectAccount.id }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        toast.notify(data?.error?.message || "Could not disconnect the channel. Please try again.", "error");
        return;
      }
      toast.notify(`${disconnectAccount.display_name} has been disconnected.`, "success");
      setDisconnectAccount(null);
      router.refresh();
    } catch {
      toast.notify("Could not disconnect the channel. Please try again.", "error");
    } finally {
      setDisconnecting(false);
    }
  };

  return (
    <div className="space-y-8 max-w-5xl mx-auto pb-12">
      {/* Friendly query banner alerts */}
      {connected && (
        <div className="p-4 panel !bg-primary/10 text-primary text-sm flex items-center gap-3">
          <CheckCircle2 className="w-5 h-5 flex-shrink-0" />
          <div>
            <span className="font-semibold">Channel connected successfully!</span>
            <p className="text-xs text-muted-foreground mt-0.5">
              {otherBrand
                ? `That account was already on ${otherBrand.name}, so it was reconnected there.`
                : "Your channel is active and ready for scheduled releases."}
            </p>
          </div>
        </div>
      )}

      {errorParam && (
        <div className="p-4 panel !bg-destructive/10 text-destructive text-sm flex items-center gap-3">
          <AlertCircle className="w-5 h-5 flex-shrink-0" />
          <div>
            <span className="font-semibold">Connection failed</span>
            <p className="text-xs mt-0.5">
              {ERROR_MESSAGES[errorParam] || "Something went wrong. Please try again."}
            </p>
          </div>
        </div>
      )}

      {/* Connected Channels Grouped by Brand */}
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-lg font-semibold text-foreground">Active Channels</h2>
            <p className="text-xs text-muted-foreground">
              The social accounts each brand can post to.
              {channelLimit !== null && ` ${used} of ${channelLimit === -1 ? "unlimited" : channelLimit} channels on your plan.`}
            </p>
          </div>
        </div>

        {brands.map((brand) => {
          const brandAccounts = accountsByBrand.get(brand.id) || [];

          return (
            <div
              key={brand.id}
              className="card overflow-hidden space-y-4 p-5 md:p-6"
            >
              <div className="flex items-center justify-between pb-3">
                <div className="flex items-center gap-2.5">
                  <span className="text-sm font-semibold text-foreground">{brand.name}</span>
                  <Badge tone="grey" className="text-[10px] px-2 py-0.5">
                    {brandAccounts.length} {brandAccounts.length === 1 ? "channel" : "channels"}
                  </Badge>
                </div>
              </div>

              {brandAccounts.length === 0 ? (
                <EmptyState
                  icon={<Share2 className="w-6 h-6" />}
                  title="No channels connected for this brand"
                  hint="Connect your company social accounts below to enable direct publishing."
                />
              ) : (
                <div className="divide-y divide-border/40">
                  {brandAccounts.map((account) => {
                    const isNeedsReconnect = account.status === "needs_reconnect";
                    const isActive = account.status === "active";
                    const checked = account.last_checked_at
                      ? `Checked ${formatChannelDate(account.last_checked_at)}`
                      : `Connected ${formatChannelDate(account.created_at)}`;
                    const waiting = waitingPosts[account.id] ?? 0;
                    const rules = automations[account.id] ?? 0;

                    return (
                      <div
                        key={account.id}
                        className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 first:pt-0 last:pb-0"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <PlatformBadge platform={account.platform} size="md" />
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-foreground truncate">
                              {account.display_name}
                            </div>
                            <div className="text-[11px] text-muted-foreground flex flex-wrap items-center gap-1.5 mt-0.5">
                              <span>{PLATFORM_LIMITS[account.platform as PlatformKey]?.label ?? account.platform}</span>
                              <span>&bull;</span>
                              <Clock className="w-3 h-3" />
                              <span>{checked}</span>
                              {waiting > 0 && <span>&bull; {plural(waiting, "post")} scheduled</span>}
                              {rules > 0 && <span>&bull; {plural(rules, "automation")} on</span>}
                            </div>
                            <div className="mt-0.5 text-[11px] text-muted-foreground">
                              {platformSummary(account.platform as PlatformKey)}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-2.5 shrink-0">
                          {isActive && expiring[account.id] && (
                            <Badge tone="orange" className="text-xs">
                              Reconnect by {formatChannelDate(expiring[account.id]!)}
                            </Badge>
                          )}
                          {isActive && !expiring[account.id] && (
                            <Badge tone="green" className="text-xs">
                              Active
                            </Badge>
                          )}
                          {isNeedsReconnect && (
                            <Badge tone="orange" className="text-xs">
                              Needs reconnect
                            </Badge>
                          )}
                          {!isActive && !isNeedsReconnect && (
                            <Badge tone="grey" className="text-xs">
                              Disconnected
                            </Badge>
                          )}

                          {(isNeedsReconnect || (isActive && expiring[account.id])) && canManage && (
                            <button
                              type="button"
                              onClick={() => handleReconnect(account)}
                              className="btn-primary text-xs px-3 py-1.5 inline-flex items-center gap-1.5 rounded-lg shadow-sm"
                            >
                              <RotateCw className="w-3.5 h-3.5" />
                              <span>Reconnect</span>
                            </button>
                          )}

                          {canManage && isActive && (
                            <button
                              type="button"
                              disabled={checkingId === account.id}
                              onClick={() => handleCheck(account)}
                              className="btn-ghost text-xs px-3 py-1.5 inline-flex items-center gap-1.5 rounded-lg"
                            >
                              <Activity className="w-3.5 h-3.5" />
                              <span>{checkingId === account.id ? "Checking…" : "Check now"}</span>
                            </button>
                          )}

                          {canManage && (
                            <button
                              type="button"
                              aria-label={`Disconnect ${account.display_name}`}
                              onClick={() => setDisconnectAccount(account)}
                              className="p-1.5 rounded-lg text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors"
                              title="Disconnect channel"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Grid of Connect Buttons */}
      <div className="card p-6 space-y-4">
        <div>
          <h3 className="text-sm font-semibold text-foreground flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-primary" />
            <span>Connect New Channel</span>
          </h3>
          <p className="text-xs text-muted-foreground mt-1">
            You sign in on the platform and choose what Growth OS may do. We never see your password.
          </p>
        </div>

        {brands.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="connect-brand" className="text-xs font-semibold text-foreground">
              Connect to brand
            </label>
            <select id="connect-brand" value={connectBrandId} onChange={(e) => setConnectBrandId(e.target.value)} className="input !w-auto min-w-[200px]">
              {brands.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </div>
        )}
        {!canManage && <p className="text-xs text-muted-foreground">Only an owner or admin can connect channels.</p>}

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          {PLATFORMS_TO_CONNECT.map((item) => {
            const isConnecting = connectingPlatform === item.platform;
            const available = connectable.includes(item.platform);

            return (
              <button
                key={item.platform}
                type="button"
                disabled={!canManage || !connectBrand || isConnecting || !available}
                onClick={() => connectBrand && handleConnect(item.platform, connectBrand.id)}
                title={platformSummary(item.platform)}
                className="panel !p-4 hover:bg-fill-secondary transition-colors flex flex-col items-center justify-center gap-2 text-center group disabled:opacity-50"
              >
                <PlatformBadge platform={item.platform} size="md" />
                <span className="text-xs font-semibold text-foreground group-hover:text-primary transition-colors">
                  {isConnecting ? "Connecting..." : available ? `Connect ${item.name}` : `${item.name}: coming soon`}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Disconnect confirmation dialog */}
      {disconnectAccount && (
        <ConfirmDialog
          open={!!disconnectAccount}
          title={`Disconnect ${disconnectAccount.display_name}`}
          message={disconnectWarning(disconnectAccount, waitingPosts[disconnectAccount.id] ?? 0, automations[disconnectAccount.id] ?? 0)}
          confirmLabel="Disconnect Channel"
          destructive
          busy={disconnecting}
          onConfirm={handleConfirmDisconnect}
          onCancel={() => setDisconnectAccount(null)}
        />
      )}

      {/* Meta (Facebook Page / Instagram Account) Picker Modal */}
      {pickerPendingId && (
        <Modal
          open={!!pickerPendingId}
          onClose={() => !finalizingPicker && setPickerPendingId(null)}
          title={
            pickerPlatform === "instagram"
              ? "Choose an Instagram Account"
              : "Choose a Facebook Page"
          }
          size="md"
        >
          {pickerLoading ? (
            <p className="text-sm text-muted-foreground py-4">
              {pickerPlatform === "instagram"
                ? "Loading your Instagram accounts..."
                : "Loading your Facebook Pages..."}
            </p>
          ) : pickerError ? (
            <div className="space-y-4">
              <p className="text-sm text-muted-foreground">{pickerError}</p>
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => setPickerPendingId(null)}
                  className="rounded-lg border border-border px-3 py-1.5 text-sm text-foreground hover:bg-fill-tertiary"
                >
                  Close
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <p className="text-xs text-muted-foreground">
                {pickerPlatform === "instagram"
                  ? "Select which Instagram account to connect to this brand."
                  : "Select which Facebook Page to connect to this brand."}
              </p>
              <div className="space-y-2 max-h-64 overflow-y-auto">
                {pickerOptions.map((option) => {
                  const selected = selectedOptionId === option.id;
                  return (
                    <button
                      key={option.id}
                      type="button"
                      onClick={() => setSelectedOptionId(option.id)}
                      className={`w-full text-left p-3 rounded-xl border transition-colors flex items-center justify-between gap-3 ${
                        selected
                          ? "border-primary/60 bg-primary/10 ring-1 ring-primary/30"
                          : "border-border/70 bg-panel/50 hover:border-border hover:bg-panel"
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-foreground truncate">{option.label}</div>
                        {option.sublabel && (
                          <div className="text-[11px] text-muted-foreground truncate">{option.sublabel}</div>
                        )}
                      </div>
                      <span
                        className={`h-4 w-4 rounded-full border shrink-0 flex items-center justify-center ${
                          selected ? "border-primary bg-primary" : "border-border"
                        }`}
                      >
                        {selected && <span className="h-1.5 w-1.5 rounded-full bg-ctaText" />}
                      </span>
                    </button>
                  );
                })}
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={finalizingPicker}
                  onClick={() => setPickerPendingId(null)}
                  className="rounded-lg border border-border px-3 py-1.5 text-sm text-foreground hover:bg-fill-tertiary disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={!selectedOptionId || finalizingPicker}
                  onClick={handleFinalizeMetaSelection}
                  className="rounded-lg bg-primary px-3 py-1.5 text-sm font-semibold text-ctaText hover:opacity-90 disabled:opacity-50"
                >
                  {finalizingPicker
                    ? "Connecting..."
                    : pickerPlatform === "instagram"
                      ? "Connect Account"
                      : "Connect Page"}
                </button>
              </div>
            </div>
          )}
        </Modal>
      )}
    </div>
  );
}
