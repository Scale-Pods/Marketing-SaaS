import { AI_APP_SCOPE } from "@growth-os/shared";
import { appUrl, mcpUrl } from "@/lib/server-only/ai-apps";

export const dynamic = "force-dynamic";

/** Tells an AI app where it gets its keys (RFC 9728). */
export const GET = () => Response.json({ resource: mcpUrl(), authorization_servers: [appUrl()], scopes_supported: [AI_APP_SCOPE], bearer_methods_supported: ["header"], resource_name: "Growth OS" });
