// Kestrel data model. Every business record carries workspace_id. Timestamps are UTC (timestamptz).
import { sql } from 'drizzle-orm';
import {
  pgTable, uuid, text, timestamp, integer, boolean, jsonb, index, uniqueIndex, primaryKey, bigint, date, customType,
} from 'drizzle-orm/pg-core';

const bytea = customType<{ data: Buffer; driverData: Buffer | Uint8Array }>({
  dataType: () => 'bytea',
  fromDriver: (v) => (Buffer.isBuffer(v) ? v : Buffer.from(v)),
});

const id = () => uuid('id').primaryKey().default(sql`gen_random_uuid()`);
const ws = () => uuid('workspace_id').notNull().references(() => workspace.id, { onDelete: 'cascade' });
const created = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const updated = () => timestamp('updated_at', { withTimezone: true }).notNull().defaultNow();
const ts = (n: string) => timestamp(n, { withTimezone: true });

// ---------------------------------------------------------------- identity
export const workspace = pgTable('workspace', {
  id: id(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  timezone: text('timezone').notNull().default('Europe/London'),
  settings: jsonb('settings').$type<WorkspaceSettings>().notNull().default({}),
  createdAt: created(),
  updatedAt: updated(),
});

export type WorkspaceSettings = {
  stalledDays?: number;
  linkedinNoteLimit?: number;
  linkedinMessageLimit?: number;
  blockAiOnUnknownConsent?: boolean;
  rawPayloadRetentionDays?: number;
  retentionPolicyId?: string | null;
  retentionPolicyConfirmedAt?: string | null;
  retentionPolicyConfirmedBy?: string | null;
  aiEnabled?: boolean;
};

export const appUser = pgTable('app_user', {
  id: id(),
  issuer: text('issuer').notNull(),
  subject: text('subject').notNull(),
  email: text('email'),
  displayName: text('display_name').notNull().default(''),
  timezone: text('timezone').notNull().default('Europe/London'),
  theme: text('theme').notNull().default('fightmilk'),
  lastLoginAt: ts('last_login_at'),
  disabledAt: ts('disabled_at'),
  createdAt: created(),
  updatedAt: updated(),
}, (t) => [uniqueIndex('app_user_iss_sub').on(t.issuer, t.subject)]);

export const ROLES = ['workspace_admin', 'recruiter', 'hiring_manager', 'read_only'] as const;
export type Role = (typeof ROLES)[number];

export const workspaceMembership = pgTable('workspace_membership', {
  id: id(),
  workspaceId: ws(),
  userId: uuid('user_id').notNull().references(() => appUser.id, { onDelete: 'cascade' }),
  role: text('role').$type<Role>().notNull(),
  roleSource: text('role_source').notNull().default('idp'), // idp | manual
  createdAt: created(),
  updatedAt: updated(),
}, (t) => [uniqueIndex('membership_ws_user').on(t.workspaceId, t.userId)]);

// Maps an IdP role/group claim value to an application role.
export const roleMapping = pgTable('role_mapping', {
  id: id(),
  workspaceId: ws(),
  claimValue: text('claim_value').notNull(),
  role: text('role').$type<Role>().notNull(),
  createdAt: created(),
}, (t) => [uniqueIndex('role_mapping_ws_claim').on(t.workspaceId, t.claimValue)]);

export const session = pgTable('session', {
  id: text('id').primaryKey(), // sha256 of the cookie value
  userId: uuid('user_id').notNull().references(() => appUser.id, { onDelete: 'cascade' }),
  workspaceId: uuid('workspace_id').notNull().references(() => workspace.id, { onDelete: 'cascade' }),
  csrfToken: text('csrf_token').notNull(),
  idTokenEnc: text('id_token_enc'), // for RP-initiated logout (encrypted)
  createdAt: created(),
  lastSeenAt: ts('last_seen_at').notNull().defaultNow(),
  expiresAt: ts('expires_at').notNull(),
  userAgent: text('user_agent'),
}, (t) => [index('session_user').on(t.userId)]);

// Short-lived OAuth/OIDC flow state (login, Google connect).
export const oauthFlow = pgTable('oauth_flow', {
  state: text('state').primaryKey(),
  kind: text('kind').notNull(), // login | google
  codeVerifier: text('code_verifier').notNull(),
  nonce: text('nonce'),
  returnTo: text('return_to'),
  userId: uuid('user_id'),
  workspaceId: uuid('workspace_id'),
  createdAt: created(),
  expiresAt: ts('expires_at').notNull(),
});

// ---------------------------------------------------------------- jobs
export const company = pgTable('company', {
  id: id(),
  workspaceId: ws(),
  name: text('name').notNull(),
  website: text('website'),
  notes: text('notes'),
  createdAt: created(),
  updatedAt: updated(),
}, (t) => [uniqueIndex('company_ws_name').on(t.workspaceId, sql`lower(${t.name})`)]);

export const pipelineDefinition = pgTable('pipeline_definition', {
  id: id(),
  workspaceId: ws(),
  name: text('name').notNull(),
  isDefault: boolean('is_default').notNull().default(false),
  createdAt: created(),
  updatedAt: updated(),
});

export const STAGE_KINDS = ['open', 'hired', 'rejected', 'withdrawn', 'on_hold'] as const;
export type StageKind = (typeof STAGE_KINDS)[number];

export const pipelineStage = pgTable('pipeline_stage', {
  id: id(),
  workspaceId: ws(),
  pipelineId: uuid('pipeline_id').notNull().references(() => pipelineDefinition.id, { onDelete: 'cascade' }),
  key: text('key').notNull(),
  name: text('name').notNull(),
  position: integer('position').notNull(),
  kind: text('kind').$type<StageKind>().notNull().default('open'),
  // Reporting milestone this stage represents (identified, contacted, replied, screen, submitted, interview, offer, hired)
  milestone: text('milestone'),
  active: boolean('active').notNull().default(true),
  createdAt: created(),
}, (t) => [uniqueIndex('stage_pipeline_key').on(t.pipelineId, t.key), index('stage_ws').on(t.workspaceId)]);

export const JOB_STATES = ['open', 'paused', 'filled', 'cancelled', 'archived'] as const;
export type JobState = (typeof JOB_STATES)[number];

export const job = pgTable('job', {
  id: id(),
  workspaceId: ws(),
  reference: text('reference'),
  title: text('title').notNull(),
  companyId: uuid('company_id').references(() => company.id, { onDelete: 'set null' }),
  location: text('location'),
  workArrangement: text('work_arrangement'), // remote | hybrid | office
  employmentType: text('employment_type'), // permanent | contract | fixed_term | part_time
  compensationNotes: text('compensation_notes'),
  compensationRestricted: boolean('compensation_restricted').notNull().default(true),
  ownerId: uuid('owner_id').references(() => appUser.id, { onDelete: 'set null' }),
  hiringManagerId: uuid('hiring_manager_id').references(() => appUser.id, { onDelete: 'set null' }),
  hiringManagerName: text('hiring_manager_name'),
  state: text('state').$type<JobState>().notNull().default('open'),
  openedAt: ts('opened_at'),
  targetFillDate: date('target_fill_date'),
  closedAt: ts('closed_at'),
  description: text('description'),
  recruiterNotes: text('recruiter_notes'),
  hiringManagerNotes: text('hiring_manager_notes'),
  sellPoints: text('sell_points'),
  disqualifiers: text('disqualifiers'),
  tags: text('tags').array().notNull().default(sql`'{}'::text[]`),
  customFields: jsonb('custom_fields').$type<Record<string, string>>().notNull().default({}),
  pipelineId: uuid('pipeline_id').references(() => pipelineDefinition.id),
  retentionPolicyId: uuid('retention_policy_id'),
  version: integer('version').notNull().default(1),
  createdAt: created(),
  updatedAt: updated(),
}, (t) => [
  index('job_ws_state').on(t.workspaceId, t.state),
  index('job_owner').on(t.ownerId),
  index('job_hm').on(t.hiringManagerId),
]);

export const jobCriterion = pgTable('job_criterion', {
  id: id(),
  workspaceId: ws(),
  jobId: uuid('job_id').notNull().references(() => job.id, { onDelete: 'cascade' }),
  key: text('key').notNull(), // stable criterion id within the job, e.g. C1
  name: text('name').notNull(),
  description: text('description'),
  requirement: text('requirement').notNull().default('required'), // required | preferred
  weight: integer('weight').notNull().default(3), // 1..5 recruiter-authored
  evidenceGuidance: text('evidence_guidance'),
  active: boolean('active').notNull().default(true),
  status: text('status').notNull().default('confirmed'), // proposed | confirmed | rejected
  origin: text('origin').notNull().default('manual'), // manual | ai_proposal
  sourceAnalysisId: uuid('source_analysis_id'),
  createdBy: uuid('created_by').references(() => appUser.id, { onDelete: 'set null' }),
  updatedBy: uuid('updated_by').references(() => appUser.id, { onDelete: 'set null' }),
  confirmedBy: uuid('confirmed_by').references(() => appUser.id, { onDelete: 'set null' }),
  confirmedAt: ts('confirmed_at'),
  createdAt: created(),
  updatedAt: updated(),
}, (t) => [uniqueIndex('criterion_job_key').on(t.jobId, t.key), index('criterion_ws').on(t.workspaceId)]);

// ---------------------------------------------------------------- candidates
export const candidate = pgTable('candidate', {
  id: id(),
  workspaceId: ws(),
  fullName: text('full_name').notNull(),
  preferredName: text('preferred_name'),
  linkedinUrl: text('linkedin_url'),
  linkedinCanonical: text('linkedin_canonical'),
  currentEmployer: text('current_employer'),
  currentTitle: text('current_title'),
  location: text('location'),
  timezone: text('timezone'),
  noticePeriod: text('notice_period'),
  compensationExpectation: text('compensation_expectation'),
  source: text('source'),
  ownerId: uuid('owner_id').references(() => appUser.id, { onDelete: 'set null' }),
  tags: text('tags').array().notNull().default(sql`'{}'::text[]`),
  generalNotes: text('general_notes'),
  doNotContact: boolean('do_not_contact').notNull().default(false),
  doNotContactReason: text('do_not_contact_reason'),
  dataSource: text('data_source'),
  lawfulBasis: text('lawful_basis'), // legitimate_interests | consent | contract | other
  noticeStatus: text('notice_status').notNull().default('not_sent'), // not_sent | sent | acknowledged | not_required
  noticeSentAt: ts('notice_sent_at'),
  lastContactedAt: ts('last_contacted_at'),
  retentionReviewDate: date('retention_review_date'),
  purgeScheduledAt: ts('purge_scheduled_at'),
  anonymisedAt: ts('anonymised_at'),
  mergedIntoId: uuid('merged_into_id'),
  version: integer('version').notNull().default(1),
  createdBy: uuid('created_by').references(() => appUser.id, { onDelete: 'set null' }),
  createdAt: created(),
  updatedAt: updated(),
}, (t) => [
  index('candidate_ws').on(t.workspaceId, t.updatedAt),
  index('candidate_owner').on(t.ownerId),
  index('candidate_linkedin').on(t.workspaceId, t.linkedinCanonical),
  index('candidate_retention').on(t.workspaceId, t.retentionReviewDate),
]);

export const candidateContactPoint = pgTable('candidate_contact_point', {
  id: id(),
  workspaceId: ws(),
  candidateId: uuid('candidate_id').notNull().references(() => candidate.id, { onDelete: 'cascade' }),
  kind: text('kind').notNull(), // email | phone
  label: text('label').notNull().default('personal'), // personal | work | mobile | other
  value: text('value').notNull(),
  normalised: text('normalised').notNull(),
  isPrimary: boolean('is_primary').notNull().default(false),
  invalid: boolean('invalid').notNull().default(false),
  createdAt: created(),
}, (t) => [index('ccp_norm').on(t.workspaceId, t.kind, t.normalised), index('ccp_candidate').on(t.candidateId)]);

export const CONTACT_STATUSES = [
  'not_contacted', 'draft_ready', 'contacted', 'follow_up_due', 'replied_positive', 'replied_neutral',
  'replied_negative', 'no_response', 'do_not_contact', 'invalid_contact',
] as const;
export type ContactStatus = (typeof CONTACT_STATUSES)[number];

export const candidateJob = pgTable('candidate_job', {
  id: id(),
  workspaceId: ws(),
  candidateId: uuid('candidate_id').notNull().references(() => candidate.id, { onDelete: 'cascade' }),
  jobId: uuid('job_id').notNull().references(() => job.id, { onDelete: 'cascade' }),
  stageId: uuid('stage_id').notNull().references(() => pipelineStage.id),
  stageEnteredAt: ts('stage_entered_at').notNull().defaultNow(),
  contactStatus: text('contact_status').$type<ContactStatus>().notNull().default('not_contacted'),
  ownerId: uuid('owner_id').references(() => appUser.id, { onDelete: 'set null' }),
  source: text('source'),
  priority: text('priority').notNull().default('normal'), // low | normal | high
  lastActivityAt: ts('last_activity_at').notNull().defaultNow(),
  nextAction: text('next_action'),
  nextActionDue: ts('next_action_due'),
  outcome: text('outcome'), // hired | rejected | withdrawn | null
  outcomeReason: text('outcome_reason'),
  aiAssessmentStatus: text('ai_assessment_status').notNull().default('none'), // none | queued | complete | failed
  humanReviewStatus: text('human_review_status').notNull().default('not_started'), // not_started | in_progress | complete
  firstContactedAt: ts('first_contacted_at'),
  firstRepliedAt: ts('first_replied_at'),
  version: integer('version').notNull().default(1),
  createdBy: uuid('created_by').references(() => appUser.id, { onDelete: 'set null' }),
  createdAt: created(),
  updatedAt: updated(),
}, (t) => [
  uniqueIndex('cj_candidate_job').on(t.candidateId, t.jobId),
  index('cj_job_stage').on(t.jobId, t.stageId),
  index('cj_ws_status').on(t.workspaceId, t.contactStatus),
  index('cj_owner').on(t.ownerId),
]);

export const candidateJobStageHistory = pgTable('candidate_job_stage_history', {
  id: id(),
  workspaceId: ws(),
  candidateJobId: uuid('candidate_job_id').notNull().references(() => candidateJob.id, { onDelete: 'cascade' }),
  jobId: uuid('job_id').notNull(),
  fromStageId: uuid('from_stage_id'),
  toStageId: uuid('to_stage_id').notNull(),
  changedBy: uuid('changed_by').references(() => appUser.id, { onDelete: 'set null' }),
  reason: text('reason'),
  changedAt: ts('changed_at').notNull().defaultNow(),
}, (t) => [index('cjsh_cj').on(t.candidateJobId, t.changedAt), index('cjsh_ws_time').on(t.workspaceId, t.changedAt)]);

export const candidateDocument = pgTable('candidate_document', {
  id: id(),
  workspaceId: ws(),
  candidateId: uuid('candidate_id').notNull().references(() => candidate.id, { onDelete: 'cascade' }),
  docType: text('doc_type').notNull().default('cv'),
  version: integer('version').notNull().default(1),
  originalFilename: text('original_filename').notNull(),
  storageName: text('storage_name').notNull(),
  mimeType: text('mime_type').notNull(),
  sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull(),
  sha256: text('sha256').notNull(),
  wrappedKey: text('wrapped_key'), // envelope-encrypted data key; null after crypto-shredding
  uploadedBy: uuid('uploaded_by').references(() => appUser.id, { onDelete: 'set null' }),
  uploadedAt: ts('uploaded_at').notNull().defaultNow(),
  scanResult: text('scan_result').notNull().default('pending'), // pending | clean | infected | error | skipped
  scanDetail: text('scan_detail'),
  extractionStatus: text('extraction_status').notNull().default('pending'), // pending | complete | needs_review | failed
  extractionError: text('extraction_error'),
  extractedText: text('extracted_text'),
  pageMap: jsonb('page_map').$type<DocBlock[]>(),
  supersededById: uuid('superseded_by_id'),
  retentionState: text('retention_state').notNull().default('active'), // active | purged
  createdAt: created(),
}, (t) => [index('doc_candidate').on(t.candidateId, t.version), index('doc_ws_sha').on(t.workspaceId, t.sha256)]);

export type DocBlock = { page: number; paragraph: number; text: string };

export const candidateNote = pgTable('candidate_note', {
  id: id(),
  workspaceId: ws(),
  candidateId: uuid('candidate_id').references(() => candidate.id, { onDelete: 'cascade' }),
  jobId: uuid('job_id').references(() => job.id, { onDelete: 'cascade' }),
  authorId: uuid('author_id').references(() => appUser.id, { onDelete: 'set null' }),
  body: text('body').notNull(),
  confidentiality: text('confidentiality').notNull().default('internal'), // standard | internal | confidential
  relatedType: text('related_type'), // call | document | message | criterion
  relatedId: uuid('related_id'),
  version: integer('version').notNull().default(1),
  createdAt: created(),
  updatedAt: updated(),
}, (t) => [index('note_candidate').on(t.candidateId, t.createdAt), index('note_job').on(t.jobId, t.createdAt)]);

export const noteRevision = pgTable('note_revision', {
  id: id(),
  workspaceId: ws(),
  noteId: uuid('note_id').notNull().references(() => candidateNote.id, { onDelete: 'cascade' }),
  body: text('body').notNull(),
  editedBy: uuid('edited_by').references(() => appUser.id, { onDelete: 'set null' }),
  editedAt: ts('edited_at').notNull().defaultNow(),
});

export const task = pgTable('task', {
  id: id(),
  workspaceId: ws(),
  ownerId: uuid('owner_id').references(() => appUser.id, { onDelete: 'set null' }),
  candidateId: uuid('candidate_id').references(() => candidate.id, { onDelete: 'cascade' }),
  jobId: uuid('job_id').references(() => job.id, { onDelete: 'cascade' }),
  candidateJobId: uuid('candidate_job_id').references(() => candidateJob.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  taskType: text('task_type').notNull().default('general'), // general | follow_up | linkedin | email | call | review
  dueAt: ts('due_at'),
  priority: text('priority').notNull().default('normal'),
  status: text('status').notNull().default('open'), // open | done | cancelled
  source: text('source').notNull().default('manual'), // manual | outreach_plan | krisp_action_item | ai_suggestion
  sourceRef: text('source_ref'),
  completedAt: ts('completed_at'),
  completedBy: uuid('completed_by').references(() => appUser.id, { onDelete: 'set null' }),
  createdBy: uuid('created_by').references(() => appUser.id, { onDelete: 'set null' }),
  createdAt: created(),
  updatedAt: updated(),
}, (t) => [index('task_owner_due').on(t.workspaceId, t.ownerId, t.status, t.dueAt), index('task_candidate').on(t.candidateId)]);

// Append-only business activity (user visible). No updates or deletes except anonymisation on purge.
export const activity = pgTable('activity', {
  id: id(),
  workspaceId: ws(),
  occurredAt: ts('occurred_at').notNull().defaultNow(),
  actorId: uuid('actor_id').references(() => appUser.id, { onDelete: 'set null' }),
  actorKind: text('actor_kind').notNull().default('user'), // user | system | mcp | webhook
  type: text('type').notNull(),
  candidateId: uuid('candidate_id').references(() => candidate.id, { onDelete: 'set null' }),
  jobId: uuid('job_id').references(() => job.id, { onDelete: 'set null' }),
  candidateJobId: uuid('candidate_job_id').references(() => candidateJob.id, { onDelete: 'set null' }),
  channel: text('channel'),
  summary: text('summary').notNull(),
  data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
}, (t) => [
  index('activity_ws_time').on(t.workspaceId, t.occurredAt),
  index('activity_candidate').on(t.candidateId, t.occurredAt),
  index('activity_job').on(t.jobId, t.occurredAt),
  index('activity_type').on(t.workspaceId, t.type, t.occurredAt),
]);

// ---------------------------------------------------------------- outreach
export const outreachTemplate = pgTable('outreach_template', {
  id: id(),
  workspaceId: ws(),
  name: text('name').notNull(),
  channel: text('channel').notNull(), // linkedin_connection | linkedin_message | linkedin_followup | email | email_followup
  purpose: text('purpose'),
  ownerId: uuid('owner_id').references(() => appUser.id, { onDelete: 'set null' }),
  scope: text('scope').notNull().default('shared'), // personal | shared
  active: boolean('active').notNull().default(true),
  currentVersion: integer('current_version').notNull().default(1),
  createdAt: created(),
  updatedAt: updated(),
});

export const outreachTemplateVersion = pgTable('outreach_template_version', {
  id: id(),
  workspaceId: ws(),
  templateId: uuid('template_id').notNull().references(() => outreachTemplate.id, { onDelete: 'cascade' }),
  version: integer('version').notNull(),
  subject: text('subject'),
  body: text('body').notNull(),
  variables: text('variables').array().notNull().default(sql`'{}'::text[]`),
  createdBy: uuid('created_by').references(() => appUser.id, { onDelete: 'set null' }),
  createdAt: created(),
}, (t) => [uniqueIndex('tplv_tpl_ver').on(t.templateId, t.version)]);

export const CHANNELS = ['linkedin_connection', 'linkedin_message', 'linkedin_followup', 'email', 'email_followup', 'reply'] as const;
export type Channel = (typeof CHANNELS)[number];

export const outreachDraft = pgTable('outreach_draft', {
  id: id(),
  workspaceId: ws(),
  candidateId: uuid('candidate_id').notNull().references(() => candidate.id, { onDelete: 'cascade' }),
  jobId: uuid('job_id').references(() => job.id, { onDelete: 'set null' }),
  candidateJobId: uuid('candidate_job_id').references(() => candidateJob.id, { onDelete: 'set null' }),
  channel: text('channel').$type<Channel>().notNull(),
  subject: text('subject'),
  body: text('body').notNull(),
  tone: text('tone'),
  templateId: uuid('template_id').references(() => outreachTemplate.id, { onDelete: 'set null' }),
  templateVersion: integer('template_version'),
  generatedBy: text('generated_by').notNull().default('human'), // human | template | ai
  aiAnalysisId: uuid('ai_analysis_id'),
  status: text('status').notNull().default('draft'), // draft | approved | copied | sent | discarded
  copiedAt: ts('copied_at'),
  authorId: uuid('author_id').references(() => appUser.id, { onDelete: 'set null' }),
  version: integer('version').notNull().default(1),
  createdAt: created(),
  updatedAt: updated(),
}, (t) => [index('draft_candidate').on(t.candidateId, t.createdAt), index('draft_ws_status').on(t.workspaceId, t.status)]);

export const outboundMessage = pgTable('outbound_message', {
  id: id(),
  workspaceId: ws(),
  candidateId: uuid('candidate_id').notNull().references(() => candidate.id, { onDelete: 'cascade' }),
  jobId: uuid('job_id').references(() => job.id, { onDelete: 'set null' }),
  candidateJobId: uuid('candidate_job_id').references(() => candidateJob.id, { onDelete: 'set null' }),
  draftId: uuid('draft_id').references(() => outreachDraft.id, { onDelete: 'set null' }),
  templateId: uuid('template_id').references(() => outreachTemplate.id, { onDelete: 'set null' }),
  channel: text('channel').$type<Channel>().notNull(),
  transport: text('transport').notNull(), // linkedin_manual | gmail
  sendAttemptId: uuid('send_attempt_id').notNull().unique(),
  status: text('status').notNull(), // sending | sent | failed | uncertain | marked_sent
  fromAddress: text('from_address'),
  toAddress: text('to_address'),
  subject: text('subject'),
  body: text('body').notNull(),
  gmailMessageId: text('gmail_message_id'),
  gmailThreadId: text('gmail_thread_id'),
  rfcMessageId: text('rfc_message_id'),
  errorCode: text('error_code'),
  sentAt: ts('sent_at'),
  sentBy: uuid('sent_by').references(() => appUser.id, { onDelete: 'set null' }),
  resolvedBy: uuid('resolved_by').references(() => appUser.id, { onDelete: 'set null' }),
  createdAt: created(),
  updatedAt: updated(),
}, (t) => [index('om_candidate').on(t.candidateId, t.createdAt), index('om_ws_sent').on(t.workspaceId, t.sentAt)]);

export const RESPONSE_OUTCOMES = ['positive', 'neutral', 'negative', 'later', 'no_response', 'do_not_contact'] as const;
export type ResponseOutcome = (typeof RESPONSE_OUTCOMES)[number];

export const recordedResponse = pgTable('recorded_response', {
  id: id(),
  workspaceId: ws(),
  candidateId: uuid('candidate_id').notNull().references(() => candidate.id, { onDelete: 'cascade' }),
  jobId: uuid('job_id').references(() => job.id, { onDelete: 'set null' }),
  candidateJobId: uuid('candidate_job_id').references(() => candidateJob.id, { onDelete: 'set null' }),
  outboundMessageId: uuid('outbound_message_id').references(() => outboundMessage.id, { onDelete: 'set null' }),
  channel: text('channel'),
  outcome: text('outcome').$type<ResponseOutcome>().notNull(),
  responseText: text('response_text'),
  respondedAt: ts('responded_at').notNull(),
  aiSuggestedOutcome: text('ai_suggested_outcome'),
  aiAnalysisId: uuid('ai_analysis_id'),
  recordedBy: uuid('recorded_by').references(() => appUser.id, { onDelete: 'set null' }),
  createdAt: created(),
}, (t) => [index('rr_candidate').on(t.candidateId), index('rr_ws_time').on(t.workspaceId, t.respondedAt)]);

// ---------------------------------------------------------------- integrations
export const integrationConnection = pgTable('integration_connection', {
  id: id(),
  workspaceId: ws(),
  userId: uuid('user_id').references(() => appUser.id, { onDelete: 'cascade' }),
  provider: text('provider').notNull(), // google | krisp_api | krisp_webhook
  status: text('status').notNull().default('connected'), // connected | revoked | error | disconnected
  accountEmail: text('account_email'),
  scopes: text('scopes').array().notNull().default(sql`'{}'::text[]`),
  secretEnc: text('secret_enc'), // encrypted refresh token / API key / webhook secret
  secretHint: text('secret_hint'), // last 4 chars only, for display
  expiresAt: ts('expires_at'),
  connectedAt: ts('connected_at').notNull().defaultNow(),
  lastSuccessAt: ts('last_success_at'),
  lastErrorAt: ts('last_error_at'),
  lastError: text('last_error'),
  meta: jsonb('meta').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: created(),
  updatedAt: updated(),
}, (t) => [
  uniqueIndex('ic_active_user_provider').on(t.workspaceId, t.userId, t.provider).where(sql`status <> 'disconnected'`),
  index('ic_provider').on(t.provider, t.status),
]);

export const integrationHealthEvent = pgTable('integration_health_event', {
  id: id(),
  workspaceId: ws(),
  provider: text('provider').notNull(), // google | krisp | openai | zitadel | worker | backup
  userId: uuid('user_id'),
  ok: boolean('ok').notNull(),
  code: text('code'),
  detail: text('detail'),
  occurredAt: ts('occurred_at').notNull().defaultNow(),
}, (t) => [index('ihe_provider_time').on(t.workspaceId, t.provider, t.occurredAt)]);

export const krispMeeting = pgTable('krisp_meeting', {
  id: id(),
  workspaceId: ws(),
  krispMeetingId: text('krisp_meeting_id').notNull(),
  title: text('title'),
  ownerEmail: text('owner_email'),
  ownerUserId: uuid('owner_user_id').references(() => appUser.id, { onDelete: 'set null' }),
  attendees: jsonb('attendees').$type<{ name?: string; email?: string }[]>().notNull().default([]),
  startedAt: ts('started_at'),
  endedAt: ts('ended_at'),
  durationSeconds: integer('duration_seconds'),
  krispUrl: text('krisp_url'),
  notes: text('notes'),
  actionItems: jsonb('action_items').$type<{ text: string; assignee?: string }[]>().notNull().default([]),
  hasTranscript: boolean('has_transcript').notNull().default(false),
  candidateId: uuid('candidate_id').references(() => candidate.id, { onDelete: 'set null' }),
  jobId: uuid('job_id').references(() => job.id, { onDelete: 'set null' }),
  matchStatus: text('match_status').notNull().default('unmatched'), // unmatched | suggested | linked | ignored
  matchReason: text('match_reason'),
  linkedBy: uuid('linked_by').references(() => appUser.id, { onDelete: 'set null' }),
  linkedAt: ts('linked_at'),
  consentStatus: text('consent_status').notNull().default('unknown'), // unknown | obtained | declined | not_required
  consentSource: text('consent_source'),
  speakersAssigned: boolean('speakers_assigned').notNull().default(false),
  rawPayloadEnc: text('raw_payload_enc'),
  rawPayloadExpiresAt: ts('raw_payload_expires_at'),
  analysisStatus: text('analysis_status').notNull().default('none'), // none | queued | complete | failed
  reviewStatus: text('review_status').notNull().default('not_started'),
  createdAt: created(),
  updatedAt: updated(),
}, (t) => [
  uniqueIndex('km_ws_meeting').on(t.workspaceId, t.krispMeetingId),
  index('km_match').on(t.workspaceId, t.matchStatus),
  index('km_candidate').on(t.candidateId),
]);

export const krispWebhookEvent = pgTable('krisp_webhook_event', {
  id: id(),
  workspaceId: ws(),
  eventId: text('event_id').notNull(),
  eventType: text('event_type').notNull(),
  meetingId: text('meeting_id'),
  connectionId: uuid('connection_id'),
  receivedAt: ts('received_at').notNull().defaultNow(),
  processedAt: ts('processed_at'),
  status: text('status').notNull().default('received'), // received | processed | failed | ignored
  error: text('error'),
  payloadEnc: text('payload_enc'), // encrypted raw payload, cleared after processing + the troubleshooting window
  payloadExpiresAt: ts('payload_expires_at'),
}, (t) => [uniqueIndex('kwe_ws_event').on(t.workspaceId, t.eventId)]);

export const transcriptSegment = pgTable('transcript_segment', {
  id: id(),
  workspaceId: ws(),
  meetingId: uuid('meeting_id').notNull().references(() => krispMeeting.id, { onDelete: 'cascade' }),
  seq: integer('seq').notNull(),
  speakerLabel: text('speaker_label').notNull(),
  speakerRole: text('speaker_role').notNull().default('unassigned'), // candidate | recruiter | hiring_manager | other | unassigned
  startMs: integer('start_ms'),
  endMs: integer('end_ms'),
  text: text('text').notNull(),
}, (t) => [uniqueIndex('ts_meeting_seq').on(t.meetingId, t.seq)]);

// Remembered meeting-to-candidate mappings, only when the recruiter explicitly asks.
export const meetingMappingRule = pgTable('meeting_mapping_rule', {
  id: id(),
  workspaceId: ws(),
  attendeeEmail: text('attendee_email').notNull(),
  candidateId: uuid('candidate_id').notNull().references(() => candidate.id, { onDelete: 'cascade' }),
  createdBy: uuid('created_by').references(() => appUser.id, { onDelete: 'set null' }),
  createdAt: created(),
}, (t) => [uniqueIndex('mmr_ws_email').on(t.workspaceId, t.attendeeEmail)]);

// ---------------------------------------------------------------- AI
export const aiAnalysis = pgTable('ai_analysis', {
  id: id(),
  workspaceId: ws(),
  kind: text('kind').notNull(), // criteria_extraction | cv_assessment | call_assessment | draft | reply_classification
  candidateId: uuid('candidate_id').references(() => candidate.id, { onDelete: 'cascade' }),
  jobId: uuid('job_id').references(() => job.id, { onDelete: 'cascade' }),
  candidateJobId: uuid('candidate_job_id').references(() => candidateJob.id, { onDelete: 'cascade' }),
  meetingId: uuid('meeting_id').references(() => krispMeeting.id, { onDelete: 'cascade' }),
  documentId: uuid('document_id').references(() => candidateDocument.id, { onDelete: 'set null' }),
  version: integer('version').notNull().default(1),
  status: text('status').notNull().default('queued'), // queued | running | succeeded | failed
  provider: text('provider').notNull().default('openai'),
  model: text('model'),
  requestId: text('request_id'),
  promptVersion: text('prompt_version').notNull(),
  schemaVersion: text('schema_version').notNull(),
  inputHash: text('input_hash'),
  inputCategories: text('input_categories').array().notNull().default(sql`'{}'::text[]`),
  criteriaSnapshot: jsonb('criteria_snapshot').$type<unknown>(),
  output: jsonb('output').$type<unknown>(),
  coverage: integer('coverage'), // deterministic evidence coverage 0..100
  errorCode: text('error_code'),
  errorDetail: text('error_detail'),
  inputTokens: integer('input_tokens'),
  outputTokens: integer('output_tokens'),
  requestedBy: uuid('requested_by').references(() => appUser.id, { onDelete: 'set null' }),
  startedAt: ts('started_at'),
  finishedAt: ts('finished_at'),
  humanReviewStatus: text('human_review_status').notNull().default('pending'), // pending | in_progress | complete
  humanConclusion: text('human_conclusion'),
  humanConclusionBy: uuid('human_conclusion_by').references(() => appUser.id, { onDelete: 'set null' }),
  humanConclusionAt: ts('human_conclusion_at'),
  createdAt: created(),
}, (t) => [
  index('ai_cj').on(t.candidateJobId, t.createdAt),
  index('ai_meeting').on(t.meetingId, t.createdAt),
  index('ai_ws_time').on(t.workspaceId, t.createdAt),
]);

export const aiAnalysisReview = pgTable('ai_analysis_review', {
  id: id(),
  workspaceId: ws(),
  analysisId: uuid('analysis_id').notNull().references(() => aiAnalysis.id, { onDelete: 'cascade' }),
  itemPath: text('item_path').notNull(), // e.g. criteria[C2] or concerns[0]
  verdict: text('verdict').notNull(), // confirmed | challenged | incorrect | evidence_added
  comment: text('comment'),
  addedEvidence: text('added_evidence'),
  reviewerId: uuid('reviewer_id').references(() => appUser.id, { onDelete: 'set null' }),
  createdAt: created(),
}, (t) => [index('air_analysis').on(t.analysisId)]);

// ---------------------------------------------------------------- saved views, privacy, audit
export const savedFilter = pgTable('saved_filter', {
  id: id(),
  workspaceId: ws(),
  userId: uuid('user_id').references(() => appUser.id, { onDelete: 'cascade' }),
  scope: text('scope').notNull(), // people | jobs | tasks
  name: text('name').notNull(),
  query: jsonb('query').$type<Record<string, unknown>>().notNull(),
  shared: boolean('shared').notNull().default(false),
  createdAt: created(),
});

export const savedReport = pgTable('saved_report', {
  id: id(),
  workspaceId: ws(),
  userId: uuid('user_id').references(() => appUser.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  report: text('report').notNull(),
  filters: jsonb('filters').$type<Record<string, unknown>>().notNull(),
  createdAt: created(),
});

export const recentRecord = pgTable('recent_record', {
  workspaceId: ws(),
  userId: uuid('user_id').notNull().references(() => appUser.id, { onDelete: 'cascade' }),
  recordType: text('record_type').notNull(),
  recordId: uuid('record_id').notNull(),
  label: text('label').notNull(),
  viewedAt: ts('viewed_at').notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.userId, t.recordType, t.recordId] })]);

