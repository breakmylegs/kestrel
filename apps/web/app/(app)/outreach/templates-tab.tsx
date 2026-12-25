'use client';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import type { Channel } from '@kestrel/db';
import { Panel, EmptyState, StatusBadge, Button, cx } from '@/components/ui/primitives';
import { Field, Input, Textarea, Select } from '@/components/ui/fields';
import { Modal, Drawer } from '@/components/ui/overlays';
import { useToast } from '@/components/ui/toast';
import { CHANNEL_LABEL } from '@/lib/format';
import { saveTemplate, setTemplateActive, templateHistory, getTemplate } from '@/app/(app)/actions/outreach';

type Tpl = { id: string; name: string; channel: string; purpose: string | null; scope: string; active: boolean; current_version: number; subject: string | null; body: string; owner_name: string | null; sent: number; replied: number; positive: number };
type Form = { id: string | null; name: string; channel: Channel; purpose: string; subject: string; body: string; scope: 'personal' | 'shared'; active: boolean };
const blank: Form = { id: null, name: '', channel: 'linkedin_connection', purpose: '', subject: '', body: '', scope: 'shared', active: true };
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : '-');

export function TemplatesTab({ templates, variables, canEdit }: { templates: Tpl[]; variables: string[]; canEdit: boolean }) {
  const [form, setForm] = useState<Form | null>(null);
  const [history, setHistory] = useState<{ name: string; versions: { version: number; subject: string | null; body: string; createdAt: string }[] } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const toast = useToast();
  const router = useRouter();
  const unknown = form ? [...new Set([...(form.body + ' ' + form.subject).matchAll(/\{\{\s*([a-z_]+)\s*\}\}/g)].map((m) => m[1]!))].filter((v) => !variables.includes(v)) : [];

  const open = (t?: Tpl) => start(async () => {
    setErr(null);
    if (!t) { setForm(blank); return; }
    const r = await getTemplate(t.id);
    if (!r.ok) { toast({ tone: 'danger', title: 'Template not loaded', body: r.error }); return; }
    const d = r.data!;
    setForm({ id: d.id, name: d.name, channel: d.channel, purpose: d.purpose ?? '', subject: d.subject ?? '', body: d.body, scope: d.scope, active: d.active });
  });

  return (
    <Panel title="Templates" subtitle="Reusable messages with variables. Every save creates a new version; response metrics come from recorded replies, never from tracking."
      actions={canEdit && <Button variant="primary" size="sm" icon="plus" onClick={() => open()}>New template</Button>}>
      {templates.length === 0 ? <EmptyState compact title="No templates yet" body="Templates keep good messages consistent. Variables such as {{first_name}} are filled from the record." action={canEdit && <Button size="sm" variant="primary" icon="plus" onClick={() => open()}>New template</Button>} /> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-[13px]">
            <caption className="sr-only">Outreach templates</caption>
            <thead><tr className="border-b border-line text-left text-[11px] font-bold uppercase tracking-wide text-muted">
              <th className="px-4 py-2">Template</th><th className="px-2 py-2">Channel</th><th className="px-2 py-2">Scope</th><th className="px-2 py-2 text-right">Version</th>
              <th className="px-2 py-2 text-right" title="Messages sent or marked sent using this template">Sent</th><th className="px-2 py-2 text-right" title="Share of those messages with a recorded reply">Reply rate</th><th className="px-2 py-2 text-right" title="Share with a recorded positive reply">Positive</th><th className="px-4 py-2"><span className="sr-only">Actions</span></th>
            </tr></thead>
            <tbody className="divide-y divide-line">
              {templates.map((t) => (
                <tr key={t.id} className={cx('h-[52px] hover:bg-subtle', !t.active && 'opacity-60')}>
                  <td className="px-4 py-2"><p className="font-semibold text-ink">{t.name}</p><p className="text-[12px] text-muted">{t.purpose ?? 'No purpose recorded'}</p></td>
                  <td className="px-2 py-2 text-secondary">{CHANNEL_LABEL[t.channel] ?? t.channel}</td>
                  <td className="px-2 py-2">{t.scope === 'shared' ? 'Shared' : 'Personal'}{!t.active && <StatusBadge tone="neutral" className="ml-2">Inactive</StatusBadge>}</td>
                  <td className="px-2 py-2 text-right tabular">v{t.current_version}</td>
                  <td className="px-2 py-2 text-right tabular">{t.sent}</td>
                  <td className="px-2 py-2 text-right tabular">{pct(t.replied, t.sent)}</td>
                  <td className="px-2 py-2 text-right tabular">{pct(t.positive, t.sent)}</td>
                  <td className="whitespace-nowrap px-4 py-2 text-right">
                    <Button size="sm" variant="quiet" onClick={() => start(async () => { const r = await templateHistory(t.id); if (r.ok) setHistory({ name: t.name, versions: r.data! }); })}>History</Button>
                    {canEdit && <Button size="sm" variant="quiet" icon="edit" onClick={() => open(t)}>Edit</Button>}
                    {canEdit && <Button size="sm" variant="quiet" onClick={() => start(async () => { const r = await setTemplateActive(t.id, !t.active); if (!r.ok) toast({ tone: 'danger', title: 'Not changed', body: r.error }); router.refresh(); })}>{t.active ? 'Deactivate' : 'Activate'}</Button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {form && (
        <Modal open onOpenChange={(o) => !o && setForm(null)} wide title={form.id ? 'Edit template' : 'New template'} description={form.id ? 'Saving creates a new version; earlier versions stay in the history.' : undefined}
          footer={<><Button variant="secondary" onClick={() => setForm(null)}>Cancel</Button><Button variant="primary" loading={pending} disabled={unknown.length > 0} onClick={() => start(async () => {
            setErr(null);
            const r = await saveTemplate({ name: form.name, channel: form.channel, purpose: form.purpose || null, subject: form.channel.startsWith('linkedin') ? null : form.subject || null, body: form.body, scope: form.scope, active: form.active }, form.id);
            if (!r.ok) { setErr(r.error); return; }
            toast({ tone: 'ok', title: 'Template saved' }); setForm(null); router.refresh();
          })}>Save template</Button></>}>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Name" required>{(p) => <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} maxLength={120} {...p} />}</Field>
            <Field label="Channel">{(p) => <Select value={form.channel} onChange={(e) => setForm({ ...form, channel: e.target.value as Channel })} {...p}>{Object.entries(CHANNEL_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>}</Field>
            <Field label="Purpose">{(p) => <Input value={form.purpose} onChange={(e) => setForm({ ...form, purpose: e.target.value })} maxLength={300} {...p} />}</Field>
            <Field label="Who can use it">{(p) => <Select value={form.scope} onChange={(e) => setForm({ ...form, scope: e.target.value as 'shared' })} {...p}><option value="shared">Everyone in the workspace</option><option value="personal">Only me</option></Select>}</Field>
          </div>
          {!form.channel.startsWith('linkedin') && <Field className="mt-3" label="Subject">{(p) => <Input value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} maxLength={250} {...p} />}</Field>}
          <Field className="mt-3" label="Body" required error={unknown.length ? `Unknown variables: ${unknown.join(', ')}` : null}
            help={<>Variables: {variables.map((v) => <code key={v} className="mr-1 rounded bg-subtle px-1 text-[11.5px]">{`{{${v}}}`}</code>)}</>}>
            {(p) => <Textarea rows={9} value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} {...p} />}
          </Field>
          {err && <p role="alert" className="mt-3 text-[13px] text-danger">{err}</p>}
        </Modal>
      )}

      <Drawer open={!!history} onOpenChange={(o) => !o && setHistory(null)} title={`Version history: ${history?.name ?? ''}`}>
        <ol className="space-y-3">
          {history?.versions.map((v) => (
            <li key={v.version} className="rounded-lg border border-line p-3">
              <p className="text-[12px] font-bold text-muted">Version {v.version} · {new Date(v.createdAt).toLocaleString('en-GB')}</p>
              {v.subject && <p className="mt-1 text-[13px] font-semibold">{v.subject}</p>}
              <p className="mt-1 whitespace-pre-line text-[13px] text-secondary">{v.body}</p>
            </li>
          ))}
        </ol>
      </Drawer>
    </Panel>
  );
}
