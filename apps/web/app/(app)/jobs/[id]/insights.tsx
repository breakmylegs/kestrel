import Link from 'next/link';
import type { Db } from '@kestrel/db';
import { lint, searchStrings, workflow, can, type Actor, type jobs } from '@kestrel/core';
import { Panel, EmptyState } from '@/components/ui/primitives';
import { Icon } from '@/components/ui/icon';
import { CopyLine, CloseOutButton } from './insights-client';

type Job = Awaited<ReturnType<typeof jobs.getJob>>;

/** Job overview additions from the feature research: search strings for manual use, wording and requirement checks,
 *  close-out drafting for closed jobs, and strong runners-up from closed jobs. Nothing here sends, ranks or moves people. */
export async function JobInsights({ db, actor, job }: { db: Db; actor: Actor; job: Job }) {
  const confirmed = job.criteria.filter((c) => c.status === 'confirmed');
  const findings = [
    ...lint.lintRequirements(confirmed.map((c) => ({ name: c.name, description: c.description, requirement: c.requirement, active: c.active }))),
    ...lint.lintJobText(`${job.description ?? ''}\n${job.disqualifiers ?? ''}`).map((f) => ({ ...f, term: `${f.term} (in the job text)` })),
  ];
  const strings = confirmed.length ? await searchStrings.jobSearchStrings(db, actor, job.id) : null;
  const runners = await workflow.strongRunnersUp(db, actor, job.id);
  const closed = ['filled', 'cancelled', 'archived'].includes(job.state);
  return (
    <>
      {closed && can(actor, 'outreach.draft') && (
        <Panel title="Close out the remaining pipeline" subtitle="Candidates hate being left waiting. Draft a kind update for everyone still open who has been contacted. You review and send each one.">
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <p className="text-[13px] text-secondary">Drafts appear in Outreach, Drafts. Nothing is sent and no stage changes until you act.</p>
            <CloseOutButton jobId={job.id} />
          </div>
        </Panel>
      )}

      <Panel title="Wording and requirements check" subtitle="Checks the criteria and job text for exclusionary wording and over-tight requirements. Advice only.">
        {findings.length === 0 ? (
          <p className="flex items-center gap-2 px-4 py-3 text-[13px] text-ok"><Icon name="check" size={16} />No issues found in the confirmed criteria or job text.</p>
        ) : (
          <ul className="divide-y divide-line">
            {findings.slice(0, 12).map((f, i) => (
              <li key={i} className="px-4 py-2.5 text-[13px]">
                <p className="font-semibold text-ink">{f.term}</p>
                <p className="text-secondary">{f.reason}</p>
                <p className="text-muted">Try: {f.suggestion}</p>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <Panel title="Search strings" subtitle="Built from the confirmed criteria for you to paste into any search tool, including LinkedIn search, by hand. Kestrel never searches other sites.">
        {!strings ? <EmptyState compact title="No confirmed criteria yet" body="Confirm the job's criteria above and the search strings appear here." /> : (
          <div className="flex flex-col gap-3 px-4 py-3">
            <CopyLine label="Boolean (all required criteria)" value={strings.boolean} />
            <CopyLine label="Broad (title and any required criterion)" value={strings.broad} />
            {strings.preferred && <CopyLine label="Preferred extras" value={strings.preferred} />}
            {strings.warnings.length > 0 && <p className="text-[12.5px] text-warn">Check the wording: {strings.warnings.map((w) => w.term).join(', ')}.</p>}
          </div>
        )}
      </Panel>

      <Panel title="Strong runners-up from closed roles" subtitle="People who reached submission, interview or offer on a similar job that closed without hiring them. Newest first; a starting point, not a ranking.">
        {runners.length === 0 ? <EmptyState compact title="No runners-up yet" body="People who reach late stages on similar jobs appear here when those jobs close." /> : (
          <ul className="divide-y divide-line">
            {runners.slice(0, 10).map((r) => (
              <li key={r.candidate_id}><Link href={`/people/${r.candidate_id}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-subtle">
                <span className="min-w-0 flex-1"><span className="block truncate text-[13px] font-semibold">{r.full_name}</span><span className="block truncate text-[12px] text-muted">{r.current_title ?? 'Title not recorded'} · reached {r.stage} for {r.job_title}</span></span>
                <Icon name="chevron-right" size={16} className="text-faint" />
              </Link></li>
            ))}
          </ul>
        )}
      </Panel>
    </>
  );
}
