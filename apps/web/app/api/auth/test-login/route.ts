import { NextResponse } from 'next/server';
import { identity, config } from '@kestrel/core';
import { boot } from '@/lib/server/runtime';
import { createSession } from '@/lib/server/session';

export const dynamic = 'force-dynamic';

// Safe test identity for end-to-end tests ONLY. Refused unless TEST_AUTH=true and NODE_ENV is not production; config()
// throws at boot if both are set. The test identities use a separate issuer, so they can never collide with ZITADEL users.
export async function GET(req: Request) {
  const c = config();
  if (c.TEST_AUTH !== 'true' || c.NODE_ENV === 'production') return new NextResponse('Not found', { status: 404 });
  const url = new URL(req.url);
  const role = url.searchParams.get('role') ?? 'recruiter';
  if (!['workspace_admin', 'recruiter', 'hiring_manager', 'read_only'].includes(role)) return new NextResponse('Bad role', { status: 400 });
  const { db, workspaceId } = await boot();
  const name = { workspace_admin: 'Avery Admin', recruiter: 'Riley Recruiter', hiring_manager: 'Harper Manager', read_only: 'Robin Reader' }[role]!;
  const { user } = await identity.upsertLogin(db, workspaceId, 'urn:kestrel:test-identity', { sub: `test-${role}`, email: `${role}@example.test`, name, 'urn:zitadel:iam:org:project:roles': [role] }, c.OIDC_ROLE_CLAIM);
  await createSession(user.id, workspaceId);
  return NextResponse.redirect(new URL(url.searchParams.get('to') ?? '/today', c.APP_PUBLIC_URL));
}
