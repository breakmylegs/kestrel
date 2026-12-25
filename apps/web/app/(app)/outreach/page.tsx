import Link from 'next/link';
import { candidates, outreach, jobs, ai, records, workspaceSvc, providers, can, AppError } from '@kestrel/core';
import { requireCtx } from '@/lib/server/session';
import { boot } from '@/lib/server/runtime';
import { PageHeader, cx, EmptyState, ButtonLink } from '@/components/ui/primitives';
import { Composer, type ComposeData } from './composer';
import { DraftsTab } from './drafts-tab';
import { TasksTab } from './tasks-tab';
import { TemplatesTab } from './templates-tab';

export const metadata = { title: 'Outreach' };

const TABS = [
  { key: 'compose', label: 'Compose' },
  { key: 'drafts', label: 'Drafts' },
  { key: 'tasks', label: 'Tasks' },
  { key: 'templates', label: 'Templates' },
] as const;

export default async function OutreachPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireCtx();
  const { db } = await boot();
  const sp = await searchParams;
  const tab = (TABS.find((t) => t.key === sp.tab)?.key ?? 'compose') as (typeof TABS)[number]['key'];
  const tz = ctx.user.timezone;
  const qs = (t: string) => { const p = new URLSearchParams(); if (t !== 'compose') p.set('tab', t); if (sp.candidate && t === 'compose') p.set('candidate', sp.candidate); if (sp.opp && t === 'compose') p.set('opp', sp.opp); return `/outreach${p.size ? `?${p}` : ''}`; };

  let body: React.ReactNode;
  if (tab === 'drafts') {
    const list = await outreach.listDrafts(db, ctx.actor, { mine: !can(ctx.actor, 'report.read_all') });
    body = <DraftsTab tz={tz} drafts={list.map((d) => ({ ...d, createdAt: d.createdAt.toISOString(), updatedAt: d.updatedAt.toISOString() }))} canDraft={can(ctx.actor, 'outreach.draft')} />;
  } else if (tab === 'tasks') {
    const status = sp.status === 'done' ? 'done' : 'open';
    const list = await records.listTasks(db, ctx.actor, { mine: true, status, limit: 300 });
    body = <TasksTab tz={tz} status={status} tasks={list.map((t) => ({ ...t, dueAt: t.dueAt?.toISOString() ?? null, completedAt: t.completedAt?.toISOString() ?? null }))} canWrite={can(ctx.actor, 'task.write')} />;
  } else if (tab === 'templates') {
    const list = await outreach.listTemplates(db, ctx.actor, { includeInactive: true });
    body = <TemplatesTab templates={list} variables={[...outreach.TEMPLATE_VARIABLES]} canEdit={can(ctx.actor, 'outreach.draft')} />;
  } else {
    body = await compose(db, ctx, sp);
  }

  return (
    <>
      <PageHeader title="Outreach" subtitle="Draft with evidence, edit freely, then copy to LinkedIn or send deliberately through Gmail." />
      <nav aria-label="Outreach sections" className="mb-4 flex gap-1 overflow-x-auto border-b border-line">
        {TABS.map((t) => (
          <Link key={t.key} href={qs(t.key)} aria-current={tab === t.key ? 'page' : undefined}
            className={cx('-mb-px shrink-0 border-b-2 px-3 py-2.5 text-[13.5px] font-semibold', tab === t.key ? 'border-action text-action' : 'border-transparent text-muted hover:text-ink')}>{t.label}</Link>
        ))}
      </nav>
      {body}
    </>
  );
}

