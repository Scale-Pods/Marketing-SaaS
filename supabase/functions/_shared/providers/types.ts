export interface TokenSet {
  accessToken: string;
  refreshToken?: string;
  expiresIn?: number; // seconds
  scope?: string;
}
export interface AccountInfo {
  accountId: string;
  accountName: string;
}

export class ProviderOAuthError extends Error {
  reason: string;
  constructor(reason: string, message?: string) {
    super(message ?? reason);
    this.name = "ProviderOAuthError";
    this.reason = reason;
  }
}

export class RefreshRejectedError extends Error {
  constructor(message = "Refresh token rejected") {
    super(message);
    this.name = "RefreshRejectedError";
  }
}

export interface SocialProvider {
  platform: string;
  getConnectUrl(p: { state: string; redirectUri: string }): string;
  exchangeCode(p: { code: string; redirectUri: string }): Promise<TokenSet>;
  getAccountInfo(accessToken: string): Promise<AccountInfo>;
  refreshToken?(refreshToken: string): Promise<TokenSet>;
  revokeToken?(token: string): Promise<void>;
}