import { eq, and, desc } from 'drizzle-orm';
import { schema, type Db, type Role } from '@kestrel/db';
import { type Actor, requirePerm } from '../permissions';
import { audit } from '../audit';
import { ValidationError, ForbiddenError } from '../errors';

const RANK: Record<Role, number> = { workspace_admin: 4, recruiter: 3, hiring_manager: 2, read_only: 1 };

/** Claim values from a ZITADEL roles claim ({role: {orgId: domain}}), an array of strings, or a single string. */
export function claimValues(claims: Record<string, unknown>, roleClaim: string): string[] {
  const out = new Set<string>();
  const add = (v: unknown) => {
    if (!v) return;
    if (typeof v === 'string') out.add(v);
    else if (Array.isArray(v)) v.forEach((x) => typeof x === 'string' && out.add(x));
    else if (typeof v === 'object') Object.keys(v as object).forEach((k) => out.add(k));
  };
  add(claims[roleClaim]);
  // ZITADEL also emits project-specific claims: urn:zitadel:iam:org:project:<projectId>:roles
  for (const [k, v] of Object.entries(claims)) {
    if (/^urn:zitadel:iam:org:project:\d+:roles$/.test(k)) add(v);
  }
  add(claims['groups']);
  return [...out];
}

export function resolveRole(values: string[], mappings: { claimValue: string; role: Role }[]): Role | null {
  let best: Role | null = null;
  for (const m of mappings) {
    if (values.includes(m.claimValue) && (!best || RANK[m.role] > RANK[best])) best = m.role;
  }
  return best;
}

export type LoginResult = { user: schema.AppUserRow; role: Role };

/**
 * Called after the OIDC callback has validated the ID token. Users are keyed by issuer + subject (never email). The
 * role comes from the IdP claim through the workspace's role mappings; a manual membership set by an administrator
 * takes precedence. No mapped role and no manual membership means no access (there is no self-registration).
 */
export async function upsertLogin(db: Db, workspaceId: string, issuer: string, claims: Record<string, unknown>, roleClaim: string): Promise<LoginResult> {
  const sub = String(claims.sub ?? '');
  if (!issuer || !sub) throw new ValidationError('The identity token has no issuer or subject.');
  const email = typeof claims.email === 'string' ? claims.email : null;
  const name = String(claims.name ?? claims.preferred_username ?? email ?? 'User').slice(0, 120);
  const mappings = await db.select({ claimValue: schema.roleMapping.claimValue, role: schema.roleMapping.role })
    .from(schema.roleMapping).where(eq(schema.roleMapping.workspaceId, workspaceId));
  const idpRole = resolveRole(claimValues(claims, roleClaim), mappings);

  return db.transaction(async (tx) => {
    let [user] = await tx.select().from(schema.appUser).where(and(eq(schema.appUser.issuer, issuer), eq(schema.appUser.subject, sub)));
    if (user?.disabledAt) throw new ForbiddenError('This account has been disabled in this workspace.');
    const [membership] = user
      ? await tx.select().from(schema.workspaceMembership).where(and(eq(schema.workspaceMembership.workspaceId, workspaceId), eq(schema.workspaceMembership.userId, user.id)))
      : [];
    const role = membership?.roleSource === 'manual' ? membership.role : idpRole;
    if (!role) {
      await audit(tx, null, 'auth.login_denied', { workspaceId, outcome: 'denied', detail: { reason: 'no_role', subject: sub.slice(0, 6) + '…' } });
      throw new ForbiddenError('Your account has no role in this workspace. Ask an administrator to grant one in the identity provider.');
    }
    if (!user) {
      [user] = await tx.insert(schema.appUser).values({ issuer, subject: sub, email, displayName: name, lastLoginAt: new Date() }).returning();
    } else {
      [user] = await tx.update(schema.appUser).set({ email, displayName: name, lastLoginAt: new Date(), updatedAt: new Date() }).where(eq(schema.appUser.id, user.id)).returning();
    }
    if (!membership) {
      await tx.insert(schema.workspaceMembership).values({ workspaceId, userId: user!.id, role, roleSource: 'idp' });
    } else if (membership.roleSource === 'idp' && membership.role !== role) {
      await tx.update(schema.workspaceMembership).set({ role, updatedAt: new Date() }).where(eq(schema.workspaceMembership.id, membership.id));
      await audit(tx, { userId: user!.id, workspaceId, kind: 'system' }, 'role.changed_by_idp', { targetType: 'user', targetId: user!.id, detail: { from: membership.role, to: role } });
    }
    await audit(tx, { userId: user!.id, workspaceId, kind: 'user' }, 'auth.login', { targetType: 'user', targetId: user!.id, detail: { role } });
    return { user: user!, role };
  });
}

