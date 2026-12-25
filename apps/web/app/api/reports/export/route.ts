import { reports, ValidationError } from '@kestrel/core';
import { query } from '@/lib/server/http';
import { boot } from '@/lib/server/runtime';
import { parseFilters } from '@/components/reports/filters';

export const dynamic = 'force-dynamic';

const SECTIONS = ['drill', 'outreach-by-channel', 'by-template', 'by-job', 'by-recruiter', 'sources', 'pipeline-stages', 'recruiter-activity'] as const;

// CSV export of a report section with the same filters as the screen. Permission report.export is checked (and the
// export audited) by reports.exportReportCsv; report.read_all sections are checked by their own queries.
export async function GET(req: Request) {
  return query(async (ctx) => {
    const { db } = await boot();
    const sp = Object.fromEntries(new URL(req.url).searchParams) as Record<string, string>;
    const section = sp.section as (typeof SECTIONS)[number];
    if (!SECTIONS.includes(section)) throw new ValidationError('Unknown report section.');
    const { filter } = parseFilters(sp);
    let data: Record<string, unknown>[] = [];
    if (section === 'drill') {
      const metric = sp.metric as (typeof reports.DRILL_METRICS)[number];
      if (!(reports.DRILL_METRICS as readonly string[]).includes(metric)) throw new ValidationError('Unknown report figure.');
      data = (await reports.drilldown(db, ctx.actor, metric, filter, sp.arg)).map((r) => ({ person: r.full_name, job: r.job_title, stage: r.stage, contact_status: r.contact_status, owner: r.owner_name, last_activity_at: r.last_activity_at }));
    } else if (['outreach-by-channel', 'by-template', 'by-job', 'by-recruiter'].includes(section)) {
      const o = await reports.outreachReport(db, ctx.actor, filter);
      if (section === 'outreach-by-channel') data = o.byChannel.map((c) => ({ channel: c.channel, opportunities_messaged: c.sent, replied: c.replied }));
      if (section === 'by-template') data = o.byTemplate.map((t) => ({ template: t.name, sent: t.sent, replied: t.replied, positive: t.positive }));
      if (section === 'by-job') data = o.byJob.map((j) => ({ job: j.title, contacted: j.contacted, replied: j.replied }));
      if (section === 'by-recruiter') data = o.byRecruiter.map((r) => ({ recruiter: r.name, contacted: r.contacted, replied: r.replied }));
    } else if (section === 'sources') {
      data = (await reports.sourceReport(db, ctx.actor, filter)) as unknown as Record<string, unknown>[];
    } else if (section === 'pipeline-stages') {
      data = (await reports.pipelineReport(db, ctx.actor, filter)).byStage.map((s) => ({ stage: s.stage, kind: s.kind, opportunities: s.n }));
    } else if (section === 'recruiter-activity') {
      data = (await reports.recruiterActivityReport(db, ctx.actor, filter)).map(({ user_id: _u, ...rest }) => rest);
    }
    const csv = await reports.exportReportCsv(db, ctx.actor, section === 'drill' ? `drill:${sp.metric}` : section, data);
    const name = `kestrel-${section}${section === 'drill' ? `-${sp.metric}` : ''}-${new Date().toISOString().slice(0, 10)}.csv`;
    return new Response('﻿' + csv, { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${name}"`, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
  });
}
