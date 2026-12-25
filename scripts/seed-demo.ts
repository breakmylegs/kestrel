// Synthetic demo data for local development, screenshots and end-to-end tests. Every person, company, email and phone
// number here is invented (example.test domains, Ofcom drama-range 07700 900xxx numbers). Never run against production.
import { createDb, migrate, schema, type Role } from '@kestrel/db';
import { workspaceSvc, jobs, candidates, pipeline, outreach, records, krisp, identity, config } from '@kestrel/core';
import { eq } from 'drizzle-orm';

if (process.env.NODE_ENV === 'production') { console.error('refusing to seed in production'); process.exit(1); }
const { db, close } = await createDb();
await migrate(db);
const ws = await workspaceSvc.ensureWorkspace(db);
const existing = await db.select().from(schema.job).where(eq(schema.job.workspaceId, ws.id));
if (existing.length) { console.log('already seeded'); await close(); process.exit(0); }

const roleClaim = config().OIDC_ROLE_CLAIM;
const mk = async (role: Role, name: string) => (await identity.upsertLogin(db, ws.id, 'urn:kestrel:test-identity', { sub: `test-${role}`, email: `${role}@example.test`, name, [roleClaim]: [role] }, roleClaim)).user;
const admin = await mk('workspace_admin', 'Avery Admin');
const rec = await mk('recruiter', 'Riley Recruiter');
const hm = await mk('hiring_manager', 'Harper Manager');
await mk('read_only', 'Robin Reader');
const A = (u: { id: string }, role: Role) => ({ userId: u.id, workspaceId: ws.id, role, kind: 'user' as const });
const r = A(rec, 'recruiter');
const day = (n: number) => new Date(Date.now() + n * 86_400_000);

const jobDefs = [
  { title: 'Principal Solution Architect', companyName: 'Northwind Energy', location: 'Edinburgh', workArrangement: 'hybrid' as const, description: 'Lead enterprise architecture for a customer-service transformation. Own target operating model, integration patterns and stakeholder alignment across contact-centre platforms.', recruiterNotes: 'Client values CCaaS depth and board-level communication.', sellPoints: 'Greenfield platform, executive sponsorship, two days a week in office.', crit: [['Enterprise architecture leadership', 'required', 5], ['Contact-centre platforms (CCaaS)', 'required', 4], ['Board-level communication', 'preferred', 3], ['Energy retail exposure', 'preferred', 2]] },
  { title: 'Head of Product Design', companyName: 'Harbour Cloud', location: 'Remote (UK)', workArrangement: 'remote' as const, description: 'Lead a design team of eight across web and mobile. Build the design system and research practice.', sellPoints: 'Fully remote, strong design culture.', crit: [['Design leadership of 5+ designers', 'required', 5], ['Design systems', 'required', 4], ['B2B SaaS', 'preferred', 2]] },
  { title: 'Senior Data Engineer', companyName: 'Cobalt Systems', location: 'Glasgow', workArrangement: 'hybrid' as const, description: 'Build streaming and batch pipelines on a modern lakehouse.', crit: [['Production data pipelines', 'required', 5], ['Streaming (Kafka or similar)', 'preferred', 3]] },
  { title: 'Engineering Manager, Payments', companyName: 'Fenwick Pay', location: 'London', workArrangement: 'office' as const, description: 'Manage two squads building card and open-banking payments.', crit: [['People management', 'required', 5], ['Payments domain', 'preferred', 3]] },
];
const first = ['Alex', 'Sam', 'Jordan', 'Casey', 'Morgan', 'Taylor', 'Jamie', 'Robin', 'Drew', 'Quinn', 'Rowan', 'Avery', 'Skyler', 'Reese', 'Emerson', 'Finley', 'Harley', 'Kendall', 'Logan', 'Parker', 'Sasha', 'Blake', 'Cameron', 'Dakota'];
const last = ['Synthetic', 'Example', 'Sample', 'Placeholder', 'Testwood', 'Mockridge', 'Fauxley', 'Demo', 'Fictive', 'Madeup', 'Pretend', 'Notreal'];
const employers = ['Meridian Telecom', 'Vantage Cloud', 'Helix Mobility', 'Granite Bank', 'Lumen Retail', 'Orbit Logistics', 'Quarry Health', 'Beacon Media'];
const titles = ['Lead Solutions Architect', 'Enterprise Architect', 'Design Director', 'Principal Designer', 'Data Engineer', 'Staff Engineer', 'Engineering Manager', 'Head of Platform'];
const sources = ['LinkedIn', 'Referral', 'CV database', 'Event', 'Inbound'];

