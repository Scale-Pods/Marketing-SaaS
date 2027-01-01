import { AI_APP_SCOPE } from "@growth-os/shared";
import { appUrl } from "@/lib/server-only/ai-apps";

export const dynamic = "force-dynamic";

/** How signing in works here (RFC 8414). */
export const GET = () => {
  const at = appUrl();
  return Response.json({
    issuer: at,
    authorization_endpoint: `${at}/connect-ai`,
    token_endpoint: `${at}/connect-ai/token`,
    registration_endpoint: `${at}/connect-ai/register`,
    revocation_endpoint: `${at}/connect-ai/revoke`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    revocation_endpoint_auth_methods_supported: ["none"],
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
    scopes_supported: [AI_APP_SCOPE],
  });
};
