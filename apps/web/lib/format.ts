import type { Tone } from '@/components/ui/primitives';

// Shared display helpers. Times are stored in UTC and shown in the user's time zone.

export function fmtDate(d: Date | string | null | undefined, tz: string, opts: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' }) {
  if (!d) return '';
  const date = typeof d === 'string' ? new Date(d) : d;
  if (isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-GB', { timeZone: tz, ...opts }).format(date);
}
export const fmtDateTime = (d: Date | string | null | undefined, tz: string) => fmtDate(d, tz, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
export const fmtTime = (d: Date | string | null | undefined, tz: string) => fmtDate(d, tz, { hour: '2-digit', minute: '2-digit' });

/** "Today", "Tomorrow", "Overdue", weekday or date, computed in the user's zone. */
export function dueLabel(d: Date | string | null | undefined, tz: string): { text: string; tone: 'danger' | 'ink' | 'muted' } {
  if (!d) return { text: 'No date', tone: 'muted' };
  const day = (x: Date) => fmtDate(x, tz, { year: 'numeric', month: '2-digit', day: '2-digit' });
  const date = typeof d === 'string' ? new Date(d) : d;
  const now = new Date();
  const today = day(now), tomorrow = day(new Date(now.getTime() + 86_400_000));
  const k = day(date);
  if (date < now && k !== today) return { text: 'Overdue', tone: 'danger' };
  if (k === today) return { text: 'Today', tone: 'danger' };
  if (k === tomorrow) return { text: 'Tomorrow', tone: 'ink' };
  if (date.getTime() - now.getTime() < 6 * 86_400_000) return { text: fmtDate(date, tz, { weekday: 'short' }), tone: 'ink' };
  return { text: fmtDate(date, tz, { day: 'numeric', month: 'short' }), tone: 'muted' };
}

export function ago(d: Date | string | null | undefined): string {
  if (!d) return 'never';
  const date = typeof d === 'string' ? new Date(d) : d;
  const s = Math.round((Date.now() - date.getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86_400) return `${Math.round(s / 3600)} h ago`;
  const days = Math.round(s / 86_400);
  return days === 1 ? 'yesterday' : days < 30 ? `${days} days ago` : `${Math.round(days / 30)} months ago`;
}

export const CONTACT: Record<string, { label: string; tone: Tone }> = {
  not_contacted: { label: 'Not contacted', tone: 'neutral' }, draft_ready: { label: 'Draft ready', tone: 'brand' }, contacted: { label: 'Contacted', tone: 'info' },
  follow_up_due: { label: 'Follow-up due', tone: 'warn' }, replied_positive: { label: 'Replied positive', tone: 'ok' }, replied_neutral: { label: 'Replied neutral', tone: 'info' },
  replied_negative: { label: 'Replied negative', tone: 'neutral' }, no_response: { label: 'No response', tone: 'neutral' }, do_not_contact: { label: 'Do not contact', tone: 'danger' },
  invalid_contact: { label: 'Invalid contact details', tone: 'danger' },
};
export const contact = (s: string) => CONTACT[s] ?? { label: s, tone: 'neutral' as Tone };

export const EVIDENCE: Record<string, { label: string; tone: Tone }> = {
  met: { label: 'Met', tone: 'ok' }, partially_met: { label: 'Partial', tone: 'warn' }, not_evidenced: { label: 'Not evidenced', tone: 'neutral' }, contradictory: { label: 'Contradictory', tone: 'danger' },
};

export const JOB_STATE: Record<string, { label: string; tone: Tone }> = {
  open: { label: 'Open', tone: 'ok' }, paused: { label: 'Paused', tone: 'warn' }, filled: { label: 'Filled', tone: 'brand' }, cancelled: { label: 'Cancelled', tone: 'neutral' }, archived: { label: 'Archived', tone: 'neutral' },
};

export const CHANNEL_LABEL: Record<string, string> = {
  linkedin_connection: 'LinkedIn connection note', linkedin_message: 'LinkedIn message', linkedin_followup: 'LinkedIn follow-up', email: 'Email', email_followup: 'Email follow-up', reply: 'Reply',
};

export const ROLE_LABEL: Record<string, string> = { workspace_admin: 'Workspace admin', recruiter: 'Recruiter', hiring_manager: 'Hiring manager', read_only: 'Read only' };

export function initials(n: string) { return n.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join(''); }
