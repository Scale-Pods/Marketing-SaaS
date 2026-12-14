"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  Share2,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  RotateCw,
  Trash2,
  Clock,
  Sparkles,
} from "lucide-react";
import { PlatformBadge } from "@/components/ui/PlatformBadge";
import { Badge } from "@/components/ui/Badge";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { EmptyState } from "@/components/ui/EmptyState";
import { useToast } from "@/components/ui/Toast";
import { createClient } from "@/lib/supabase/client";
import type { SocialAccount, Brand } from "@growth-os/db";
import {
  CHANNEL_PLATFORMS,
  CHANNEL_PLATFORM_ORDER,
  type ChannelPlatformKey,
} from "./platform-config";

export interface SocialConnectionRow {
  id: string;
  brand_id: string;
  platform: string;
  account_id: string;
  account_name: string | null;
  status: "connected" | "expired" | "error" | "disconnected";
  expires_at: string | null;
  scopes: string[] | null;
  created_at: string;
}

interface ChannelsClientProps {
  brands: Brand[];
  accounts: SocialAccount[];
  canManage: boolean;
  activeBrandId?: string;
}

const LEGACY_ERROR_MESSAGES: Record<string, string> = {
  expired: "That connection link expired. Please try again.",
  invalid_state: "That connection link was not valid.",
  forbidden: "Only owners and admins can connect channels.",
  mfa: "Finish two-factor sign-in first.",
  plan_limit: "Your plan's channel limit is reached.",
  connect_failed: "Something went wrong. Please try again.",
  server: "Something went wrong. Please try again.",
};

const OAUTH_ERROR_MESSAGES: Record<string, string> = {
  access_denied: "You cancelled the connection.",
  user_cancelled_login: "You cancelled the connection.",
  user_cancelled_authorize: "You cancelled the connection.",
  invalid_state: "That connection link was not valid. Please try again.",
  expired: "That connection link expired. Please try again.",
  missing_params: "Missing connection details. Please try again.",
  no_channel: "No YouTube channel was found on that Google account.",
  server_error: "Something went wrong on the server. Please try again.",
};

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

function isExpiringSoon(expiresAt: string | null): boolean {
  if (!expiresAt) return false;
  const ms = new Date(expiresAt).getTime() - Date.now();
  return ms > 0 && ms <= SEVEN_DAYS_MS;
}