let n = 0;
for (const [ji, jd] of jobDefs.entries()) {
  const { crit, ...input } = jd;
  const job = await jobs.createJob(db, r, { ...input, hiringManagerId: ji === 0 ? hm.id : null, hiringManagerName: ji === 0 ? 'Harper Manager' : 'Client hiring manager', compensationNotes: 'Synthetic band for demo', targetFillDate: day(45 + ji * 10).toISOString().slice(0, 10) });
  for (const [name, requirement, weight] of crit) await jobs.addCriterion(db, r, job.id, { name: name as string, requirement: requirement as 'required', weight: weight as number });
  const stages = (await pipeline.jobBoard(db, r, job.id)).stages;
  const count = [14, 9, 7, 5][ji]!;
  for (let i = 0; i < count; i++) {
    n++;
    const fn = first[n % first.length]!, ln = last[(n * 7) % last.length]!;
    const c = await candidates.createCandidate(db, r, {
      fullName: `${fn} ${ln}`, emails: [{ value: `${fn}.${ln}.${n}@example.test`.toLowerCase(), label: 'personal' }], phones: [{ value: `07700 900${String(100 + n).slice(-3)}`, label: 'mobile' }],
      linkedinUrl: `https://www.linkedin.com/in/${fn}-${ln}-${n}`.toLowerCase(), currentEmployer: employers[n % employers.length], currentTitle: titles[(n + ji) % titles.length], location: ['Edinburgh', 'Glasgow', 'Manchester', 'London', 'Leeds'][n % 5],
      source: sources[n % sources.length], tags: [['CCaaS', 'Azure', 'Leadership'], ['Design systems', 'Research'], ['Kafka', 'Python'], ['Payments', 'Management']][ji]!.slice(0, 1 + (n % 3)), lawfulBasis: 'legitimate_interests', noticeStatus: n % 3 ? 'sent' : 'not_sent',
    }, { jobId: job.id, allowDuplicate: true });
    const cj = (await candidates.getCandidate(db, r, c.id)).opportunities[0]!;
    const progress = i % 7;
    if (progress >= 1) {
      const d = await outreach.createDraft(db, r, { candidateId: c.id, candidateJobId: cj.id, channel: 'linkedin_connection', body: `Hi ${fn}, I'm recruiting for a ${job.title} role at ${input.companyName}. Your background looked relevant; open to a short chat?` });
      if (progress >= 2) await outreach.markLinkedInSent(db, r, d.id, day(-(8 - progress) - (i % 4)));
    }
    if (progress >= 3) await outreach.recordResponse(db, r, { candidateId: c.id, candidateJobId: cj.id, outcome: progress === 3 ? 'neutral' : 'positive', responseText: 'Synthetic reply text for the demo.', respondedAt: day(-(6 - progress) + 0.3) });
    if (progress >= 4) await pipeline.moveStage(db, r, cj.id, stages.find((s) => s.key === (['replied', 'recruiter_screen', 'submitted'][progress - 4] ?? 'replied'))!.id);
    if (progress === 0 && i % 2) await records.createTask(db, r, { title: 'Send first message', taskType: 'linkedin', candidateId: c.id, jobId: job.id, candidateJobId: cj.id, dueAt: day(i % 3 - 1), source: 'outreach_plan' });
    if (progress === 2) await records.createTask(db, r, { title: 'Follow up by email', taskType: 'follow_up', candidateId: c.id, jobId: job.id, candidateJobId: cj.id, dueAt: day((i % 3) - 1) });
  }
}

// A Krisp meeting that matches nobody (Unmatched calls queue) and one that matches a candidate.
await krisp.upsertMeeting(db, ws.id, krisp.normaliseMeeting({ id: 'demo-unmatched-1', title: 'Intro call', start_time: day(-1).toISOString(), duration: 1500, attendees: [{ name: 'Unknown Person', email: 'unknown.person@example.test' }],
  transcript: [{ speaker: 'Speaker 1', start: 3, text: 'Thanks for making time today.' }, { speaker: 'Speaker 2', start: 8, text: 'Happy to. I lead an architecture team of six.' }] }), { ownerUserId: rec.id });
const [anyCand] = await db.select().from(schema.candidateContactPoint).where(eq(schema.candidateContactPoint.kind, 'email')).limit(1);
await krisp.upsertMeeting(db, ws.id, krisp.normaliseMeeting({ id: 'demo-linked-1', title: 'Recruiter screen: Principal Solution Architect', start_time: day(-2).toISOString(), duration: 1800,
  attendees: [{ name: 'Candidate', email: anyCand!.value }, { name: 'Riley Recruiter', email: 'recruiter@example.test' }],
  transcript: [
    { speaker: 'Speaker 1', start: 5, text: 'Could you walk me through your largest contact-centre programme?' },
    { speaker: 'Speaker 2', start: 12, text: 'I led the move of a twelve-thousand-seat operation to a cloud contact-centre platform over eighteen months.' },
    { speaker: 'Speaker 1', start: 41, text: 'How involved were you with the board?' },
    { speaker: 'Speaker 2', start: 47, text: 'I presented the architecture roadmap to the executive committee quarterly.' },
    { speaker: 'Speaker 2', start: 70, text: 'My notice period is two months.' },
  ], action_items: [{ text: 'Send the role brief' }] }), { ownerUserId: rec.id });

await outreach.saveTemplate(db, r, { name: 'Architecture intro (LinkedIn)', channel: 'linkedin_connection', purpose: 'First touch for architecture roles', body: 'Hi {{first_name}}, I am recruiting a {{job_title}} for {{company}}. Your work as {{current_title}} stood out. Open to a short chat?' });
await outreach.saveTemplate(db, r, { name: 'Follow-up email', channel: 'email_followup', subject: '{{job_title}} at {{company}}', body: 'Hi {{first_name}},\n\nFollowing up on my note about the {{job_title}} role. {{sell_points}}\n\nWould a 20-minute call this week work?\n\n{{recruiter_name}}' });
void admin;
console.log(`seeded ${n} synthetic candidates across ${jobDefs.length} jobs`);
await close();