export const suppressionEntry = pgTable('suppression_entry', {
  id: id(),
  workspaceId: ws(),
  identifierHash: text('identifier_hash').notNull(), // HMAC of normalised email/phone/linkedin
  kind: text('kind').notNull(),
  reason: text('reason').notNull().default('do_not_contact'),
  createdAt: created(),
}, (t) => [uniqueIndex('supp_ws_hash').on(t.workspaceId, t.identifierHash)]);

export const retentionPolicy = pgTable('retention_policy', {
  id: id(),
  workspaceId: ws(),
  name: text('name').notNull(),
  description: text('description'),
  reviewAfterDays: integer('review_after_days').notNull(),
  reminderDaysBefore: integer('reminder_days_before').notNull().default(14),
  action: text('action').notNull().default('review'), // review | anonymise | delete
  isExample: boolean('is_example').notNull().default(true),
  createdAt: created(),
});

export const mergeRecord = pgTable('merge_record', {
  id: id(),
  workspaceId: ws(),
  survivorId: uuid('survivor_id').notNull(),
  mergedId: uuid('merged_id').notNull(),
  fieldChoices: jsonb('field_choices').$type<Record<string, 'survivor' | 'merged'>>().notNull(),
  mergedSnapshot: jsonb('merged_snapshot').$type<Record<string, unknown>>().notNull(),
  movedRefs: jsonb('moved_refs').$type<Record<string, string[]>>().notNull(),
  mergedBy: uuid('merged_by').references(() => appUser.id, { onDelete: 'set null' }),
  createdAt: created(),
});

