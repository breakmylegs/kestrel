import { OAuth2Client, CodeChallengeMethod } from 'google-auth-library';
import { gmail } from '@googleapis/gmail';
import { config, GmailError, type GoogleProvider } from '@kestrel/core';

export const GMAIL_SEND_SCOPE = 'https://www.googleapis.com/auth/gmail.send';
// Only gmail.send, plus the identity scopes needed to show which account is connected. Never readonly, modify,
// compose, metadata or the full mail scope in this release.
const SCOPES = ['openid', 'email', GMAIL_SEND_SCOPE];

function client() {
  const c = config();
  if (!c.GOOGLE_CLIENT_ID || !c.googleClientSecret || !c.GOOGLE_REDIRECT_URI) throw new GmailError('not_configured', 'Google OAuth is not configured');
  return new OAuth2Client({ clientId: c.GOOGLE_CLIENT_ID, clientSecret: c.googleClientSecret, redirectUri: c.GOOGLE_REDIRECT_URI });
}

function classify(e: unknown): GmailError {
  const err = e as { code?: number | string; status?: number; response?: { status?: number; data?: { error?: string } }; message?: string };
  const status = Number(err.response?.status ?? err.status ?? err.code ?? 0);
  const msg = String(err.message ?? '') + ' ' + String(err.response?.data?.error ?? '');
  if (/invalid_grant|revoked|unauthorized_client/i.test(msg) || status === 401) return new GmailError('revoked', 'Google access was revoked or expired');
  if (status >= 400 && status < 500) return new GmailError('rejected', `Gmail rejected the message (${status})`);
  // Timeouts, resets and 5xx: the message may have been accepted.
  return new GmailError('ambiguous', 'Gmail did not confirm the send');
}

export class GoogleGmailProvider implements GoogleProvider {
  configured() { const c = config(); return !!(c.GOOGLE_CLIENT_ID && c.googleClientSecret && c.GOOGLE_REDIRECT_URI); }

  authUrl(state: string, codeChallenge: string, loginHint?: string) {
    return client().generateAuthUrl({
      access_type: 'offline', include_granted_scopes: true, scope: SCOPES, state, code_challenge: codeChallenge,
      code_challenge_method: CodeChallengeMethod.S256, prompt: 'consent', login_hint: loginHint,
    });
  }

  async exchange(code: string, codeVerifier: string) {
    const c = client();
    const { tokens } = await c.getToken({ code, codeVerifier });
    let email: string | undefined;
    if (tokens.id_token) {
      const ticket = await c.verifyIdToken({ idToken: tokens.id_token, audience: config().GOOGLE_CLIENT_ID });
      email = ticket.getPayload()?.email ?? undefined;
    }
    return { refreshToken: tokens.refresh_token ?? undefined, accessToken: tokens.access_token ?? '', scopes: (tokens.scope ?? '').split(/\s+/).filter(Boolean), email };
  }

  private gm(refreshToken: string) {
    const c = client();
    c.setCredentials({ refresh_token: refreshToken });
    return gmail({ version: 'v1', auth: c });
  }

  async send(refreshToken: string, rawMime: string) {
    try {
      const res = await this.gm(refreshToken).users.messages.send({ userId: 'me', requestBody: { raw: Buffer.from(rawMime, 'utf8').toString('base64url') } }, { timeout: 30_000, retry: false });
      if (!res.data.id) throw new GmailError('ambiguous', 'Gmail returned no message id');
      return { id: res.data.id, threadId: res.data.threadId ?? undefined };
    } catch (e) { throw e instanceof GmailError ? e : classify(e); }
  }

  async profileEmail(refreshToken: string) {
    // gmail.send cannot read the mailbox profile, so the connected address comes from the OpenID userinfo.
    try {
      const c = client();
      c.setCredentials({ refresh_token: refreshToken });
      const { token } = await c.getAccessToken();
      const info = await c.getTokenInfo(token!);
      if (!info.scopes.includes(GMAIL_SEND_SCOPE)) throw new GmailError('revoked', 'gmail.send is no longer granted');
      return info.email ?? '';
    } catch (e) { throw e instanceof GmailError ? e : classify(e); }
  }

  async revoke(refreshToken: string) {
    await client().revokeToken(refreshToken);
  }
}
