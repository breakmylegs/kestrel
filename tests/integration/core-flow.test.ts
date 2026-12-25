import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { eq } from 'drizzle-orm';
import { schema } from '@kestrel/db';
import { jobs, candidates, pipeline, records, outreach, reports, todaySvc, privacy, importer, documents, identity, ForbiddenError, NotFoundError } from '@kestrel/core';
import { setup, mockProviders, GmailError, type TestEnv } from '../helpers';

let env: TestEnv;
beforeAll(async () => { env = await setup(); mockProviders(); });
afterAll(async () => { await env?.close(); });

describe('jobs, criteria and candidates', () => {
  let jobId: string, candId: string, cjId: string;

  it('creates a job and confirms criteria', async () => {
    const r = env.actors.recruiter;
    const j = await jobs.createJob(env.db, r, { title: 'Principal Solution Architect', companyName: 'Example Energy', location: 'Edinburgh', workArrangement: 'hybrid', description: 'Lead architecture.', hiringManagerId: env.actors.hiring_manager.userId, compensationNotes: 'Up to 120k' });
    jobId = j.id;
    const c1 = await jobs.addCriterion(env.db, r, jobId, { name: 'Enterprise architecture', requirement: 'required', weight: 5 });
    const c2 = await jobs.addCriterion(env.db, r, jobId, { name: 'Contact centre platforms', requirement: 'preferred', weight: 2 });
    expect([c1.key, c2.key]).toEqual(['C1', 'C2']);
    expect((await jobs.activeCriteria(env.db, jobId)).length).toBe(2);
    const got = await jobs.getJob(env.db, env.actors.read_only, jobId);
    expect(got.compensationNotes).toBeNull(); // restricted
    expect((await jobs.getJob(env.db, r, jobId)).compensationNotes).toBe('Up to 120k');
  });

  it('creates candidates, detects exact duplicates and suggests fuzzy ones', async () => {
    const r = env.actors.recruiter;
    const c = await candidates.createCandidate(env.db, r, { fullName: 'Jordan Example', emails: [{ value: 'Jordan.Example+cv@gmail.com', label: 'personal' }], phones: [{ value: '07700 900123', label: 'mobile' }], linkedinUrl: 'https://uk.linkedin.com/in/jordan-example/', currentEmployer: 'Acme Ltd', source: 'LinkedIn' }, { jobId });
    candId = c.id;
    expect(c.linkedinCanonical).toBe('https://www.linkedin.com/in/jordan-example');
    await expect(candidates.createCandidate(env.db, r, { fullName: 'J. Example', emails: [{ value: 'jordanexample@googlemail.com', label: 'personal' }] })).rejects.toThrow(/already exists/);
    await expect(candidates.createCandidate(env.db, r, { fullName: 'Someone', phones: [{ value: '+44 7700 900123', label: 'mobile' }] })).rejects.toThrow(/already exists/);
    const dups = await candidates.findDuplicates(env.db, env.workspaceId, { fullName: 'Jordan Exampel', currentEmployer: 'Acme Ltd' });
    expect(dups.some((d) => d.signal === 'name' && !d.exact)).toBe(true);
    const opp = (await candidates.getCandidate(env.db, r, candId)).opportunities[0]!;
    cjId = opp.id;
    expect(opp.stage_name).toBe('Identified');
    expect(opp.contact_status).toBe('not_contacted');
  });

  it('enforces roles and workspace isolation server-side', async () => {
    await expect(candidates.createCandidate(env.db, env.actors.read_only, { fullName: 'Nope' })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(candidates.getCandidate(env.db, env.other.admin, candId)).rejects.toBeInstanceOf(NotFoundError);
    await expect(jobs.getJob(env.db, env.other.admin, jobId)).rejects.toBeInstanceOf(NotFoundError);
    // The hiring manager sees their job's candidate but not unrelated ones.
    expect((await candidates.getCandidate(env.db, env.actors.hiring_manager, candId)).id).toBe(candId);
    const loose = await candidates.createCandidate(env.db, env.actors.recruiter, { fullName: 'Unrelated Person' });
    await expect(candidates.getCandidate(env.db, env.actors.hiring_manager, loose.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(pipeline.moveStage(env.db, env.actors.hiring_manager, cjId, 'x')).rejects.toBeInstanceOf(ForbiddenError);
    await expect(privacy.exportCandidate(env.db, env.actors.read_only, candId)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('LinkedIn: copy does not mean sent; mark sent updates status; response recorded', async () => {
    const r = env.actors.recruiter;
    const d = await outreach.createDraft(env.db, r, { candidateId: candId, candidateJobId: cjId, channel: 'linkedin_connection', body: 'Hi Jordan, I am hiring for a principal architect role.' });
    await outreach.recordCopied(env.db, r, d.id);
    let cj = await pipeline.getOpportunity(env.db, r, cjId);
    expect(cj.contactStatus).toBe('draft_ready');
    await outreach.markLinkedInSent(env.db, r, d.id, new Date(Date.now() - 3600_000));
    cj = await pipeline.getOpportunity(env.db, r, cjId);
    expect(cj.contactStatus).toBe('contacted');
    expect(cj.firstContactedAt).toBeTruthy();
    await expect(outreach.markLinkedInSent(env.db, r, d.id, new Date())).rejects.toThrow(/already/);
    await outreach.recordResponse(env.db, r, { candidateId: candId, candidateJobId: cjId, outcome: 'positive', responseText: 'Happy to talk' });
    cj = await pipeline.getOpportunity(env.db, r, cjId);
    expect(cj.contactStatus).toBe('replied_positive');
    expect(cj.firstRepliedAt).toBeTruthy();
  });

  it('Gmail: sends once, refuses duplicates, handles rejection, revocation and ambiguous timeouts', async () => {
    const r = env.actors.recruiter;
    const mocks = mockProviders();
    await outreach.saveGmailConnection(env.db, r, { refreshToken: 'rt-secret-value', scopes: ['https://www.googleapis.com/auth/gmail.send'], email: 'riley@example.test' });
    const [conn] = await env.db.select().from(schema.integrationConnection).where(eq(schema.integrationConnection.provider, 'google'));
    expect(conn!.secretEnc).not.toContain('rt-secret-value');
    const d = await outreach.createDraft(env.db, r, { candidateId: candId, candidateJobId: cjId, channel: 'email', subject: 'Architect role', body: 'Hello Jordan' });
    await expect(outreach.sendDraftViaGmail(env.db, r, d.id, { to: 'stranger@example.test', subject: 's', body: 'b', expectedVersion: d.version })).rejects.toThrow(/stored on this person/);
    const res = await outreach.sendDraftViaGmail(env.db, r, d.id, { to: 'Jordan.Example+cv@gmail.com', subject: 'Architect role – Édinburgh', body: 'Hello Jordan', expectedVersion: d.version });
    expect(res.status).toBe('sent');
    expect(mocks.sent).toHaveLength(1);
    expect(mocks.sent[0]!.raw).toMatch(/Subject: =\?UTF-8\?B\?/);
    expect(mocks.sent[0]!.raw).not.toMatch(/\r\n\r\n.*Hello Jordan/s); // body is base64 encoded
    await expect(outreach.sendDraftViaGmail(env.db, r, d.id, { to: 'Jordan.Example+cv@gmail.com', subject: 'x', body: 'y', expectedVersion: d.version })).rejects.toThrow();
    expect(mocks.sent).toHaveLength(1);

    // Rejection: nothing sent, status failed.
    mockProviders({ google: { ...mocks.p.google, send: async () => { throw new GmailError('rejected', 'bad'); } } });
    const d2 = await outreach.createDraft(env.db, r, { candidateId: candId, candidateJobId: cjId, channel: 'email', subject: 'Follow up', body: 'Hi' });
    expect((await outreach.sendDraftViaGmail(env.db, r, d2.id, { to: 'Jordan.Example+cv@gmail.com', subject: 'Follow up', body: 'Hi', expectedVersion: d2.version })).status).toBe('failed');

    // Ambiguous: uncertain, never retried, blocks resend until resolved.
    let calls = 0;
    mockProviders({ google: { ...mocks.p.google, send: async () => { calls++; throw new GmailError('ambiguous', 'timeout'); } } });
    const d3 = await outreach.createDraft(env.db, r, { candidateId: candId, candidateJobId: cjId, channel: 'email', subject: 'Third', body: 'Hi' });
    const u = await outreach.sendDraftViaGmail(env.db, r, d3.id, { to: 'Jordan.Example+cv@gmail.com', subject: 'Third', body: 'Hi', expectedVersion: d3.version });
    expect(u.status).toBe('uncertain');
    await expect(outreach.sendDraftViaGmail(env.db, r, d3.id, { to: 'Jordan.Example+cv@gmail.com', subject: 'Third', body: 'Hi', expectedVersion: d3.version })).rejects.toThrow(/uncertain/);
    expect(calls).toBe(1);
    await outreach.resolveUncertainSend(env.db, r, u.messageId, true);

    // Revoked.
    mockProviders({ google: { ...mocks.p.google, send: async () => { throw new GmailError('revoked', 'invalid_grant'); } } });
    const d4 = await outreach.createDraft(env.db, r, { candidateId: candId, channel: 'email', subject: 'Fourth', body: 'Hi' });
    const rv = await outreach.sendDraftViaGmail(env.db, r, d4.id, { to: 'Jordan.Example+cv@gmail.com', subject: 'Fourth', body: 'Hi', expectedVersion: d4.version });
    expect(rv.status).toBe('failed');
    const [c2] = await env.db.select().from(schema.integrationConnection).where(eq(schema.integrationConnection.provider, 'google'));
    expect(c2!.status).toBe('revoked');
    mockProviders();
  });

  it('moves stages with history, requires a reason for rejection', async () => {
    const r = env.actors.recruiter;
    const { stages } = await pipeline.jobBoard(env.db, r, jobId);
    const screen = stages.find((s) => s.key === 'recruiter_screen')!;
    const rejected = stages.find((s) => s.key === 'rejected')!;
    await pipeline.moveStage(env.db, r, cjId, screen.id);
    await expect(pipeline.moveStage(env.db, r, cjId, rejected.id)).rejects.toThrow(/reason/);
    const hist = await env.db.select().from(schema.candidateJobStageHistory).where(eq(schema.candidateJobStageHistory.candidateJobId, cjId));
    expect(hist.length).toBe(2);
    const err = await env.db.delete(schema.candidateJobStageHistory).then(() => null, (e: Error & { cause?: Error }) => e);
    expect(String(err?.cause?.message ?? err?.message)).toMatch(/append-only/);
  });

  it('reports reflect real events and drill down', async () => {
    const r = env.actors.recruiter;
    const out = await reports.outreachReport(env.db, r, {});
    expect(out.linkedinSent).toBe(1);
    expect(out.gmailSent).toBe(2); // first send + resolved uncertain
    expect(out.responses.positive).toBe(1);
    expect(out.responseRate).toBe(100);
    const pipe = await reports.pipelineReport(env.db, r, {});
    expect(pipe.funnel.find((f) => f.milestone === 'screen')!.n).toBe(1);
    const dd = await reports.drilldown(env.db, r, 'positive', {});
    expect(dd.map((x) => x.candidate_id)).toContain(candId);
    const t = await todaySvc.today(env.db, r);
    expect(t.integrations.length).toBe(4);
    expect(reports.toCsv([{ a: '=1+1', b: 'x,y' }])).toBe("a,b\r\n'=1+1,\"x,y\"");
  });

  it('notes, tasks and timeline', async () => {
    const r = env.actors.recruiter;
    const n = await records.addNote(env.db, r, { candidateId: candId, body: 'Strong on architecture', confidentiality: 'confidential' });
    await records.editNote(env.db, r, n.id, n.version, 'Strong on enterprise architecture');
    expect((await records.listNotes(env.db, env.actors.read_only, { candidateId: candId })).length).toBe(0);
    const t = await records.createTask(env.db, r, { title: 'Call Jordan', candidateId: candId, dueAt: new Date(Date.now() - 86_400_000) });
    expect((await todaySvc.today(env.db, r)).overdue.map((x) => x.id)).toContain(t.id);
    await records.setTaskStatus(env.db, r, t.id, 'done');
    const tl = await records.timeline(env.db, r, { candidateId: candId });
    expect(tl.some((a) => a.type === 'task.completed')).toBe(true);
  });

  it('documents: accepts a text CV, rejects mismatched and malicious files, extracts text', async () => {
    const r = env.actors.recruiter;
    const cv = Buffer.from('Jordan Example\njordan@example.test\n\nExperience\n\nLed enterprise architecture for a utility for six years, owning the target operating model and a team of twelve architects across three regions.\n\nSkills\n\nAmazon Connect, Genesys Cloud, TOGAF.');
    const doc = await documents.uploadDocument(env.db, r, candId, { name: '../../etc/<script>cv.txt', type: 'text/plain', data: cv });
    expect(doc.originalFilename).not.toContain('/');
    expect(doc.originalFilename).not.toContain('<');
    await documents.processDocument(env.db, doc.id);
    const [stored] = await env.db.select().from(schema.candidateDocument).where(eq(schema.candidateDocument.id, doc.id));
    expect(stored!.extractionStatus).toBe('complete');
    expect(stored!.pageMap!.length).toBeGreaterThan(2);
    expect((await documents.readDocumentBytes(stored!)).equals(cv)).toBe(true);
    await expect(documents.uploadDocument(env.db, r, candId, { name: 'cv.pdf', type: 'application/pdf', data: Buffer.from('not a pdf at all') })).rejects.toThrow(/not a valid PDF/);
    await expect(documents.uploadDocument(env.db, r, candId, { name: 'cv.txt', data: Buffer.from('<html><script>alert(1)</script></html>') })).rejects.toThrow(/HTML/);
    await expect(documents.uploadDocument(env.db, r, candId, { name: 'cv.docm', data: Buffer.from('x') })).rejects.toThrow(/Macro/);
    await expect(documents.uploadDocument(env.db, r, candId, { name: 'cv.exe', data: Buffer.from('MZ') })).rejects.toThrow(/not accepted/);
    await expect(documents.uploadDocument(env.db, r, candId, { name: 'cv.txt', data: Buffer.from('X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR') })).rejects.toThrow(/malware/);
  });

  it('CSV import previews and commits, skipping duplicates', async () => {
    const r = env.actors.recruiter;
    const csv = 'Name,Email,Company,Title\r\n"Casey Synthetic",casey@example.test,Example Co,Engineer\r\nJordan Example,jordanexample@gmail.com,Acme,Arch\r\n';
    const prev = await importer.previewImport(env.db, r, csv);
    expect(prev.mapping).toMatchObject({ Name: 'fullName', Email: 'email', Company: 'currentEmployer', Title: 'currentTitle' });
    expect(prev.preview[1]!.exactDuplicate).toBeTruthy();
    const res = await importer.commitImport(env.db, r, { csv, mapping: prev.mapping, jobId, skipRows: [3] });
    expect(res).toMatchObject({ created: 1, skipped: 1 });
  });

  it('admin maps roles; login maps by issuer and subject', async () => {
    await identity.setRoleMapping(env.db, env.actors.workspace_admin, 'kestrel-recruiters', 'recruiter');
    const res = await identity.upsertLogin(env.db, env.workspaceId, 'https://id.example.test', { sub: 'new-sub-1', email: 'new@example.test', name: 'New Person', 'urn:zitadel:iam:org:project:roles': { 'kestrel-recruiters': { '1': 'x' } } }, 'urn:zitadel:iam:org:project:roles');
    expect(res.role).toBe('recruiter');
    await expect(identity.upsertLogin(env.db, env.workspaceId, 'https://id.example.test', { sub: 'no-role', email: 'new@example.test' }, 'urn:zitadel:iam:org:project:roles')).rejects.toThrow(/no role/);
    // Same email, different subject: a different user (never matched by email alone).
    const again = await identity.upsertLogin(env.db, env.workspaceId, 'https://id.example.test', { sub: 'new-sub-2', email: 'new@example.test', 'urn:zitadel:iam:org:project:roles': ['recruiter'] }, 'urn:zitadel:iam:org:project:roles');
    expect(again.user.id).not.toBe(res.user.id);
    await expect(identity.setRoleMapping(env.db, env.actors.recruiter, 'x', 'workspace_admin')).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('export, do-not-contact, purge and suppression', async () => {
    const admin = env.actors.workspace_admin;
    const ex = await privacy.exportCandidate(env.db, admin, candId);
    expect(ex.data.subarray(0, 2).toString()).toBe('PK');
    await candidates.setDoNotContact(env.db, admin, candId, true, 'Asked by email');
    await privacy.deleteCandidateNow(env.db, admin, candId, 'jordan example');
    const [c] = await env.db.select().from(schema.candidate).where(eq(schema.candidate.id, candId));
    expect(c!.fullName).toBe('Deleted person');
    const docs = await env.db.select().from(schema.candidateDocument).where(eq(schema.candidateDocument.candidateId, candId));
    expect(docs.every((d) => d.wrappedKey === null && d.retentionState === 'purged')).toBe(true);
    await expect(candidates.createCandidate(env.db, env.actors.recruiter, { fullName: 'Jordan Again', emails: [{ value: 'jordan.example@gmail.com', label: 'personal' }] })).rejects.toThrow(/asked not to be contacted/);
    // Aggregates survive.
    expect((await reports.outreachReport(env.db, admin, {})).linkedinSent).toBeGreaterThanOrEqual(0);
  });
});
