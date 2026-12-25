import { and, eq, sql } from 'drizzle-orm';
import { schema } from '@kestrel/db';
import { config, can, outreach, krisp, reports, ai, redaction, providers } from '@kestrel/core';
import { requireCtx } from '@/lib/server/session';
import { boot } from '@/lib/server/runtime';
import { AlertBanner, KeyValue } from '@/components/ui/primitives';
import { IntegrationCard } from '@/components/settings/integration-card';
import { oidcConfigured } from '@/lib/server/oidc';
import { fmtDateTime, ago } from '@/lib/format';
import { GmailActions, KrispWebhookPanel, KrispApiPanel } from './cards';

export const metadata = { title: 'Integrations' };

const GOOGLE_ERRORS: Record<string, string> = {
  access_denied: 'You cancelled the Google consent screen. Nothing was connected.',
  state: 'The Google connection link expired or was already used. Start again.',
  not_configured: 'Google OAuth is not configured for this installation.',
  no_send_scope: 'Google did not grant permission to send email. Connect again and allow sending on your behalf.',
  exchange: 'Google’s answer could not be verified. Nothing was connected. Try again.',
  no_offline: 'Google did not return an offline token. Remove Kestrel in your Google account permissions, then connect again.',
};

const AI_KINDS: [string, string][] = [
  ['criteria_extraction', 'Suggesting job criteria'], ['cv_assessment', 'CV evidence assessment'], ['call_assessment', 'Call transcript assessment'],
  ['draft', 'Outreach drafting'], ['reply_classification', 'Classifying a pasted reply'],
];