// Lower-level security audit log, separate from business activity.
export const auditEvent = pgTable('audit_event', {
  id: id(),
  workspaceId: uuid('workspace_id'),
  occurredAt: ts('occurred_at').notNull().defaultNow(),
  actorId: uuid('actor_id'),
  actorKind: text('actor_kind').notNull().default('user'),
  action: text('action').notNull(),
  targetType: text('target_type'),
  targetId: text('target_id'),
  outcome: text('outcome').notNull().default('success'), // success | denied | failure
  ip: text('ip'),
  detail: jsonb('detail').$type<Record<string, unknown>>().notNull().default({}),
}, (t) => [index('audit_ws_time').on(t.workspaceId, t.occurredAt), index('audit_action').on(t.action, t.occurredAt)]);

// ---------------------------------------------------------------- durable job queue and worker heartbeat
export const jobQueue = pgTable('job_queue', {
  id: id(),
  queue: text('queue').notNull(),
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
  status: text('status').notNull().default('pending'), // pending | running | done | failed | dead
  attempts: integer('attempts').notNull().default(0),
  maxAttempts: integer('max_attempts').notNull().default(3),
  runAfter: ts('run_after').notNull().defaultNow(),
  lockedAt: ts('locked_at'),
  lockedBy: text('locked_by'),
  lastError: text('last_error'),
  singletonKey: text('singleton_key'),
  createdAt: created(),
  finishedAt: ts('finished_at'),
}, (t) => [
  index('jq_pending').on(t.status, t.runAfter),
  uniqueIndex('jq_singleton').on(t.queue, t.singletonKey).where(sql`singleton_key is not null and status in ('pending','running')`),
]);

