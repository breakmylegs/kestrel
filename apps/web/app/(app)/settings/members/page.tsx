import { can, identity, config } from '@kestrel/core';
import { requireCtx } from '@/lib/server/session';
import { boot } from '@/lib/server/runtime';
import { Panel } from '@/components/ui/primitives';
import { NoAccess } from '@/components/settings/no-access';
import { fmtDateTime } from '@/lib/format';
import { MembersTable, MappingEditor } from './members-client';

export const metadata = { title: 'Members and roles' };

export default async function MembersPage() {
  const ctx = await requireCtx();
  if (!can(ctx.actor, 'admin.roles')) return <NoAccess area="Members and roles" />;
  const { db } = await boot();
  const members = await identity.listMembers(db, ctx.actor);
  const mappings = await identity.listRoleMappings(db, ctx.actor);
  const tz = ctx.user.timezone;
  return (
    <div className="flex flex-col gap-4">
      <Panel title="Members" subtitle="People appear here after their first sign-in. There is no self-registration: a role must come from the identity provider or from an administrator.">
        <MembersTable me={ctx.user.id} rows={members.map((m) => ({ id: m.userId, name: m.name, email: m.email, role: m.role, roleSource: m.roleSource, lastLogin: m.lastLoginAt ? fmtDateTime(m.lastLoginAt, tz) : 'Never', disabled: !!m.disabledAt }))} />
      </Panel>
      <Panel title="Role mapping" subtitle={`Maps role or group names from ZITADEL (claim ${config().OIDC_ROLE_CLAIM}) to Kestrel roles. When several match, the most privileged wins.`}>
        <MappingEditor rows={mappings.map((m) => ({ claimValue: m.claimValue, role: m.role }))} />
      </Panel>
    </div>
  );
}