export default async function IntegrationsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireCtx();
  const sp = await searchParams;
  const { db } = await boot();
  const cfg = config();
  const tz = ctx.user.timezone;
  const a = ctx.actor;
  const ws = (await db.select().from(schema.workspace).where(eq(schema.workspace.id, a.workspaceId)))[0]!;

  const gmail = await outreach.gmailConnection(db, a.workspaceId, a.userId);
  const googleConfigured = providers().google.configured();
  const gmailHealth = await reports.providerHealth(db, a.workspaceId, 'google');
  const hooks = await krisp.webhookStatus(db, a);
  const workspaceHooks = hooks.filter((h) => !h.userId);
  const myHook = hooks.find((h) => h.userId === a.userId) ?? null;
  const [krispApi] = await db.select().from(schema.integrationConnection).where(and(eq(schema.integrationConnection.workspaceId, a.workspaceId), eq(schema.integrationConnection.userId, a.userId),
    eq(schema.integrationConnection.provider, 'krisp_api'), sql`${schema.integrationConnection.status} <> 'disconnected'`));
  const lastWebhook = ((await db.execute(sql`select max(received_at) as at from krisp_webhook_event where workspace_id = ${a.workspaceId}`)) as unknown as { rows: { at: string | null }[] }).rows?.[0]?.at ?? null;
  const aiState = ai.aiAvailability(ws);
  const aiHealth = await reports.providerHealth(db, a.workspaceId, 'ai');
  const webhookUrl = `${cfg.APP_PUBLIC_URL.replace(/\/$/, '')}/api/webhooks/krisp/${ws.slug}`;

  const gmailState = !googleConfigured ? 'Not configured' : !gmail ? 'Not connected' : gmail.status === 'connected' ? 'Connected' : 'Needs reconnection';
  const krispState = workspaceHooks.length || myHook || krispApi ? (krispApi && krispApi.status !== 'connected' ? 'Needs reconnection' : 'Connected') : 'Not connected';
  const aiFailingLast = aiHealth.fail_at && (!aiHealth.ok_at || aiHealth.fail_at > aiHealth.ok_at);
  const providerName = { litellm: 'LiteLLM gateway (home lab)', openai: 'OpenAI API (direct)', anthropic: 'Anthropic API (direct)', none: 'Switched off' }[cfg.AI_PROVIDER];

  return (
    <div className="flex flex-col gap-4">
      {sp.google === 'connected' && <AlertBanner tone="ok" title="Gmail connected">You can now send reviewed emails from Kestrel. Each send still needs your confirmation.</AlertBanner>}
      {sp.google_error && <AlertBanner tone="danger" title="Gmail was not connected">{GOOGLE_ERRORS[sp.google_error] ?? 'The connection did not complete. Nothing was changed.'}</AlertBanner>}

      <IntegrationCard id="gmail" icon="mail" name="Gmail" state={gmailState}
        purpose="Sends emails you have reviewed and confirmed, from your own Google account. Uses only the gmail.send permission: Kestrel cannot read your mailbox."
        actions={googleConfigured && can(a, 'integration.own') && <GmailActions connected={!!gmail} needsReconnect={!!gmail && gmail.status !== 'connected'} />}>
        {!googleConfigured ? (
          <div className="text-[13px] text-secondary">
            <p className="font-semibold text-ink">Google OAuth is not configured for this installation.</p>
            <ol className="mt-1.5 list-decimal space-y-0.5 pl-5">
              <li>Create a Google Cloud project, enable the Gmail API and configure the OAuth consent screen.</li>
              <li>Create a web OAuth client with the redirect URI <code className="rounded bg-subtle px-1">{cfg.GOOGLE_REDIRECT_URI || `${cfg.APP_PUBLIC_URL}/api/integrations/google/callback`}</code>.</li>
              <li>An administrator sets GOOGLE_CLIENT_ID and the client secret file on the server, then restarts Kestrel.</li>
            </ol>
            <p className="mt-1.5 text-muted">The full procedure is in docs/GOOGLE_OAUTH_SETUP.md.</p>
          </div>
        ) : gmail ? (
          <KeyValue items={[
            ['Connected account', gmail.accountEmail],
            ['Connected', fmtDateTime(gmail.connectedAt, tz)],
            ['Granted permissions', gmail.scopes.length ? gmail.scopes.map((s) => s.replace('https://www.googleapis.com/auth/', '')).join(', ') : null],
            ['Last successful use', gmail.lastSuccessAt ? `${fmtDateTime(gmail.lastSuccessAt, tz)} (${ago(gmail.lastSuccessAt)})` : 'Not used yet'],
            ['Last problem', gmail.lastErrorAt ? `${fmtDateTime(gmail.lastErrorAt, tz)}: ${gmail.lastError ?? 'error'}` : 'None'],
            ['Failures in 7 days', String(gmailHealth.failures_7d)],
          ]} />
        ) : <p className="text-[13px] text-muted">Not connected. Connect once; the connection is stored encrypted and survives restarts. You can disconnect at any time here or in your Google account.</p>}
      </IntegrationCard>

      <IntegrationCard id="krisp" icon="microphone" name="Krisp Meeting Assistant" state={krispState}
        purpose="Receives meeting transcripts, notes and action items. Calls are matched to candidates only when it is unambiguous; everything else waits in the unmatched calls queue.">
        <div className="flex flex-col gap-5">
          <KrispWebhookPanel scope="workspace" canManage={can(a, 'integration.admin')} webhookUrl={webhookUrl}
            active={workspaceHooks.map((h) => ({ id: h.id, hint: h.hint, lastSuccessAt: h.lastSuccessAt ? fmtDateTime(h.lastSuccessAt, tz) : null, createdAt: fmtDateTime(h.createdAt, tz) }))}
            lastEvent={lastWebhook ? `${fmtDateTime(lastWebhook, tz)} (${ago(lastWebhook)})` : null} />
          {can(a, 'integration.own') && (
            <KrispWebhookPanel scope="user" canManage webhookUrl={webhookUrl}
              active={myHook ? [{ id: myHook.id, hint: myHook.hint, lastSuccessAt: myHook.lastSuccessAt ? fmtDateTime(myHook.lastSuccessAt, tz) : null, createdAt: fmtDateTime(myHook.createdAt, tz) }] : []} lastEvent={null} />
          )}
          {can(a, 'integration.own') && (
            <KrispApiPanel connection={krispApi ? {
              hint: krispApi.secretHint, status: krispApi.status, expiresAt: krispApi.expiresAt ? fmtDateTime(krispApi.expiresAt, tz) : null,
              lastSuccessAt: krispApi.lastSuccessAt ? `${fmtDateTime(krispApi.lastSuccessAt, tz)} (${ago(krispApi.lastSuccessAt)})` : null, lastError: krispApi.lastError,
            } : null} />
          )}
        </div>
      </IntegrationCard>

      <IntegrationCard id="ai" icon="sparkles" name="AI decision support" state={!aiState.available ? (cfg.AI_PROVIDER === 'none' || ws.settings.aiEnabled === false ? 'Disabled' : 'Not configured') : aiFailingLast ? 'Needs reconnection' : 'Healthy'}
        purpose="Optional. Suggests criteria, drafts messages and assesses evidence for human review. The CRM works normally when AI is unavailable.">
        <div className="grid gap-5 lg:grid-cols-2">
          <div>
            <KeyValue items={[
              ['Provider', providerName],
              ['Analysis model', cfg.AI_MODEL_ANALYSIS],
              ['Drafting model', cfg.AI_MODEL_DRAFTING],
              ['Status', aiState.available ? 'Available' : aiState.reason],
              ['Last success', aiHealth.ok_at ? `${fmtDateTime(aiHealth.ok_at, tz)} (${ago(aiHealth.ok_at)})` : 'No requests yet'],
              ['Last failure', aiHealth.fail_at ? `${fmtDateTime(aiHealth.fail_at, tz)}${aiHealth.last_code ? ` (${aiHealth.last_code.replace(/_/g, ' ')})` : ''}` : 'None'],
            ]} />
            <p className="mt-3 text-[12.5px] text-muted">The provider and its address are set by the server environment only, so they cannot be changed from this page. Requests never use tools, web search or stored conversations.</p>
          </div>
          <div>
            <p className="text-[12.5px] font-bold uppercase tracking-wide text-muted">What is sent, by task</p>
            <dl className="mt-2 space-y-2 text-[13px]">
              {AI_KINDS.map(([k, label]) => (
                <div key={k}><dt className="font-semibold text-ink">{label}</dt><dd className="text-secondary">{redaction.categoriesFor(k).join('; ')}</dd></div>
              ))}
            </dl>
            <p className="mt-2 text-[12px] text-muted">Contact details, addresses, dates of birth and personal-detail lines are removed before sending, and names are replaced with CANDIDATE. Through the LiteLLM gateway, text passes to the gateway&rsquo;s configured upstream model provider.</p>
          </div>
        </div>
      </IntegrationCard>

      <IntegrationCard id="zitadel" icon="shield" name="ZITADEL sign-in" state={oidcConfigured() ? 'Healthy' : 'Not configured'}
        purpose="Single sign-on through OpenID Connect with PKCE. Multi-factor authentication and recovery are enforced by ZITADEL policy.">
        <KeyValue items={[
          ['Issuer', cfg.OIDC_ISSUER || null],
          ['Client ID', cfg.OIDC_CLIENT_ID || null],
          ['Role claim', cfg.OIDC_ROLE_CLAIM],
          ['Redirect URI', `${cfg.APP_PUBLIC_URL.replace(/\/$/, '')}/api/auth/callback`],
          ['Your session', 'Signed in'],
        ]} />
      </IntegrationCard>
    </div>
  );
}
