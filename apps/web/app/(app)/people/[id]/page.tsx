import Link from 'next/link';
import { notFound } from 'next/navigation';
import { candidates, documents, records, ai, krisp, outreach, jobs, identity, workspaceSvc, can, NotFoundError, permissionsFor } from '@kestrel/core';
import { requireCtx } from '@/lib/server/session';
import { boot } from '@/lib/server/runtime';
import { Breadcrumbs, Panel, StatusBadge, EmptyState, ButtonLink, Tag, cx } from '@/components/ui/primitives';
import { Icon } from '@/components/ui/icon';
import { contact, fmtDate, fmtDateTime, ago } from '@/lib/format';
import { ProfileHeader } from '@/components/people/profile-header';
import { EvidenceReview, type EvidenceData, type EvidenceOutput } from '@/components/people/evidence-review';
import { ContactCard, NextActionCard, LatestCvCard } from '@/components/people/utility-rail';
import { CvTab } from '@/components/people/cv-tab';
import { NotesTab } from '@/components/people/notes-tab';
import { TasksTab } from '@/components/people/tasks-tab';
import { PrivacyTab } from '@/components/people/privacy-tab';
import { OpportunitiesTab, AddToJob } from '@/components/people/opportunities-tab';
import { OutreachTab } from '@/components/people/outreach-tab';
import { ActivityTab } from '@/components/people/activity-tab';

export const dynamic = 'force-dynamic';
const TABS = [['overview', 'Overview'], ['opportunities', 'Opportunities'], ['cvs', 'CVs'], ['calls', 'Calls'], ['outreach', 'Outreach'], ['notes', 'Notes'], ['tasks', 'Tasks'], ['activity', 'Activity'], ['privacy', 'Privacy']] as const;

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  void params;
  return { title: 'Person' };
}

