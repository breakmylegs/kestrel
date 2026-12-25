import { can } from '@kestrel/core';
import { requireCtx } from '@/lib/server/session';
import { PageHeader } from '@/components/ui/primitives';
import { SettingsNav, type SettingsLink } from '@/components/settings/settings-nav';

export default async function SettingsLayout({ children }: { children: React.ReactNode }) {
  const ctx = await requireCtx();
  const a = ctx.actor;
  const links: SettingsLink[] = [
    { href: '/settings/profile', label: 'Your preferences', icon: 'user-check', hint: 'Time zone and theme' },
    { href: '/settings/integrations', label: 'Integrations', icon: 'integration', hint: 'Gmail, Krisp, AI, sign-in' },
    ...(can(a, 'admin.settings') ? [{ href: '/settings/workspace', label: 'Workspace', icon: 'settings', hint: 'Thresholds and AI policy' } as SettingsLink] : []),
    ...(can(a, 'admin.roles') ? [{ href: '/settings/members', label: 'Members and roles', icon: 'people', hint: 'Role mapping from ZITADEL' } as SettingsLink] : []),
    ...(can(a, 'admin.retention') ? [{ href: '/settings/privacy', label: 'Privacy and retention', icon: 'shield', hint: 'Policy and review queue' } as SettingsLink] : []),
    ...(can(a, 'admin.audit') ? [{ href: '/settings/audit', label: 'Audit log', icon: 'activity', hint: 'Security events' } as SettingsLink] : []),
  ];
  return (
    <>
      <PageHeader title="Settings" subtitle="Your preferences, external connections and workspace policy. Every change here is recorded in the audit log." />
      <div className="grid gap-5 lg:grid-cols-[240px_minmax(0,1fr)]">
        <SettingsNav links={links} />
        <div className="min-w-0">{children}</div>
      </div>
    </>
  );
}
