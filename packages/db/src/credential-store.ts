import type { SupabaseClient } from "@supabase/supabase-js";

/** The login a direct social provider holds for one connected account (same shape as `ProviderCredentials` in @growth-os/social). */
export interface StoredLogin {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: Date | null;
  scopes: string[];
}

/**
 * Reads and writes the encrypted login of one connected account (Supabase Vault, through two service-role
 * functions). Needs the service role: used by server code and the worker only, never the browser.
 * It implements `CredentialStore` from @growth-os/social structurally (this package does not import it).
 */
export function supabaseCredentialStore(db: SupabaseClient) {
  return {
    async load(socialAccountId: string): Promise<StoredLogin | null> {
      const { data, error } = await db.rpc("social_credentials_load", { p_account: socialAccountId });
      if (error) throw new Error(`load channel login: ${error.message}`);
      const row = (data as { access_token: string; refresh_token: string | null; expires_at: string | null; scopes: string[] }[] | null)?.[0];
      if (!row) return null;
      return { accessToken: row.access_token, refreshToken: row.refresh_token, expiresAt: row.expires_at ? new Date(row.expires_at) : null, scopes: row.scopes ?? [] };
    },

    async save(socialAccountId: string, login: StoredLogin, opts: { replace: boolean }): Promise<void> {
      const { error } = await db.rpc("social_credentials_save", {
        p_account: socialAccountId,
        p_access: login.accessToken,
        p_refresh: login.refreshToken,
        p_expires: login.expiresAt ? login.expiresAt.toISOString() : null,
        p_scopes: login.scopes,
        p_replace: opts.replace,
      });
      // Never include the tokens in the message.
      if (error) throw new Error(`save channel login: ${error.message}`);
    },
  };
}
