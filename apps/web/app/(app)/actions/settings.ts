'use server';
import { revalidatePath } from 'next/cache';
import type { Role, WorkspaceSettings } from '@kestrel/db';
import { identity, outreach, krisp, workspaceSvc, privacy } from '@kestrel/core';
import { run } from '@/lib/server/action';

export async function savePreferences(input: { timezone?: string; theme?: string }) {
  return run(async (c, db) => { await identity.setUserPreferences(db, c.actor, input); revalidatePath('/settings/profile'); }, 'Preferences saved');
}

export async function testGmail() {
  return run(async (c, db) => { const r = await outreach.testGmail(db, c.actor); revalidatePath('/settings/integrations'); return r; });
}

export async function disconnectGmail() {
  return run(async (c, db) => { await outreach.disconnectGmail(db, c.actor); revalidatePath('/settings/integrations'); }, 'Gmail disconnected');
}

/** Returns the new secret exactly once. It is stored encrypted and never shown again. */
export async function rotateWebhookSecret(scope: 'workspace' | 'user') {
  return run(async (c, db) => { const secret = await krisp.createWebhookSecret(db, c.actor, scope); revalidatePath('/settings/integrations'); return { secret }; });
}

export async function removeKrisp(provider: 'krisp_api' | 'krisp_webhook', scope: 'user' | 'workspace') {
  return run(async (c, db) => { await krisp.removeKrispConnection(db, c.actor, provider, scope); revalidatePath('/settings/integrations'); }, 'Krisp connection removed');
}

export async function saveKrispKey(apiKey: string, expiresAt: string | null) {
  return run(async (c, db) => { await krisp.saveKrispApiKey(db, c.actor, apiKey, expiresAt ? new Date(expiresAt) : null); revalidatePath('/settings/integrations'); }, 'Krisp API key saved');
}

export async function syncKrisp() {
  return run(async (c, db) => { const r = await krisp.syncKrisp(db, c.actor); revalidatePath('/settings/integrations'); return r; });
}

export async function saveWorkspaceSettings(patch: Partial<WorkspaceSettings>) {
  return run(async (c, db) => { await workspaceSvc.updateSettings(db, c.actor, patch); revalidatePath('/settings/workspace'); }, 'Workspace settings saved');
}

export async function setMemberRole(userId: string, role: Role | 'idp') {
  return run(async (c, db) => { await identity.setMemberRole(db, c.actor, userId, role); revalidatePath('/settings/members'); }, 'Role updated');
}

export async function setRoleMapping(claimValue: string, role: Role | null) {
  return run(async (c, db) => { await identity.setRoleMapping(db, c.actor, claimValue, role); revalidatePath('/settings/members'); }, role ? 'Mapping saved' : 'Mapping removed');
}

export async function adoptPolicy(input: { name: string; description: string; reviewAfterDays: number; reminderDaysBefore: number; action: 'review' | 'anonymise' | 'delete' }) {
  return run(async (c, db) => { await privacy.adoptRetentionPolicy(db, c.actor, input); revalidatePath('/settings/privacy'); }, 'Retention policy adopted');
}

export async function retainCandidate(candidateId: string, reason: string) {
  return run(async (c, db) => { await privacy.retainCandidate(db, c.actor, candidateId, reason); revalidatePath('/settings/privacy'); }, 'Kept, with the reason recorded');
}

export async function scheduleDeletion(candidateId: string, days: number) {
  return run(async (c, db) => { const when = await privacy.scheduleDeletion(db, c.actor, candidateId, days); revalidatePath('/settings/privacy'); return { when: when.toISOString() }; }, 'Deletion scheduled');
}

export async function cancelDeletion(candidateId: string) {
  return run(async (c, db) => { await privacy.cancelDeletion(db, c.actor, candidateId); revalidatePath('/settings/privacy'); }, 'Scheduled deletion cancelled');
}

export async function renameWorkspace(name: string) {
  return run(async (c, db) => { await workspaceSvc.renameWorkspace(db, c.actor, name); revalidatePath('/', 'layout'); }, 'Workspace renamed');
}
