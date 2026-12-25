# Google OAuth and Gmail setup

Gmail is a per-user connection, separate from signing in. Kestrel only sends mail a person has reviewed and confirmed.

## 1. Google Cloud project
1. https://console.cloud.google.com, create a project, for example `kestrel-recruiting`.
2. APIs and services, Library, enable **Gmail API**.

## 2. OAuth consent screen (Google Auth Platform)
1. Branding: app name "Kestrel", support email, app domain `kestrel.peterjkelly.com`, authorised domain `peterjkelly.com`.
2. Audience: **External**. While in **Testing**, add each recruiter's Google account as a test user (limit 100; refresh
   tokens for testing apps expire after 7 days, so users must reconnect weekly).
3. Data access, scopes: `openid`, `.../auth/userinfo.email` (shown as "email") and `https://www.googleapis.com/auth/gmail.send`.
   Do not add readonly, metadata, modify, compose or the full mail scope.
4. For long-lived use, publish to **Production**. `gmail.send` is a sensitive scope, so Google verification is required
   (privacy policy URL, a demo video of the consent and send flow). Until verified, users see an "unverified app" warning.

## 3. OAuth client
1. Clients, Create client, type **Web application**, name "Kestrel web".
2. Authorised redirect URI, exactly: `https://kestrel.peterjkelly.com/api/integrations/google/callback`.
3. No JavaScript origins are needed (the flow is server side, with state and PKCE).
4. Copy the client ID and client secret.

## 4. Give them to the server (owner)
Following Home Ops rule 15, inside the host's shell (`ssh pve` first):
```bash
umask 077; mkdir -p /root/kestrel; read -r u; read -rs p; printf '%s\n%s\n' "$u" "$p" > /root/kestrel/google.cred; unset u p; wc -l < /root/kestrel/google.cred
```
Line 1 is the client ID, line 2 the secret (want 2 lines). A Home Ops module then writes `GOOGLE_CLIENT_ID` into
`/opt/kestrel/kestrel.env` and the secret into `/opt/kestrel/secrets/google_client_secret`, and recreates the web colour.

## 5. Connect
Each recruiter: Settings, Integrations, Gmail, **Connect Gmail**. Kestrel requests offline access with
`include_granted_scopes`, stores the refresh token encrypted, shows the account, date and scopes, never the token.

## Reconnect
After a revocation or a testing-mode expiry, the card shows "Needs reconnection". Click **Reconnect Gmail**. If Google returns
no refresh token, remove Kestrel at https://myaccount.google.com/permissions and connect again.

## Revoke
- In Kestrel: **Disconnect** revokes the token at Google and deletes it locally.
- In Google: https://myaccount.google.com/permissions, remove Kestrel. The next send or test shows "Needs reconnection".

## Behaviour to know
Sends go through `users.messages.send` (no SMTP, no tracking). If Gmail does not confirm in time, the send is marked
"uncertain" and never retried automatically; check Sent mail and record the outcome on the candidate.

Future reply sync (reading mail metadata) is not built. It would need a separate consent screen, a minimal read scope and an
explicit opt-in; it must never be enabled silently.