export default async function PersonPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireCtx();
  const { db } = await boot();
  const { id } = await params;
  const sp = await searchParams;
  const tab = TABS.some(([k]) => k === sp.tab) ? sp.tab! : 'overview';
  let c: Awaited<ReturnType<typeof candidates.getCandidate>>;
  try { c = await candidates.getCandidate(db, ctx.actor, id); } catch (e) { if (e instanceof NotFoundError) notFound(); throw e; }
  await records.touchRecent(db, ctx.actor, 'candidate', id, c.fullName);
  const tz = ctx.user.timezone;
  const perms = permissionsFor(ctx.actor);
  const emails = c.contacts.filter((x) => x.kind === 'email');
  const phones = c.contacts.filter((x) => x.kind === 'phone');
  const docs = can(ctx.actor, 'document.read') ? await documents.listDocuments(db, ctx.actor, id) : [];
  const latestCv = docs.find((d) => d.docType === 'cv' && !d.supersededById && d.retentionState === 'active') ?? null;
  const opps = c.opportunities.map((o) => ({ id: o.id, jobId: o.job_id, jobTitle: o.job_title, company: o.company, stage: o.stage_name, stageKind: o.stage_kind, contactStatus: o.contact_status, priority: o.priority, nextAction: o.next_action, nextActionDue: o.next_action_due ? new Date(o.next_action_due).toISOString() : null, ai: o.ai_assessment_status, review: o.human_review_status, outcome: o.outcome, outcomeReason: o.outcome_reason, lastActivity: new Date(o.last_activity_at).toISOString() }));
  const opp = opps.find((o) => o.id === sp.opp) ?? opps[0] ?? null;

  return (
    <>
      <div className="mb-3"><Breadcrumbs items={[{ label: 'People', href: '/people' }, { label: c.fullName }]} /></div>
      <ProfileHeader
        person={{ id, fullName: c.fullName, preferredName: c.preferredName, title: c.currentTitle, employer: c.currentEmployer, location: c.location, dnc: c.doNotContact, deletionAt: c.purgeScheduledAt?.toISOString() ?? null,
          email: emails[0]?.value ?? null, phone: phones[0]?.value ?? null, lastContact: c.lastContactedAt ? ago(c.lastContactedAt) : null, version: c.version,
          edit: { fullName: c.fullName, preferredName: c.preferredName ?? '', currentTitle: c.currentTitle ?? '', currentEmployer: c.currentEmployer ?? '', location: c.location ?? '', timezone: c.timezone ?? '', linkedinUrl: c.linkedinUrl ?? '', noticePeriod: c.noticePeriod ?? '', compensationExpectation: c.compensationExpectation ?? '', source: c.source ?? '', tags: c.tags.join(', '), generalNotes: c.generalNotes ?? '',
            emails: emails.map((e) => ({ value: e.value, label: e.label })), phones: phones.map((p) => ({ value: p.value, label: p.label })) } }}
        opps={opps.map((o) => ({ id: o.id, label: `${o.jobTitle}${o.company ? ` · ${o.company}` : ''}` }))}
        defaultOpp={opp?.id ?? null}
        perms={perms}
      />

      <nav aria-label="Profile sections" className="mb-4 flex gap-1 overflow-x-auto border-b border-line">
        {TABS.map(([k, label]) => (
          <Link key={k} href={`/people/${id}?tab=${k}${opp && k === 'overview' ? `&opp=${opp.id}` : ''}`} aria-current={tab === k ? 'page' : undefined}
            className={cx('-mb-px shrink-0 border-b-2 px-3 py-2.5 text-[13.5px] font-semibold', tab === k ? 'border-action text-action' : 'border-transparent text-muted hover:text-ink')}>
            {label}{k === 'cvs' && docs.length > 0 ? <span className="ml-1.5 rounded-full bg-subtle px-1.5 text-[11px] text-secondary">{docs.length}</span> : null}
          </Link>
        ))}
      </nav>

      {tab === 'overview' && <Overview />}
      {tab === 'opportunities' && <OpportunitiesTab candidateId={id} opps={opps} jobs={await jobChoices()} canWrite={can(ctx.actor, 'candidate.write')} canRecord={can(ctx.actor, 'response.record')} tz={tz} />}
      {tab === 'cvs' && (can(ctx.actor, 'document.read')
        ? <CvTab candidateId={id} docs={await cvDocs()} selected={sp.doc ?? latestCv?.id ?? null} canUpload={can(ctx.actor, 'document.upload')} canDownload={can(ctx.actor, 'document.download')} tz={tz} />
        : <Panel><EmptyState compact title="No access to documents" body="Your role cannot view CVs." /></Panel>)}
      {tab === 'calls' && <Calls />}
      {tab === 'outreach' && <OutreachTabLoader />}
      {tab === 'notes' && <NotesTab candidateId={id} notes={(await records.listNotes(db, ctx.actor, { candidateId: id })).map((n) => ({ ...n, createdAt: n.createdAt.toISOString(), updatedAt: n.updatedAt.toISOString() }))} me={ctx.actor.userId} isAdmin={ctx.actor.role === 'workspace_admin'} canWrite={can(ctx.actor, 'note.write')} feedbackOnly={ctx.actor.role === 'hiring_manager'} tz={tz} />}
      {tab === 'tasks' && <TasksTab candidateId={id} opps={opps.map((o) => ({ id: o.id, jobId: o.jobId, label: o.jobTitle }))} tasks={(await records.listTasks(db, ctx.actor, { candidateId: id, status: 'all' })).map((t) => ({ id: t.id, title: t.title, status: t.status, dueAt: t.dueAt?.toISOString() ?? null, priority: t.priority, source: t.source, jobTitle: t.jobTitle, completedAt: t.completedAt?.toISOString() ?? null }))} canWrite={can(ctx.actor, 'task.write')} tz={tz} />}
      {tab === 'activity' && <ActivityTab candidateId={id} initial={(await records.timeline(db, ctx.actor, { candidateId: id, limit: 50 })).map((a) => ({ ...a, occurredAt: a.occurredAt.toISOString() }))} tz={tz} />}
      {tab === 'privacy' && <PrivacyLoader />}
    </>
  );

  async function jobChoices() {
    return (await jobs.listJobs(db, ctx.actor, {})).map((j) => ({ id: j.id, title: j.title }));
  }

  async function cvDocs() {
    const full = await Promise.all(docs.map(async (d) => {
      const meta = await documents.getDocumentForActor(db, ctx.actor, d.id, 'meta');
      return { ...d, uploadedAt: d.uploadedAt.toISOString(), pageMap: meta.pageMap ?? [] };
    }));
    return full;
  }

  async function Overview() {
    let evidence: EvidenceData | null = null;
    if (opp) {
      const versions = await ai.latestAnalyses(db, ctx.actor, { candidateJobId: opp.id, kind: 'cv_assessment' });
      const chosen = versions.find((v) => v.id === sp.analysis) ?? versions[0];
      const full = chosen ? await ai.getAnalysis(db, ctx.actor, chosen.id) : null;
      const crit = await jobs.activeCriteria(db, opp.jobId);
      const ws = await workspaceSvc.getWorkspace(db, ctx.actor.workspaceId);
      evidence = {
        candidateId: id, candidateJobId: opp.id, jobTitle: opp.jobTitle, company: opp.company,
        availability: ai.aiAvailability(ws), criteriaCount: crit.length, hasCv: !!latestCv && latestCv.extractionStatus === 'complete',
        versions: versions.map((v) => ({ id: v.id, version: v.version, status: v.status, createdAt: v.createdAt.toISOString() })),
        analysis: full ? {
          id: full.id, version: full.version, status: full.status, provider: full.provider, model: full.model, coverage: full.coverage, errorText: full.errorText,
          createdAt: full.createdAt.toISOString(), finishedAt: full.finishedAt?.toISOString() ?? null, inputCategories: full.inputCategories, humanReviewStatus: full.humanReviewStatus,
          humanConclusion: full.humanConclusion, humanConclusionAt: full.humanConclusionAt?.toISOString() ?? null,
          criteria: ((full.criteriaSnapshot as { key: string; name: string; requirement: string; weight: number }[] | null) ?? crit.map((x) => ({ key: x.key, name: x.name, requirement: x.requirement, weight: x.weight }))),
          output: (full.output ?? null) as EvidenceOutput | null,
          reviews: full.reviews.map((r) => ({ id: r.id, itemPath: r.itemPath, verdict: r.verdict, comment: r.comment, addedEvidence: r.addedEvidence, reviewerName: r.reviewerName, createdAt: r.createdAt.toISOString() })),
        } : null,
        canRun: can(ctx.actor, 'ai.run'), canReview: can(ctx.actor, 'ai.review'),
      };
    }
    const recent = await records.timeline(db, ctx.actor, { candidateId: id, limit: 8 });
    return (
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="flex min-w-0 flex-col gap-4">
          {/* Phone order: contact and next action before the long evidence review. */}
          <div className="flex flex-col gap-4 xl:hidden">
            <ContactCard emails={emails.map((e) => e.value)} phones={phones.map((p) => p.value)} linkedinUrl={c.linkedinUrl} />
            {opp && <NextActionCard candidateId={id} opp={opp} canWrite={can(ctx.actor, 'candidate.write')} tz={tz} />}
          </div>
          {opps.length > 1 && (
            <nav aria-label="Opportunity for evidence review" className="flex flex-wrap gap-1.5">
              {opps.map((o) => <Link key={o.id} href={`/people/${id}?opp=${o.id}`} aria-current={o.id === opp?.id ? 'true' : undefined} className={cx('rounded-full border px-3 py-1 text-[12.5px] font-semibold', o.id === opp?.id ? 'border-action bg-selected text-action' : 'border-line bg-surface text-secondary hover:bg-subtle')}>{o.jobTitle}</Link>)}
            </nav>
          )}
          {evidence ? <EvidenceReview data={evidence} /> : (
            <Panel title="Evidence review"><EmptyState illustration="ai-evidence" title="Not on a job yet" body="Evidence is reviewed against a job's confirmed criteria. Add this person to a job first." action={can(ctx.actor, 'candidate.write') && <AddToJob candidateId={id} jobs={await jobChoices()} />} /></Panel>
          )}
          <div className="grid gap-4 lg:grid-cols-2">
            <Panel title="Current opportunities" subtitle="One person, job-specific status and evidence" actions={can(ctx.actor, 'candidate.write') && <AddToJob candidateId={id} jobs={await jobChoices()} compact />}>
              {opps.length === 0 ? <EmptyState compact title="No opportunities" body="Add this person to a job to track stage, contact status and evidence." /> : (
                <ul className="divide-y divide-line">
                  {opps.map((o) => (
                    <li key={o.id} className="flex items-center gap-3 px-4 py-2.5">
                      <span className="min-w-0 flex-1"><Link href={`/jobs/${o.jobId}`} className="block truncate text-[13px] font-semibold hover:underline">{o.jobTitle}</Link><span className="block text-[12px] text-muted">{o.company ?? 'No company'} · {o.stage}</span></span>
                      <StatusBadge tone={contact(o.contactStatus).tone}>{contact(o.contactStatus).label}</StatusBadge>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
            <Panel title="Recent activity" subtitle="Immutable recruiter timeline" actions={<Link href={`/people/${id}?tab=activity`} className="text-[13px] font-semibold text-link">Full activity</Link>}>
              {recent.length === 0 ? <EmptyState compact title="No activity yet" body="Messages, stage changes, notes and calls appear here." /> : (
                <ol className="divide-y divide-line">
                  {recent.map((a) => (
                    <li key={a.id} className="px-4 py-2"><p className="text-[13px] text-ink">{a.summary}</p><p className="text-[11.5px] text-muted"><time dateTime={a.occurredAt.toISOString()} title={fmtDateTime(a.occurredAt, tz)}>{ago(a.occurredAt)}</time> · {a.actorName ?? (a.actorKind === 'system' ? 'System' : a.actorKind === 'webhook' ? 'Krisp' : a.actorKind)}</p></li>
                  ))}
                </ol>
              )}
            </Panel>
          </div>
        </div>
        <aside className="flex flex-col gap-4" aria-label="Candidate details">
          <div className="hidden flex-col gap-4 xl:flex">
            <ContactCard emails={emails.map((e) => e.value)} phones={phones.map((p) => p.value)} linkedinUrl={c.linkedinUrl} />
          </div>
          <LatestCvCard candidateId={id} doc={latestCv ? { id: latestCv.id, filename: latestCv.originalFilename, version: latestCv.version, mime: latestCv.mimeType, extraction: latestCv.extractionStatus, uploadedAt: fmtDate(latestCv.uploadedAt, tz) } : null} canUpload={can(ctx.actor, 'document.upload')} />
          {opp && <div className="hidden xl:block"><NextActionCard candidateId={id} opp={opp} canWrite={can(ctx.actor, 'candidate.write')} tz={tz} /></div>}
          <Panel title="Tags and ownership">
            <div className="flex flex-col gap-3 p-4">
              <div className="flex flex-wrap gap-1.5">{c.tags.length ? c.tags.map((t) => <Link key={t} href={`/people?tag=${encodeURIComponent(t)}`}><Tag>{t}</Tag></Link>) : <span className="text-[12.5px] text-faint">No tags</span>}</div>
              <p className="text-[13px] text-secondary"><span className="text-muted">Owner</span> · {c.ownerName ?? 'Unassigned'}</p>
              <p className="text-[13px] text-secondary"><span className="text-muted">Source</span> · {c.source ?? 'Not recorded'}</p>
            </div>
          </Panel>
          <Panel title="Privacy" actions={<Link href={`/people/${id}?tab=privacy`} className="text-[13px] font-semibold text-link">Details</Link>}>
            <ul className="space-y-1.5 p-4 text-[13px]">
              <li className="flex items-center gap-2"><Icon name="shield" size={16} className="text-muted" />Retention review {c.retentionReviewDate ? fmtDate(c.retentionReviewDate, tz) : 'not set (no policy adopted)'}</li>
              <li className="flex items-center gap-2"><Icon name={c.noticeStatus === 'sent' || c.noticeStatus === 'acknowledged' ? 'check' : 'info'} size={16} className="text-muted" />Privacy notice: {c.noticeStatus.replace('_', ' ')}</li>
              <li className="flex items-center gap-2"><Icon name={c.doNotContact ? 'alert' : 'check'} size={16} className={c.doNotContact ? 'text-danger' : 'text-muted'} />{c.doNotContact ? 'Do not contact' : 'Contact permitted'}</li>
              {c.lawfulBasis && <li className="flex items-center gap-2"><Icon name="document" size={16} className="text-muted" />Lawful basis: {c.lawfulBasis.replace('_', ' ')}</li>}
            </ul>
          </Panel>
        </aside>
      </div>
    );
  }

  async function Calls() {
    const meetings = await krisp.listMeetings(db, ctx.actor, { candidateId: id });
    return (
      <Panel title="Calls and transcripts" subtitle="Krisp meetings linked to this person">
        {meetings.length === 0 ? <EmptyState illustration="empty-calls" title="No calls linked" body="Krisp meetings appear here when an attendee email matches this person or a recruiter links the call." action={<ButtonLink href="/calls" size="sm">Open calls</ButtonLink>} /> : (
          <ul className="divide-y divide-line">
            {meetings.map((m) => (
              <li key={m.id}><Link href={`/calls?meeting=${m.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-subtle">
                <Icon name="transcript" className="text-muted" />
                <span className="min-w-0 flex-1"><span className="block truncate text-[13.5px] font-semibold">{m.title ?? 'Untitled call'}</span><span className="block text-[12px] text-muted">{fmtDateTime(m.started_at, tz)}{m.duration_seconds ? ` · ${Math.round(m.duration_seconds / 60)} min` : ''}{m.job_title ? ` · ${m.job_title}` : ''}</span></span>
                <StatusBadge tone={m.consent_status === 'obtained' || m.consent_status === 'not_required' ? 'ok' : m.consent_status === 'declined' ? 'danger' : 'warn'}>Consent {m.consent_status.replace('_', ' ')}</StatusBadge>
                <StatusBadge tone={m.review_status === 'complete' ? 'ok' : m.analysis_status === 'complete' ? 'ai' : 'neutral'}>{m.review_status === 'complete' ? 'Review complete' : m.analysis_status === 'complete' ? 'Human review needed' : m.speakers_assigned ? 'Ready to analyse' : 'Assign speakers'}</StatusBadge>
              </Link></li>
            ))}
          </ul>
        )}
      </Panel>
    );
  }

  async function OutreachTabLoader() {
    const h = await outreach.outreachHistory(db, ctx.actor, id);
    return <OutreachTab candidateId={id} tz={tz} canSend={can(ctx.actor, 'outreach.send')} canDraft={can(ctx.actor, 'outreach.draft')}
      messages={h.messages.map((m) => ({ ...m, sentAt: m.sentAt?.toISOString() ?? null, createdAt: m.createdAt.toISOString() }))}
      responses={h.responses.map((r) => ({ id: r.id, outcome: r.outcome, responseText: r.responseText, respondedAt: r.respondedAt.toISOString(), channel: r.channel, aiSuggestedOutcome: r.aiSuggestedOutcome }))} />;
  }

  async function PrivacyLoader() {
    const isAdmin = can(ctx.actor, 'candidate.delete');
    const dups = can(ctx.actor, 'candidate.merge') ? await candidates.duplicatesFor(db, ctx.actor, id) : [];
    const dupDetails = await Promise.all(dups.slice(0, 5).map(async (d) => {
      try { const o = await candidates.getCandidate(db, ctx.actor, d.candidateId); return { ...d, record: { fullName: o.fullName, preferredName: o.preferredName, linkedinUrl: o.linkedinUrl, currentEmployer: o.currentEmployer, currentTitle: o.currentTitle, location: o.location, timezone: o.timezone, noticePeriod: o.noticePeriod, compensationExpectation: o.compensationExpectation, source: o.source, ownerId: o.ownerName, generalNotes: o.generalNotes } }; } catch { return null; }
    }));
    void identity;
    return <PrivacyTab candidateId={id} tz={tz}
      person={{ fullName: c.fullName, version: c.version, dataSource: c.dataSource, lawfulBasis: c.lawfulBasis, noticeStatus: c.noticeStatus, noticeSentAt: c.noticeSentAt?.toISOString() ?? null, dnc: c.doNotContact, dncReason: c.doNotContactReason, retentionReviewDate: c.retentionReviewDate, purgeScheduledAt: c.purgeScheduledAt?.toISOString() ?? null, createdAt: c.createdAt.toISOString(), updatedAt: c.updatedAt.toISOString(),
        current: { fullName: c.fullName, preferredName: c.preferredName, linkedinUrl: c.linkedinUrl, currentEmployer: c.currentEmployer, currentTitle: c.currentTitle, location: c.location, timezone: c.timezone, noticePeriod: c.noticePeriod, compensationExpectation: c.compensationExpectation, source: c.source, ownerId: c.ownerName, generalNotes: c.generalNotes } }}
      duplicates={dupDetails.filter((d): d is NonNullable<typeof d> => !!d)}
      canEdit={can(ctx.actor, 'candidate.write')} isAdmin={isAdmin} canExport={can(ctx.actor, 'candidate.export')} canMerge={can(ctx.actor, 'candidate.merge')} />;
  }
}
