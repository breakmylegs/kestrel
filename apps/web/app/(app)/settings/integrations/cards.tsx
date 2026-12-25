'use client';
import { useState } from 'react';
import { Button, ButtonLink, KeyValue, StatusBadge } from '@/components/ui/primitives';
import { ConfirmDialog } from '@/components/ui/overlays';
import { Field, Input } from '@/components/ui/fields';
import { Icon } from '@/components/ui/icon';
import { useToast } from '@/components/ui/toast';
import { useRun } from '@/components/settings/use-run';
import { testGmail, disconnectGmail, rotateWebhookSecret, removeKrisp, saveKrispKey, syncKrisp } from '@/app/(app)/actions/settings';

export function GmailActions({ connected, needsReconnect }: { connected: boolean; needsReconnect: boolean }) {
  const { pending, exec } = useRun();
  const toast = useToast();
  if (!connected) return <ButtonLink href="/api/integrations/google/start" variant="primary" icon="mail" prefetch={false}>Connect Gmail</ButtonLink>;
  return (
    <>
      <Button icon="refresh" loading={pending} onClick={() => exec(testGmail, {
        failTitle: 'Test did not run',
        onOk: (r) => r && (r.ok ? toast({ tone: 'ok', title: 'Gmail connection works', body: r.email ? `Connected as ${r.email}` : undefined }) : toast({ tone: 'warn', title: 'Gmail did not answer', body: r.detail })),
      })}>Test connection</Button>
      {needsReconnect && <ButtonLink href="/api/integrations/google/start" variant="primary" icon="refresh" prefetch={false}>Reconnect</ButtonLink>}
      <ConfirmDialog destructive title="Disconnect Gmail?" confirmLabel="Disconnect"
        body="Kestrel revokes its access with Google and deletes the stored token. Sent history stays on candidate records. You can connect again later."
        onConfirm={() => new Promise<void>((res) => exec(disconnectGmail, { failTitle: 'Gmail not disconnected', onOk: () => res() }))}
        trigger={<Button variant="destructive" icon="close">Disconnect</Button>} />
    </>
  );
}

type Hook = { id: string; hint: string | null; lastSuccessAt: string | null; createdAt: string };

export function KrispWebhookPanel({ scope, canManage, webhookUrl, active, lastEvent }: { scope: 'workspace' | 'user'; canManage: boolean; webhookUrl: string; active: Hook[]; lastEvent: string | null }) {
  const [secret, setSecret] = useState<string | null>(null);
  const { pending, exec } = useRun();
  const toast = useToast();
  const copy = async (text: string, what: string) => { try { await navigator.clipboard.writeText(text); toast({ tone: 'ok', title: `${what} copied` }); } catch { toast({ tone: 'warn', title: 'Copy failed', body: 'Select the text and copy it manually.' }); } };
  const title = scope === 'workspace' ? 'Workspace webhook' : 'Your personal webhook';
  return (
    <div>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-[13.5px] font-bold text-ink">{title}</h3>
          <p className="text-[12.5px] text-muted">{scope === 'workspace' ? 'One secret for the team. Krisp sends events to the address below with the secret in a header; it is never put in the URL.' : 'Events sent with your personal secret are owned by you, which helps match calls to you.'}</p>
        </div>
        {canManage && (
          active.length ? (
            <div className="flex gap-2">
              <ConfirmDialog title="Rotate the webhook secret?" confirmLabel="Rotate secret" body="The current secret stops working immediately. Update the header in Krisp straight after rotating, or events will be refused."
                onConfirm={() => new Promise<void>((res) => exec(() => rotateWebhookSecret(scope), { failTitle: 'Secret not rotated', onOk: (d) => { setSecret(d?.secret ?? null); res(); } }))}
                trigger={<Button size="sm" icon="refresh">Rotate secret</Button>} />
              <ConfirmDialog destructive title="Remove this webhook?" confirmLabel="Remove" body="Krisp events sent with this secret will be refused. Calls already received stay in Kestrel."
                onConfirm={() => new Promise<void>((res) => exec(() => removeKrisp('krisp_webhook', scope), { failTitle: 'Not removed', onOk: () => { setSecret(null); res(); } }))}
                trigger={<Button size="sm" variant="destructive">Remove</Button>} />
            </div>
          ) : <Button size="sm" variant="primary" icon="key" loading={pending} onClick={() => exec(() => rotateWebhookSecret(scope), { failTitle: 'Secret not created', onOk: (d) => setSecret(d?.secret ?? null) })}>Generate secret</Button>
        )}
      </div>
      {secret && (
        <div role="status" className="mt-3 rounded-[10px] border border-warn/30 bg-warn-bg p-3">
          <p className="flex items-center gap-1.5 text-[13px] font-bold text-warn"><Icon name="alert" size={16} />Copy this secret now. It will not be shown again.</p>
          <div className="mt-2 grid gap-2 text-[12.5px]">
            <CopyRow label="Webhook URL" value={webhookUrl} onCopy={copy} />
            <CopyRow label="Header" value={`Authorization: Bearer ${secret}`} onCopy={copy} />
            <CopyRow label="Or header" value={`X-Api-Key: ${secret}`} onCopy={copy} />
          </div>
          <Button size="sm" className="mt-2" onClick={() => setSecret(null)}>I have saved it</Button>
        </div>
      )}
      {active.length > 0 ? (
        <div className="mt-3 space-y-2">
          <CopyRow label="Webhook URL" value={webhookUrl} onCopy={copy} />
          {active.map((h) => (
            <div key={h.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px] text-secondary">
              <StatusBadge tone="ok">Configured</StatusBadge>
              <span>Secret ending <span className="font-semibold text-ink">{h.hint ?? '????'}</span></span>
              <span>Created {h.createdAt}</span>
              <span>Last event {h.lastSuccessAt ?? 'not received yet'}</span>
            </div>
          ))}
          {lastEvent && scope === 'workspace' && <p className="text-[12px] text-muted">Most recent webhook received: {lastEvent}</p>}
        </div>
      ) : !canManage ? <p className="mt-2 text-[12.5px] text-muted">Not configured. A workspace administrator can generate the secret.</p> : null}
    </div>
  );
}

