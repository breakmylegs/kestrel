import 'server-only';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { and, eq, gt } from 'drizzle-orm';
import { schema, type Role } from '@kestrel/db';
import { sha256Hex, randomToken, config, type Actor, encryptSecret } from '@kestrel/core';
import { boot } from './runtime';

export const SESSION_COOKIE = process.env.NODE_ENV === 'production' ? '__Host-kestrel' : 'kestrel_session';
const IDLE_MS = 12 * 3600_000;     // sliding idle timeout
const ABSOLUTE_MS = 7 * 86_400_000; // absolute lifetime, then re-authenticate with the IdP

export type SessionUser = { id: string; name: string; email: string | null; timezone: string; theme: string };
export type Ctx = { actor: Actor; user: SessionUser; csrf: string; sessionId: string };

export function clientIp(h: Headers): string | undefined {
  // Only the trusted proxy path sets X-Forwarded-For; take the hop added by Caddy (rightmost after TRUST_PROXY_HOPS).
  const xff = h.get('x-forwarded-for');
  if (!xff) return undefined;
  const parts = xff.split(',').map((s) => s.trim()).filter(Boolean);
  return parts[Math.max(0, parts.length - config().TRUST_PROXY_HOPS)]?.slice(0, 64);
}

export async function createSession(userId: string, workspaceId: string, idToken?: string) {
  const { db } = await boot();
  const token = randomToken(32);
  const h = await headers();
  await db.insert(schema.session).values({
    id: sha256Hex(token), userId, workspaceId, csrfToken: randomToken(24), idTokenEnc: idToken ? encryptSecret(idToken, 'credentials', 'id_token') : null,
    expiresAt: new Date(Date.now() + ABSOLUTE_MS), userAgent: h.get('user-agent')?.slice(0, 200) ?? null,
  });
  const jar = await cookies();
  jar.set(SESSION_COOKIE, token, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/', maxAge: ABSOLUTE_MS / 1000 });
}

export async function destroySession() {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  let idTokenEnc: string | null = null;
  if (token) {
    const { db } = await boot();
    const [s] = await db.select().from(schema.session).where(eq(schema.session.id, sha256Hex(token)));
    idTokenEnc = s?.idTokenEnc ?? null;
    await db.delete(schema.session).where(eq(schema.session.id, sha256Hex(token)));
  }
  jar.delete(SESSION_COOKIE);
  return idTokenEnc;
}

/** Resolve the signed-in user from the session cookie. Identity headers from clients are never trusted. */
export async function getCtx(): Promise<Ctx | null> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (!token || token.length < 20 || token.length > 100) return null;
  const { db } = await boot();
  const id = sha256Hex(token);
  const [row] = await db.select({ s: schema.session, u: schema.appUser, m: schema.workspaceMembership })
    .from(schema.session)
    .innerJoin(schema.appUser, eq(schema.appUser.id, schema.session.userId))
    .innerJoin(schema.workspaceMembership, and(eq(schema.workspaceMembership.userId, schema.session.userId), eq(schema.workspaceMembership.workspaceId, schema.session.workspaceId)))
    .where(and(eq(schema.session.id, id), gt(schema.session.expiresAt, new Date())));
  if (!row || row.u.disabledAt) return null;
  if (Date.now() - row.s.lastSeenAt.getTime() > IDLE_MS) { await db.delete(schema.session).where(eq(schema.session.id, id)); return null; }
  if (Date.now() - row.s.lastSeenAt.getTime() > 60_000) await db.update(schema.session).set({ lastSeenAt: new Date() }).where(eq(schema.session.id, id));
  const h = await headers();
  return {
    actor: { userId: row.u.id, workspaceId: row.s.workspaceId, role: row.m.role as Role, kind: 'user', displayName: row.u.displayName, ip: clientIp(h) },
    user: { id: row.u.id, name: row.u.displayName, email: row.u.email, timezone: row.u.timezone, theme: row.u.theme },
    csrf: row.s.csrfToken, sessionId: id,
  };
}

export async function requireCtx(): Promise<Ctx> {
  const c = await getCtx();
  if (!c) redirect('/login');
  return c;
}
