import { eq } from 'drizzle-orm';
import { schema } from '@kestrel/db';
import { requireCtx } from '@/lib/server/session';
import { boot } from '@/lib/server/runtime';
import { Panel, KeyValue } from '@/components/ui/primitives';
import { ROLE_LABEL, fmtDateTime } from '@/lib/format';
import { PreferencesForm } from './preferences-form';

export const metadata = { title: 'Your preferences' };

export default async function ProfilePage() {
  const ctx = await requireCtx();
  const { db } = await boot();
  const [u] = await db.select({ issuer: schema.appUser.issuer, lastLoginAt: schema.appUser.lastLoginAt }).from(schema.appUser).where(eq(schema.appUser.id, ctx.user.id));
  const zones = Intl.supportedValuesOf('timeZone');
  return (
    <div className="flex flex-col gap-4">
      <Panel title="Display" subtitle="Dates and times are stored in UTC and shown in your time zone.">
        <div className="p-4"><PreferencesForm timezone={ctx.user.timezone} theme={ctx.user.theme} zones={zones} /></div>
      </Panel>
      <Panel title="Your identity" subtitle="Managed by your organisation's identity provider. Kestrel stores no password.">
        <div className="p-4">
          <KeyValue items={[
            ['Name', ctx.user.name],
            ['Email', ctx.user.email],
            ['Role', ROLE_LABEL[ctx.actor.role] ?? ctx.actor.role],
            ['Identity provider', u?.issuer],
            ['Last sign-in', u?.lastLoginAt ? fmtDateTime(u.lastLoginAt, ctx.user.timezone) : null],
          ]} />
          <p className="mt-3 text-[12.5px] text-muted">Your account is matched by the identity provider&rsquo;s subject identifier, not by email, so a changed email address keeps the same account. Multi-factor authentication and recovery are managed in ZITADEL.</p>
        </div>
      </Panel>
    </div>
  );
}
