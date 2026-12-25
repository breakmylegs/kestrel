import type { Role } from '@kestrel/db';
import { ForbiddenError } from './errors';

export type Actor = {
  userId: string;
  workspaceId: string;
  role: Role;
  kind: 'user' | 'mcp' | 'system' | 'webhook';
  displayName?: string;
  /** MCP only: granted OAuth scopes. */
  scopes?: string[];
  ip?: string;
};

export const PERMISSIONS = [
  'record.read',
  'candidate.write', 'job.write', 'criteria.write', 'pipeline.move', 'note.write', 'task.write', 'feedback.write',
  'document.upload', 'document.read', 'document.download',
  'outreach.draft', 'outreach.send', 'response.record',
  'ai.run', 'ai.review',
  'call.link', 'call.read_transcript',
  'integration.own', 'integration.admin',
  'report.read', 'report.read_all', 'report.export',
  'candidate.export', 'candidate.delete', 'candidate.merge', 'candidate.import',
  'admin.roles', 'admin.settings', 'admin.retention', 'admin.audit',
  'compensation.read',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const RECRUITER: Permission[] = [
  'record.read', 'candidate.write', 'job.write', 'criteria.write', 'pipeline.move', 'note.write', 'task.write', 'feedback.write',
  'document.upload', 'document.read', 'document.download', 'outreach.draft', 'outreach.send', 'response.record', 'ai.run', 'ai.review',
  'call.link', 'call.read_transcript', 'integration.own', 'report.read', 'report.read_all', 'report.export', 'candidate.merge',
  'candidate.import', 'compensation.read',
];

export const ROLE_PERMISSIONS: Record<Role, ReadonlySet<Permission>> = {
  workspace_admin: new Set(PERMISSIONS),
  recruiter: new Set(RECRUITER),
  // Hiring managers read only their assigned jobs (enforced by scope filters) and add structured feedback and notes.
  hiring_manager: new Set<Permission>(['record.read', 'note.write', 'feedback.write', 'document.read', 'call.read_transcript', 'report.read']),
  read_only: new Set<Permission>(['record.read', 'document.read', 'report.read']),
};

// MCP tool calls carry OAuth scopes in addition to the user's role. A tool needs both.
export const MCP_SCOPE_FOR: Partial<Record<Permission, string>> = {
  'record.read': 'kestrel:read',
  'report.read': 'kestrel:read',
  'task.write': 'kestrel:write',
  'note.write': 'kestrel:write',
  'outreach.draft': 'kestrel:write',
  'response.record': 'kestrel:write',
  'document.read': 'kestrel:documents',
  'call.read_transcript': 'kestrel:transcripts',
};

export function can(actor: Actor, perm: Permission): boolean {
  if (!ROLE_PERMISSIONS[actor.role]?.has(perm)) return false;
  if (actor.kind === 'mcp') {
    const scope = MCP_SCOPE_FOR[perm];
    if (!scope) return false; // anything without an MCP scope mapping is never available over MCP
    if (!actor.scopes?.includes(scope)) return false;
  }
  return true;
}

export function requirePerm(actor: Actor, perm: Permission): void {
  if (!can(actor, perm)) throw new ForbiddenError();
}

/** Hiring managers see only jobs where they are the hiring manager. */
export function isJobScoped(actor: Actor): boolean {
  return actor.role === 'hiring_manager';
}

export function permissionsFor(actor: Actor): Permission[] {
  return PERMISSIONS.filter((p) => can(actor, p));
}
