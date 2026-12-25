'use client';
import { useState } from 'react';
import { Avatar, Button, StatusBadge } from '@/components/ui/primitives';
import { Field, Input, Select } from '@/components/ui/fields';
import { useRun } from '@/components/settings/use-run';
import { setMemberRole, setRoleMapping } from '@/app/(app)/actions/settings';

const ROLES = [['workspace_admin', 'Workspace admin'], ['recruiter', 'Recruiter'], ['hiring_manager', 'Hiring manager'], ['read_only', 'Read only']] as const;
type Role = (typeof ROLES)[number][0];
const label = (r: string) => ROLES.find((x) => x[0] === r)?.[1] ?? r;

export function MembersTable({ me, rows }: { me: string; rows: { id: string; name: string; email: string | null; role: string; roleSource: string; lastLogin: string; disabled: boolean }[] }) {
  const { pending, exec } = useRun();
  if (!rows.length) return <p className="px-4 py-6 text-center text-[13px] text-muted">No one has signed in yet.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] text-[13px]">
        <caption className="sr-only">Workspace members</caption>
        <thead><tr className="border-b border-line text-left text-[11px] font-bold uppercase tracking-wide text-muted"><th className="px-4 py-2">Person</th><th className="px-2 py-2">Role</th><th className="px-2 py-2">Source</th><th className="hidden px-2 py-2 md:table-cell">Last sign-in</th><th className="px-4 py-2"><span className="sr-only">Change role</span></th></tr></thead>
        <tbody className="divide-y divide-line">
          {rows.map((m) => (
            <tr key={m.id} className="h-[52px]">
              <td className="px-4 py-2"><div className="flex items-center gap-2.5"><Avatar name={m.name} size={30} /><div className="min-w-0"><p className="truncate font-semibold">{m.name}{m.id === me && <span className="ml-1.5 text-[12px] font-normal text-muted">(you)</span>}</p><p className="truncate text-[12px] text-muted">{m.email ?? 'No email'}</p></div></div></td>
              <td className="px-2 py-2">{label(m.role)}{m.disabled && <StatusBadge tone="danger" className="ml-2">Disabled</StatusBadge>}</td>
              <td className="px-2 py-2"><StatusBadge tone={m.roleSource === 'manual' ? 'warn' : 'neutral'}>{m.roleSource === 'manual' ? 'Set by admin' : 'Identity provider'}</StatusBadge></td>
              <td className="hidden px-2 py-2 text-secondary md:table-cell">{m.lastLogin}</td>
              <td className="px-4 py-2 text-right">
                <Select aria-label={`Role for ${m.name}`} disabled={pending || m.id === me} defaultValue={m.roleSource === 'manual' ? m.role : 'idp'} className="!h-8 max-w-56 text-[13px]"
                  onChange={(e) => exec(() => setMemberRole(m.id, e.target.value as Role | 'idp'), { failTitle: 'Role not changed' })}>
                  <option value="idp">Use identity provider role</option>
                  {ROLES.map(([v, l]) => <option key={v} value={v}>Override: {l}</option>)}
                </Select>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function MappingEditor({ rows }: { rows: { claimValue: string; role: string }[] }) {
  const [claim, setClaim] = useState('');
  const [role, setRole] = useState<Role>('recruiter');
  const { pending, exec } = useRun();
  return (
    <div>
      <ul className="divide-y divide-line">
        {rows.map((r) => (
          <li key={r.claimValue} className="flex items-center gap-3 px-4 py-2.5">
            <code className="rounded-md border border-line bg-subtle px-2 py-0.5 font-mono text-[12.5px]">{r.claimValue}</code>
            <span className="text-muted">maps to</span>
            <span className="font-semibold">{label(r.role)}</span>
            <Button size="sm" variant="quiet" className="ml-auto" disabled={pending} onClick={() => exec(() => setRoleMapping(r.claimValue, null), { failTitle: 'Mapping not removed' })}>Remove</Button>
          </li>
        ))}
        {!rows.length && <li className="px-4 py-4 text-[13px] text-muted">No mappings. Nobody can sign in until at least one exists.</li>}
      </ul>
      <form className="grid gap-3 border-t border-line p-4 sm:grid-cols-[1fr_220px_auto] sm:items-end" onSubmit={(e) => {
        e.preventDefault();
        exec(() => setRoleMapping(claim, role), { failTitle: 'Mapping not saved', onOk: () => setClaim('') });
      }}>
        <Field label="Role or group name in ZITADEL" help="Exactly as the identity provider sends it, for example a project role key.">{(p) => <Input {...p} value={claim} onChange={(e) => setClaim(e.target.value)} required maxLength={120} />}</Field>
        <Field label="Kestrel role">{(p) => <Select {...p} value={role} onChange={(e) => setRole(e.target.value as Role)}>{ROLES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>}</Field>
        <Button type="submit" variant="primary" loading={pending} disabled={!claim.trim()}>Add mapping</Button>
      </form>
    </div>
  );
}