function CopyRow({ label, value, onCopy }: { label: string; value: string; onCopy: (v: string, what: string) => void }) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <span className="w-24 shrink-0 text-muted">{label}</span>
      <code className="min-w-0 flex-1 truncate rounded-md border border-line bg-surface px-2 py-1 font-mono text-[12px] text-ink">{value}</code>
      <button type="button" onClick={() => onCopy(value, label)} className="grid size-8 shrink-0 place-items-center rounded-md border border-line text-secondary hover:bg-subtle" aria-label={`Copy ${label}`}><Icon name="copy" size={16} /></button>
    </div>
  );
}

export function KrispApiPanel({ connection }: { connection: { hint: string | null; status: string; expiresAt: string | null; lastSuccessAt: string | null; lastError: string | null } | null }) {
  const [key, setKey] = useState('');
  const [expires, setExpires] = useState('');
  const { pending, exec } = useRun();
  const toast = useToast();
  return (
    <div>
      <h3 className="text-[13.5px] font-bold text-ink">Your Krisp API key</h3>
      <p className="text-[12.5px] text-muted">Optional fallback that lets you pull your recent meetings on demand. Prefer a read-only key. It is checked with Krisp, stored encrypted, and only its last four characters are shown.</p>
      {connection ? (
        <div className="mt-3">
          <KeyValue items={[
            ['Key', `Ending ${connection.hint ?? '????'}`],
            ['Status', connection.status === 'connected' ? 'Connected' : 'Needs reconnection'],
            ['Expires', connection.expiresAt ?? 'Not supplied'],
            ['Last successful sync', connection.lastSuccessAt ?? 'Not yet'],
            ['Last problem', connection.lastError ?? 'None'],
          ]} />
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" icon="refresh" loading={pending} onClick={() => exec(syncKrisp, { failTitle: 'Sync failed', onOk: (d) => toast({ tone: 'ok', title: 'Krisp synced', body: `${d?.imported ?? 0} meetings checked from the last 14 days.` }) })}>Sync recent meetings</Button>
            <ConfirmDialog destructive title="Delete your Krisp API key?" confirmLabel="Delete key" body="Kestrel deletes the stored key. Calls already imported stay. Revoke the key in Krisp too if you no longer need it."
              onConfirm={() => new Promise<void>((res) => exec(() => removeKrisp('krisp_api', 'user'), { failTitle: 'Key not deleted', onOk: () => res() }))}
              trigger={<Button size="sm" variant="destructive" icon="trash">Delete key</Button>} />
          </div>
        </div>
      ) : (
        <form className="mt-3 grid max-w-xl gap-3 sm:grid-cols-[1fr_180px_auto] sm:items-end" onSubmit={(e) => {
          e.preventDefault();
          exec(() => saveKrispKey(key, expires || null), { failTitle: 'Key not saved', onOk: () => { setKey(''); setExpires(''); } });
        }}>
          <Field label="API key">{(p) => <Input {...p} type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} required minLength={10} />}</Field>
          <Field label="Expiry (optional)">{(p) => <Input {...p} type="date" value={expires} onChange={(e) => setExpires(e.target.value)} />}</Field>
          <Button type="submit" variant="primary" loading={pending} disabled={key.trim().length < 10}>Save key</Button>
        </form>
      )}
    </div>
  );
}