export const workerHeartbeat = pgTable('worker_heartbeat', {
  workerId: text('worker_id').primaryKey(),
  beatAt: ts('beat_at').notNull().defaultNow(),
  startedAt: ts('started_at').notNull().defaultNow(),
  version: text('version'),
});

export const rateLimitBucket = pgTable('rate_limit_bucket', {
  key: text('key').primaryKey(),
  windowStart: ts('window_start').notNull(),
  count: integer('count').notNull(),
});

export const encryptedBlob = { bytea }; // reserved for future binary columns

// ---------------------------------------------------------------- row types
export type InferWorkspace = typeof workspace.$inferSelect;
export type AppUserRow = typeof appUser.$inferSelect;
export type JobRow = typeof job.$inferSelect;
export type CriterionRow = typeof jobCriterion.$inferSelect;
export type StageRow = typeof pipelineStage.$inferSelect;
export type CandidateRow = typeof candidate.$inferSelect;
export type CandidateJobRow = typeof candidateJob.$inferSelect;
export type DocumentRow = typeof candidateDocument.$inferSelect;
export type NoteRow = typeof candidateNote.$inferSelect;
export type TaskRow = typeof task.$inferSelect;
export type ActivityRow = typeof activity.$inferSelect;
export type DraftRow = typeof outreachDraft.$inferSelect;
export type OutboundRow = typeof outboundMessage.$inferSelect;
export type MeetingRow = typeof krispMeeting.$inferSelect;
export type SegmentRow = typeof transcriptSegment.$inferSelect;
export type AnalysisRow = typeof aiAnalysis.$inferSelect;
export type ConnectionRow = typeof integrationConnection.$inferSelect;
