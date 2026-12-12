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
export interface SocialProvider {
  platform: string;
  getConnectUrl(p: { state: string; redirectUri: string }): string;
  exchangeCode(p: { code: string; redirectUri: string }): Promise<TokenSet>;
  getAccountInfo(accessToken: string): Promise<AccountInfo>;
}