async function compose(db: Awaited<ReturnType<typeof boot>>['db'], ctx: Awaited<ReturnType<typeof requireCtx>>, sp: Record<string, string | undefined>) {
  const actor = ctx.actor;
  if (!can(actor, 'outreach.draft')) {
    return <EmptyState title="Composing is not available for your role" body="You can read outreach history on each person's record. Ask an administrator if you need to draft messages." illustration="empty-candidates" />;
  }
  const ws = await workspaceSvc.getWorkspace(db, actor.workspaceId);
  const availability = ai.aiAvailability(ws);
  let draft: ComposeData['draft'] = null;
  let candidateId = sp.candidate ?? null;
  let oppId = sp.opp ?? null;
  if (sp.draft) {
    try {
      const d = await outreach.getDraft(db, actor, sp.draft);
      draft = { id: d.id, version: d.version, subject: d.subject, body: d.body, channel: d.channel, status: d.status, generatedBy: d.generatedBy, aiAnalysisId: d.aiAnalysisId };
      candidateId = d.candidateId; oppId = d.candidateJobId;
    } catch (e) { if (!(e instanceof AppError)) throw e; }
  }
  const conn = await outreach.gmailConnection(db, actor.workspaceId, actor.userId);
  const base: ComposeData = {
    tz: ctx.user.timezone, aiAvailable: availability.available, aiReason: availability.reason, limits: outreach.linkedInLimits(ws),
    gmail: { configured: providers().google.configured(), connected: !!conn?.secretEnc && conn.status === 'connected', email: conn?.accountEmail ?? null, status: conn?.status ?? null },
    candidate: null, opportunities: [], opp: null, job: null, reasons: [], history: { messages: [], responses: [] }, templates: [], draft, uncertain: [],
    canSend: can(actor, 'outreach.send'), canPlan: can(actor, 'task.write'),
  };
  if (!candidateId) return <Composer data={base} />;
  let c;
  try { c = await candidates.getCandidate(db, actor, candidateId); } catch (e) {
    if (e instanceof AppError) return <EmptyState title="Person not found" body="They may have been deleted or merged, or you may not have access." action={<ButtonLink href="/outreach">Start again</ButtonLink>} />;
    throw e;
  }
  const opps = c.opportunities;
  const opp = opps.find((o) => o.id === oppId) ?? (oppId ? null : opps[0] ?? null);
  let job: ComposeData['job'] = null;
  let reasons: ComposeData['reasons'] = [];
  if (opp) {
    const j = await jobs.getJob(db, actor, opp.job_id);
    job = { id: j.id, title: j.title, company: j.companyName, location: j.location, workArrangement: j.workArrangement, sellPoints: j.sellPoints, criteria: j.criteria.filter((x) => x.status === 'confirmed' && x.active).map((x) => ({ key: x.key, name: x.name, requirement: x.requirement })) };
    const runs = await ai.latestAnalyses(db, actor, { candidateJobId: opp.id, kind: 'cv_assessment' });
    const okRun = runs.find((r) => r.status === 'succeeded');
    if (okRun) {
      const a = await ai.getAnalysis(db, actor, okRun.id);
      const out = a.output as { criteria?: { criterion_id: string; status: string; evidence: { excerpt: string; locator: string }[] }[] } | null;
      const names = new Map((a.criteriaSnapshot as { key: string; name: string }[] | null ?? []).map((s) => [s.key, s.name]));
      reasons = (out?.criteria ?? []).filter((x) => x.status === 'met' && x.evidence.length).slice(0, 4)
        .map((x) => ({ name: names.get(x.criterion_id) ?? x.criterion_id, excerpt: x.evidence[0]!.excerpt, locator: x.evidence[0]!.locator }));
    }
  }
  const hist = await outreach.outreachHistory(db, actor, c.id);
  const tpls = await outreach.listTemplates(db, actor);
  const uncertain = await outreach.uncertainSends(db, actor, c.id);
  return <Composer key={`${c.id}-${opp?.id ?? 'none'}-${draft?.id ?? 'new'}`} data={{
    ...base,
    candidate: { id: c.id, fullName: c.fullName, preferredName: c.preferredName, currentTitle: c.currentTitle, currentEmployer: c.currentEmployer, location: c.location, linkedinUrl: c.linkedinUrl, doNotContact: c.doNotContact, emails: c.contacts.filter((x) => x.kind === 'email' && !x.invalid).map((x) => x.value) },
    opportunities: opps.map((o) => ({ id: o.id, jobTitle: o.job_title, company: o.company, stage: o.stage_name, contactStatus: o.contact_status })),
    opp: opp?.id ?? null, job, reasons,
    history: {
      messages: hist.messages.slice(0, 8).map((m) => ({ id: m.id, channel: m.channel, status: m.status, subject: m.subject, at: (m.sentAt ?? m.createdAt).toISOString(), jobTitle: m.jobTitle })),
      responses: hist.responses.slice(0, 5).map((r) => ({ id: r.id, outcome: r.outcome, at: r.respondedAt.toISOString() })),
    },
    templates: tpls.map((t) => ({ id: t.id, name: t.name, channel: t.channel })),
    uncertain: uncertain.map((u) => ({ id: u.id, subject: u.subject, at: u.createdAt.toISOString() })),
  }} />;
}
