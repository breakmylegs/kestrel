'use client';
import { useState } from 'react';
import { Field, Input, Switch } from '@/components/ui/fields';
import { Button } from '@/components/ui/primitives';
import { useRun } from '@/components/settings/use-run';
import { saveWorkspaceSettings } from '@/app/(app)/actions/settings';

type S = { stalledDays: number; linkedinNoteLimit: number; linkedinMessageLimit: number; blockAiOnUnknownConsent: boolean; rawPayloadRetentionDays: number; aiEnabled: boolean };

export function WorkspaceForm({ initial }: { initial: S }) {
  const [s, set] = useState<S>(initial);
  const { pending, exec } = useRun();
  const num = (k: keyof S) => (e: React.ChangeEvent<HTMLInputElement>) => set({ ...s, [k]: Number(e.target.value) });
  return (
    <form className="flex max-w-2xl flex-col gap-5" onSubmit={(e) => { e.preventDefault(); exec(() => saveWorkspaceSettings(s), { failTitle: 'Settings not saved' }); }}>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Stalled after (days)" help="Open opportunities with no activity for longer appear as stalled.">{(p) => <Input {...p} type="number" min={1} max={120} value={s.stalledDays} onChange={num('stalledDays')} />}</Field>
        <Field label="LinkedIn note limit" help="Characters shown as guidance for connection notes.">{(p) => <Input {...p} type="number" min={50} max={2000} value={s.linkedinNoteLimit} onChange={num('linkedinNoteLimit')} />}</Field>
        <Field label="LinkedIn message limit" help="Guidance for messages and InMail.">{(p) => <Input {...p} type="number" min={100} max={8000} value={s.linkedinMessageLimit} onChange={num('linkedinMessageLimit')} />}</Field>
      </div>
      <Field label="Keep raw Krisp payloads (days)" help="Encrypted copies kept only for troubleshooting, then deleted. Normalised call data follows the candidate's retention.">
        {(p) => <Input {...p} type="number" min={0} max={30} value={s.rawPayloadRetentionDays} onChange={num('rawPayloadRetentionDays')} className="max-w-40" />}
      </Field>
      <ToggleRow label="AI decision support" help="When off, no AI requests are made. Everything else keeps working." checked={s.aiEnabled} onChange={(v) => set({ ...s, aiEnabled: v })} />
      <ToggleRow label="Block call analysis when recording consent is unknown" help="Recommended. Kestrel records the consent state you enter; it does not obtain legal consent itself." checked={s.blockAiOnUnknownConsent} onChange={(v) => set({ ...s, blockAiOnUnknownConsent: v })} />
      <div><Button type="submit" variant="primary" loading={pending}>Save workspace settings</Button></div>
    </form>
  );
}

function ToggleRow({ label, help, checked, onChange }: { label: string; help: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-start justify-between gap-4 rounded-[10px] border border-line px-3.5 py-3">
      <div><p className="text-[13.5px] font-semibold text-ink">{label}</p><p className="text-[12.5px] text-muted">{help}</p></div>
      <Switch checked={checked} onChange={onChange} label={label} />
    </div>
  );
}
