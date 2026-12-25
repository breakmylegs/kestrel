import 'server-only';
import * as client from 'openid-client';
import { config } from '@kestrel/core';

// ZITADEL through openid-client: Authorization Code with PKCE (S256), state and nonce; the library validates the
// ID token signature (JWKS), issuer, audience, expiry and nonce.

let cached: { cfg: client.Configuration; at: number } | null = null;

export function oidcConfigured() {
  const c = config();
  return !!(c.OIDC_ISSUER && c.OIDC_CLIENT_ID && c.oidcClientSecret);
}

export async function oidc(): Promise<client.Configuration> {
  if (cached && Date.now() - cached.at < 3600_000) return cached.cfg;
  const c = config();
  const cfg = await client.discovery(new URL(c.OIDC_ISSUER), c.OIDC_CLIENT_ID, c.oidcClientSecret, client.ClientSecretBasic(c.oidcClientSecret!));
  cached = { cfg, at: Date.now() };
  return cfg;
}

export function redirectUri() {
  return new URL('/api/auth/callback', config().APP_PUBLIC_URL).toString();
}

export { client };