export async function listMembers(db: Db, actor: Actor) {
  requirePerm(actor, 'admin.roles');
  return db.select({
    userId: schema.appUser.id, name: schema.appUser.displayName, email: schema.appUser.email, role: schema.workspaceMembership.role,
    roleSource: schema.workspaceMembership.roleSource, lastLoginAt: schema.appUser.lastLoginAt, disabledAt: schema.appUser.disabledAt,
  }).from(schema.workspaceMembership).innerJoin(schema.appUser, eq(schema.appUser.id, schema.workspaceMembership.userId))
    .where(eq(schema.workspaceMembership.workspaceId, actor.workspaceId)).orderBy(desc(schema.appUser.lastLoginAt));
}

/** Users who can own records (for owner pickers). Read access only. */
export async function listAssignableUsers(db: Db, actor: Actor) {
  return db.select({ id: schema.appUser.id, name: schema.appUser.displayName, role: schema.workspaceMembership.role })
    .from(schema.workspaceMembership).innerJoin(schema.appUser, eq(schema.appUser.id, schema.workspaceMembership.userId))
    .where(eq(schema.workspaceMembership.workspaceId, actor.workspaceId)).orderBy(schema.appUser.displayName);
}

export async function setMemberRole(db: Db, actor: Actor, userId: string, role: Role | 'idp') {
  requirePerm(actor, 'admin.roles');
  if (userId === actor.userId && role !== 'workspace_admin') throw new ValidationError('You cannot remove your own administrator role.');
  const values = role === 'idp' ? { roleSource: 'idp' } : { role, roleSource: 'manual' };
  const res = await db.update(schema.workspaceMembership).set({ ...values, updatedAt: new Date() })
    .where(and(eq(schema.workspaceMembership.workspaceId, actor.workspaceId), eq(schema.workspaceMembership.userId, userId))).returning();
  if (!res.length) throw new ValidationError('That person is not a member of this workspace.');
  await audit(db, actor, 'role.set', { targetType: 'user', targetId: userId, detail: { role } });
}

export async function listRoleMappings(db: Db, actor: Actor) {
  requirePerm(actor, 'admin.roles');
  return db.select().from(schema.roleMapping).where(eq(schema.roleMapping.workspaceId, actor.workspaceId)).orderBy(schema.roleMapping.claimValue);
}

export async function setRoleMapping(db: Db, actor: Actor, claimValue: string, role: Role | null) {
  requirePerm(actor, 'admin.roles');
  const cv = claimValue.trim();
  if (!cv || cv.length > 120) throw new ValidationError('Enter the role or group name exactly as the identity provider sends it.');
  if (role === null) {
    await db.delete(schema.roleMapping).where(and(eq(schema.roleMapping.workspaceId, actor.workspaceId), eq(schema.roleMapping.claimValue, cv)));
  } else {
    if (!schema.ROLES.includes(role)) throw new ValidationError('Unknown role.');
    await db.insert(schema.roleMapping).values({ workspaceId: actor.workspaceId, claimValue: cv, role })
      .onConflictDoUpdate({ target: [schema.roleMapping.workspaceId, schema.roleMapping.claimValue], set: { role } });
  }
  await audit(db, actor, 'role_mapping.set', { targetType: 'role_mapping', targetId: cv, detail: { role } });
}

export async function setUserPreferences(db: Db, actor: Actor, prefs: { timezone?: string; theme?: string }) {
  const patch: Partial<schema.AppUserRow> = { updatedAt: new Date() };
  if (prefs.timezone) {
    try { new Intl.DateTimeFormat('en-GB', { timeZone: prefs.timezone }); } catch { throw new ValidationError('Unknown time zone.'); }
    patch.timezone = prefs.timezone;
  }
  if (prefs.theme && ['fightmilk', 'light', 'dark', 'system', 'celtic'].includes(prefs.theme)) patch.theme = prefs.theme;
  await db.update(schema.appUser).set(patch).where(eq(schema.appUser.id, actor.userId));
}
