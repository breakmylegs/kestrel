import { config } from '@kestrel/core';
import { requireCtx } from '@/lib/server/session';
import { PageHeader, Panel } from '@/components/ui/primitives';
import { ROLE_LABEL } from '@/lib/format';

export const metadata = { title: 'Help' };

const SECTIONS: { id: string; title: string; items: string[] }[] = [
  { id: 'signin', title: 'Signing in', items: [
    'Use "Continue with single sign-on". You sign in at ZITADEL; this app stores no password.',
    'Multi-factor authentication and account recovery are handled by your organisation in ZITADEL.',
    'Your role comes from the identity provider. If you see "no role", ask an administrator to grant one.',
  ] },
  { id: 'roles', title: 'Roles', items: [
    'Workspace admin: everything, including integrations, role mapping, exports, retention and deletion.',
    'Recruiter: candidates, jobs, notes, tasks, outreach, your own Gmail and Krisp connections, AI assessments and reports.',
    'Hiring manager: reads assigned jobs and their candidates, adds feedback and notes. No exports or integrations.',
    'Read only: reads permitted records and reports. Cannot edit, send, replace documents or run AI.',
  ] },
  { id: 'today', title: 'The Today queue', items: [
    'Overdue tasks come first, then tasks due today and tomorrow, ordered by due time. There is no hidden priority score.',
    'Every row links to its candidate, job or call. Tick a task to complete it.',
    'Stalled means an open opportunity has had no activity for longer than the workspace threshold (Settings, Workspace).',
  ] },
  { id: 'outreach', title: 'Outreach rules', items: [
    'LinkedIn: copy the message, send it yourself in LinkedIn, then choose Mark sent and enter when you sent it. Copying never counts as sent.',
    'Kestrel never automates LinkedIn and never fetches LinkedIn pages. The profile link only opens LinkedIn in your browser.',
    'Gmail: preview the sender, recipient, subject and message, then confirm Send via Gmail. Nothing is sent without that confirmation.',
    'If Gmail does not confirm in time, the send is marked uncertain and never retried automatically. Check your Gmail Sent folder, then record whether it went.',
    'Record responses as they arrive: positive, neutral, negative, later, no response or do not contact. Do not contact stops all outreach to that person.',
    'There are no tracking pixels or link tracking, so open and click rates do not exist.',
  ] },
  { id: 'calls', title: 'Calls and consent', items: [
    'Krisp transcripts arrive by webhook or sync. A call is linked automatically only when exactly one known candidate attended; otherwise it waits in Unmatched calls.',
    'Assign speakers (candidate, recruiter, hiring manager, other) before analysis, so recruiter statements are never treated as candidate evidence.',
    'Record the recording and transcription consent status for each call. Kestrel records what you enter; it does not obtain legal consent itself.',
  ] },
  { id: 'ai', title: 'AI decision support', items: [
    'AI-generated decision support. Review the source evidence and make an independent human decision.',
    'AI never rejects, shortlists, ranks or moves a candidate, and never sends a message.',
    'Every finding cites a CV page and paragraph or a transcript timestamp. Confirm, challenge or mark findings incorrect, then write your own conclusion.',
    'Evidence coverage is calculated by the application from your confirmed criteria and their weights. It is not a suitability score.',
    'Contact details, addresses, dates of birth and personal-detail lines are removed before anything is sent to the AI provider. Protected characteristics, emotion, accent, honesty, personality and "culture fit" are never assessed.',
    'When AI is unavailable, everything else keeps working.',
  ] },
  { id: 'privacy', title: 'Privacy actions', items: [
    'Export: an administrator can download a person’s data as a ZIP (profile, jobs, notes, outreach, responses, CVs, calls, AI assessments, activity). Review confidential notes before sharing it.',
    'Deletion: crypto-shreds CV files, removes transcripts and direct identifiers, and keeps only anonymised aggregates. Older backups expire on the backup schedule.',
    'Retention: an administrator adopts and documents the organisation’s policy. The review queue lists people due for review before anything is deleted.',
  ] },
];

export default async function HelpPage() {
  const ctx = await requireCtx();
  return (
    <>
      <PageHeader title="Help" subtitle={`How ${config().APP_NAME} works, and the rules it follows. You are signed in as ${ROLE_LABEL[ctx.actor.role] ?? ctx.actor.role}.`} />
      <div className="grid gap-4 lg:grid-cols-[220px_minmax(0,1fr)]">
        <nav aria-label="Help topics" className="lg:sticky lg:top-24 lg:self-start">
          <ul className="flex flex-wrap gap-1 lg:flex-col">
            {SECTIONS.map((s) => <li key={s.id}><a href={`#${s.id}`} className="block rounded-lg px-3 py-1.5 text-[13.5px] font-semibold text-secondary hover:bg-subtle hover:text-ink">{s.title}</a></li>)}
            <li><a href="#keys" className="block rounded-lg px-3 py-1.5 text-[13.5px] font-semibold text-secondary hover:bg-subtle hover:text-ink">Keyboard shortcuts</a></li>
          </ul>
        </nav>
        <div className="flex min-w-0 flex-col gap-4">
          {SECTIONS.map((s) => (
            <Panel key={s.id} id={s.id} title={s.title}>
              <ul className="list-disc space-y-1.5 py-3 pl-9 pr-4 text-[13.5px] leading-relaxed text-secondary marker:text-faint">{s.items.map((i) => <li key={i}>{i}</li>)}</ul>
            </Panel>
          ))}
          <Panel id="keys" title="Keyboard shortcuts">
            <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-2 px-4 py-3 text-[13.5px]">
              <dt><kbd className="rounded border border-line bg-subtle px-1.5 font-sans text-[12px]">Ctrl K</kbd> or <kbd className="rounded border border-line bg-subtle px-1.5 font-sans text-[12px]">Cmd K</kbd></dt><dd className="text-secondary">Search people, jobs, calls and CV text</dd>
              <dt><kbd className="rounded border border-line bg-subtle px-1.5 font-sans text-[12px]">Up / Down</kbd>, <kbd className="rounded border border-line bg-subtle px-1.5 font-sans text-[12px]">Enter</kbd></dt><dd className="text-secondary">Move through search results and open one</dd>
              <dt><kbd className="rounded border border-line bg-subtle px-1.5 font-sans text-[12px]">Tab</kbd></dt><dd className="text-secondary">Every control is reachable by keyboard; a skip link jumps to the main content</dd>
              <dt><kbd className="rounded border border-line bg-subtle px-1.5 font-sans text-[12px]">Esc</kbd></dt><dd className="text-secondary">Close dialogs, drawers and menus</dd>
            </dl>
          </Panel>
        </div>
      </div>
    </>
  );
}