export function ChannelsClient({
  brands,
  accounts,
  canManage,
  activeBrandId,
}: ChannelsClientProps) {
  const searchParams = useSearchParams();
  const connected = searchParams.get("connected");
  const errorParam = searchParams.get("error");
  const connectStatus = searchParams.get("connect");
  const connectPlatform = searchParams.get("platform");
  const connectReason = searchParams.get("reason");
  const toast = useToast();

  const [connections, setConnections] = useState<SocialConnectionRow[]>([]);
  const [loadingConnections, setLoadingConnections] = useState(true);
  const [connectingPlatform, setConnectingPlatform] = useState<string | null>(null);
  const [disconnectAccount, setDisconnectAccount] = useState<SocialAccount | null>(null);
  const [disconnectConnection, setDisconnectConnection] = useState<SocialConnectionRow | null>(null);
  const [disconnecting, setDisconnecting] = useState(false);

  const handledRedirectRef = useRef(false);
  const targetBrandId = activeBrandId || brands[0]?.id;

  const fetchConnections = useCallback(async () => {
    const brandIds = brands.map((b) => b.id);
    if (brandIds.length === 0) {
      setConnections([]);
      setLoadingConnections(false);
      return;
    }

    setLoadingConnections(true);
    try {
      const supabase = createClient();
      const query = supabase
        .from("social_connections" as never)
        .select("id, brand_id, platform, account_id, account_name, status, expires_at, scopes, created_at")
        .in("brand_id", brandIds)
        .neq("status", "disconnected")
        .order("created_at", { ascending: true });

      const { data, error } = await query;
      if (error) {
        toast.notify("Could not load connected channels.", "error");
      } else {
        setConnections((data ?? []) as unknown as SocialConnectionRow[]);
      }
    } finally {
      setLoadingConnections(false);
    }
  }, [brands, toast]);

  // Load and refetch when active brand changes
  useEffect(() => {
    void fetchConnections();
  }, [fetchConnections, targetBrandId]);

  // Handle OAuth callback redirect query params (?connect=success|error&...)
  useEffect(() => {
    if (handledRedirectRef.current) return;
    if (!connectStatus) return;

    handledRedirectRef.current = true;
    if (connectStatus === "success") {
      const label =
        (connectPlatform &&
          CHANNEL_PLATFORMS[connectPlatform as ChannelPlatformKey]?.name) ||
        "Channel";
      toast.notify(`${label} connected`, "success");
      void fetchConnections();
    } else if (connectStatus === "error") {
      const msg =
        (connectReason && OAUTH_ERROR_MESSAGES[connectReason]) ||
        "Could not complete connection. Please try again.";
      toast.notify(msg, "error");
    }

    if (typeof window !== "undefined") {
      window.history.replaceState(null, "", window.location.pathname);
    }
  }, [connectStatus, connectPlatform, connectReason, fetchConnections, toast]);

  // Group legacy social_accounts and social_connections by brand
  const accountsByBrand = new Map<string, SocialAccount[]>();
  for (const acc of accounts) {
    const list = accountsByBrand.get(acc.brand_id) || [];
    list.push(acc);
    accountsByBrand.set(acc.brand_id, list);
  }

  const connectionsByBrand = new Map<string, SocialConnectionRow[]>();
  for (const conn of connections) {
    const list = connectionsByBrand.get(conn.brand_id) || [];
    list.push(conn);
    connectionsByBrand.set(conn.brand_id, list);
  }

  const handleConnect = async (platform: string, brandId: string) => {
    if (!canManage) {
      toast.notify("Only workspace owners and admins can connect channels.", "error");
      return;
    }

    const cfg = CHANNEL_PLATFORMS[platform as ChannelPlatformKey];
    if (!cfg?.enabled) {
      toast.notify(`${cfg?.name ?? platform} is coming soon.`, "error");
      return;
    }

    setConnectingPlatform(platform);
    try {
      const supabase = createClient();
      const { data, error } = await supabase.functions.invoke<{ url?: string; error?: string }>(
        "connect-start",
        { body: { platform, brandId } },
      );

      if (error || !data?.url) {
        toast.notify(
          data?.error || error?.message || "Failed to start connection.",
          "error",
        );
        return;
      }

      window.location.href = data.url;
    } catch {
      toast.notify("Could not connect channel. Please try again.", "error");
    } finally {
      setConnectingPlatform(null);
    }
  };

  const handleConfirmLegacyDisconnect = async () => {
    if (!disconnectAccount) return;
    setDisconnecting(true);
    await new Promise((r) => setTimeout(r, 600));
    setDisconnecting(false);
    setDisconnectAccount(null);
    toast.notify(`${disconnectAccount.display_name} has been disconnected.`, "success");
  };

  const handleConfirmConnectionDisconnect = async () => {
    if (!disconnectConnection) return;
    setDisconnecting(true);
    try {
      const supabase = createClient();
      const { data, error } = await supabase.functions.invoke<{ ok?: boolean; error?: string }>(
        "disconnect-channel",
        { body: { connectionId: disconnectConnection.id } },
      );

      if (error || !data?.ok) {
        toast.notify(
          data?.error || error?.message || "Could not disconnect channel.",
          "error",
        );
        return;
      }

      const name = disconnectConnection.account_name || disconnectConnection.platform;
      setDisconnectConnection(null);
      toast.notify(`${name} has been disconnected.`, "success");
      await fetchConnections();
    } catch {
      toast.notify("Could not disconnect channel. Please try again.", "error");
    } finally {
      setDisconnecting(false);
    }
  };

  return (
    <div className="space-y-8 max-w-5xl mx-auto pb-12">
      {/* Legacy query banner alerts */}
      {connected && (
        <div className="p-4 rounded-2xl bg-primary/10 border border-primary/25 text-primary text-sm flex items-center gap-3">
          <CheckCircle2 className="w-5 h-5 flex-shrink-0" />
          <div>
            <span className="font-bold">Channel connected successfully!</span>
            <p className="text-xs text-muted-foreground mt-0.5">
              Your channel is active and ready for scheduled releases.
            </p>
          </div>
        </div>
      )}

      {errorParam && (
        <div className="p-4 rounded-2xl bg-destructive/10 border border-destructive/25 text-destructive text-sm flex items-center gap-3">
          <AlertCircle className="w-5 h-5 flex-shrink-0" />
          <div>
            <span className="font-bold">Connection failed</span>
            <p className="text-xs mt-0.5">
              {LEGACY_ERROR_MESSAGES[errorParam] || "Something went wrong. Please try again."}
            </p>
          </div>
        </div>
      )}

      {/* Connected Channels Grouped by Brand */}
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-lg font-bold text-foreground">Active Channels</h2>
            <p className="text-xs text-muted-foreground">
              Social platforms and distribution endpoints connected to your brands.
            </p>
          </div>
        </div>

        {brands.map((brand) => {
          const brandAccounts = accountsByBrand.get(brand.id) || [];
          const brandConnections = connectionsByBrand.get(brand.id) || [];
          const totalCount = brandAccounts.length + brandConnections.length;

          return (
            <div
              key={brand.id}
              className="card overflow-hidden border border-border/60 space-y-4 p-5 md:p-6"
            >
              <div className="flex items-center justify-between border-b border-border/40 pb-3">
                <div className="flex items-center gap-2.5">
                  <span className="text-sm font-bold text-foreground">{brand.name}</span>
                  <Badge tone="grey" className="text-[10px] px-2 py-0.5">
                    {totalCount} {totalCount === 1 ? "channel" : "channels"}
                  </Badge>
                </div>
              </div>

              {loadingConnections && totalCount === 0 ? (
                <p className="text-xs text-muted-foreground py-4">Loading channels...</p>
              ) : totalCount === 0 ? (
                <EmptyState
                  icon={<Share2 className="w-6 h-6" />}
                  title="No channels connected for this brand"
                  hint="Connect your company social accounts below to enable direct publishing."
                />
              ) : (
                <div className="divide-y divide-border/40">
                  {/* OAuth social_connections */}
                  {brandConnections.map((conn) => {
                    const isExpired = conn.status === "expired";
                    const isError = conn.status === "error";
                    const isConnected = conn.status === "connected";
                    const usesRefreshToken =
                      CHANNEL_PLATFORMS[conn.platform as ChannelPlatformKey]?.usesRefreshToken ?? false;
                    const expiringSoon =
                      isConnected && !usesRefreshToken && isExpiringSoon(conn.expires_at);
                    const needsReconnect = isExpired || isError;
                    const connectedDate = new Date(conn.created_at).toLocaleDateString();

                    return (
                      <div
                        key={`conn-${conn.id}`}
                        className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 first:pt-0 last:pb-0"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <PlatformBadge platform={conn.platform} size="md" />
                          <div className="truncate">
                            <div className="text-xs font-bold text-foreground truncate">
                              {conn.account_name || conn.account_id}
                            </div>
                            <div className="text-[11px] text-muted-foreground flex flex-wrap items-center gap-1.5 mt-0.5">
                              <span className="capitalize">{conn.platform}</span>
                              <span>&bull;</span>
                              <Clock className="w-3 h-3" />
                              <span>Connected {connectedDate}</span>
                              {expiringSoon && (
                                <span className="inline-flex items-center gap-1 text-orange-400 font-medium">
                                  &bull; <AlertTriangle className="w-3 h-3" /> Expires within 7 days
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-2.5 shrink-0">
                          {isConnected && (
                            <Badge tone="green" className="text-xs">
                              Connected
                            </Badge>
                          )}
                          {isExpired && (
                            <Badge tone="orange" className="text-xs">
                              Reconnect needed
                            </Badge>
                          )}
                          {isError && (
                            <Badge
                              tone="orange"
                              className="text-xs bg-destructive/15 text-destructive border-destructive/30"
                            >
                              Error
                            </Badge>
                          )}

                          {needsReconnect && canManage && (
                            <button
                              type="button"
                              disabled={connectingPlatform === conn.platform}
                              onClick={() => handleConnect(conn.platform, conn.brand_id)}
                              className="btn-primary text-xs px-3 py-1.5 inline-flex items-center gap-1.5 rounded-lg shadow-sm disabled:opacity-50"
                            >
                              <RotateCw className="w-3.5 h-3.5" />
                              <span>
                                {connectingPlatform === conn.platform ? "Connecting..." : "Reconnect"}
                              </span>
                            </button>
                          )}

                          {canManage && (
                            <button
                              type="button"
                              onClick={() => setDisconnectConnection(conn)}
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

                  {/* Existing hand-wired social_accounts */}
                  {brandAccounts.map((account) => {
                    const isNeedsReconnect = account.status === "needs_reconnect";
                    const isActive = account.status === "active";
                    const lastChecked = account.last_checked_at
                      ? new Date(account.last_checked_at).toLocaleDateString()
                      : "Recently";

                    return (
                      <div
                        key={account.id}
                        className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 first:pt-0 last:pb-0"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <PlatformBadge platform={account.platform} size="md" />
                          <div className="truncate">
                            <div className="text-xs font-bold text-foreground truncate">
                              {account.display_name}
                            </div>
                            <div className="text-[11px] text-muted-foreground flex items-center gap-1.5 mt-0.5">
                              <span className="capitalize">{account.platform}</span>
                              <span>&bull;</span>
                              <Clock className="w-3 h-3" />
                              <span>Checked {lastChecked}</span>
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-2.5 shrink-0">
                          {isActive && (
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

                          {isNeedsReconnect && canManage && (
                            <button
                              type="button"
                              onClick={() => handleConnect(account.platform, account.brand_id)}
                              className="btn-primary text-xs px-3 py-1.5 inline-flex items-center gap-1.5 rounded-lg shadow-sm"
                            >
                              <RotateCw className="w-3.5 h-3.5" />
                              <span>Reconnect</span>
                            </button>
                          )}

                          {canManage && (
                            <button
                              type="button"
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
      <div className="card p-6 border border-border/70 bg-gradient-to-b from-card to-card/90 shadow-md space-y-4">
        <div>
          <h3 className="text-sm font-bold text-foreground flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-primary" />
            <span>Connect New Channel</span>
          </h3>
          <p className="text-xs text-muted-foreground mt-1">
            Authorize Growth OS to publish on behalf of your brand.
          </p>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          {CHANNEL_PLATFORM_ORDER.map((platformKey) => {
            const item = CHANNEL_PLATFORMS[platformKey];
            const isConnecting = connectingPlatform === platformKey;
            const isDisabled = !item.enabled || !targetBrandId || isConnecting;

            return (
              <button
                key={platformKey}
                type="button"
                disabled={isDisabled}
                onClick={() => targetBrandId && handleConnect(platformKey, targetBrandId)}
                className="p-4 rounded-2xl border border-border/70 bg-panel/60 hover:bg-panel hover:border-primary/50 hover:shadow-md hover:-translate-y-0.5 transition-all duration-200 flex flex-col items-center justify-center gap-2 text-center group disabled:opacity-50 disabled:hover:translate-y-0 disabled:hover:shadow-none disabled:cursor-not-allowed"
              >
                <PlatformBadge platform={platformKey} size="md" />
                <span className="text-xs font-semibold text-foreground group-hover:text-primary transition-colors">
                  {isConnecting ? "Connecting..." : `Connect ${item.name}`}
                </span>
                {!item.enabled && item.comingSoonLabel && (
                  <span className="text-[10px] font-medium text-muted-foreground">
                    {item.comingSoonLabel}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Legacy Disconnect confirmation dialog */}
      {disconnectAccount && (
        <ConfirmDialog
          open={!!disconnectAccount}
          title={`Disconnect ${disconnectAccount.display_name}`}
          message={`Are you sure you want to disconnect ${disconnectAccount.display_name}? Scheduled posts on this channel will be paused.`}
          confirmLabel="Disconnect Channel"
          destructive
          busy={disconnecting}
          onConfirm={handleConfirmLegacyDisconnect}
          onCancel={() => setDisconnectAccount(null)}
        />
      )}

      {/* OAuth Connection Disconnect confirmation dialog */}
      {disconnectConnection && (
        <ConfirmDialog
          open={!!disconnectConnection}
          title={`Disconnect ${disconnectConnection.account_name || disconnectConnection.platform}`}
          message={`Are you sure you want to disconnect ${disconnectConnection.account_name || disconnectConnection.platform}? Its stored access tokens will be permanently removed.`}
          confirmLabel="Disconnect Channel"
          destructive
          busy={disconnecting}
          onConfirm={handleConfirmConnectionDisconnect}
          onCancel={() => setDisconnectConnection(null)}
        />
      )}
    </div>
  );
}
