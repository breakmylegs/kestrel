# Data protection

Kestrel supports, but does not replace, the organisation's own data protection decisions. Nothing here is legal advice.

## Records kept per person
Profile and contact points, data source, lawful basis (`legitimate_interests`, `consent`, `contract`, `other`), notice
status (not sent, sent, acknowledged, not required) with the date sent, do-not-contact state and reason, owner, retention
review date. Notice period and compensation only when explicitly supplied. LinkedIn is a manually entered link, never fetched.

## Retention
- Example policies (6, 12 and 24 months after last activity) are seeded and labelled "Example, not legal advice".
- Nothing is reviewed or deleted until an administrator adopts a policy and records its basis (Settings, Privacy).
- The worker recomputes review dates daily. People due for review appear in the retention queue ahead of the reminder
  window. An administrator keeps (with a reason) or schedules deletion. Scheduled deletions run in the daily sweep.
- Raw Krisp payloads are kept encrypted for a short troubleshooting window (default 7 days, configurable) and then cleared.

## Deletion
Deleting a person (immediately by an administrator typing the full name, or by schedule):
- CV files: the wrapped data key and the encrypted file are destroyed (crypto-shredding). Extracted text is removed.
- Transcripts, meeting notes and attendees for their calls, AI analyses, messages, drafts, responses, notes, tasks and
  contact points are deleted.
- The profile is replaced with "Deleted person"; pipeline rows remain anonymous so aggregate reports stay correct;
  activity text for the person is replaced with "[removed]".
- Security audit entries remain (they hold identifiers such as record ids, not CV or message content).
- If the person asked not to be contacted, keyed hashes (HMAC) of their email, phone and LinkedIn identifiers are kept in
  `suppression_entry` so they are not imported or re-added.
- **Backups**: older nightly backups still contain the data (including wrapped document keys) until they age out under the
  backup retention (14 days of changes on the backup share). Restoring a backup can bring back deleted people; re-run
  deletions after any restore.

## DSAR-style export
An administrator downloads a ZIP: `candidate.json` (profile, contacts, job associations, notes with a
`review_before_disclosure` flag for internal and confidential notes, drafts, messages, responses, calls with transcripts,
AI assessments, tasks, activity history, document metadata) plus the original CV files. Review flagged notes before sharing.

## AI processing and minimisation
AI is optional and advisory. Before any text leaves, deterministic redaction removes email addresses, phone numbers, links,
street addresses, postcodes, dates of birth, numeric dates, national insurance numbers and whole lines labelled with
protected or sensitive attributes; the candidate's name becomes CANDIDATE. Every analysis records provider, model, prompt
and schema versions, input hash, tokens, timings and the categories sent, and is versioned rather than overwritten. A human
conclusion is stored separately and AI never changes stage or contact status.

## What each external provider receives
| Provider | Data sent | Why |
|---|---|---|
| ZITADEL (self-hosted, same VM) | Sign-in flow; returns the user's subject, name, email, roles | Authentication |
| Google (Gmail API) | The message you confirm: sender, recipient, subject, body; OAuth tokens | Sending email you approved |
| Krisp | Your API key when polling; Krisp sends meeting data to Kestrel | Meeting and transcript ingestion |
| AI gateway (home LiteLLM) and its upstream model provider | Criteria extraction: job description and notes. CV assessment: confirmed criteria, job notes, redacted CV text. Call assessment: criteria, redacted transcript with speaker roles, redacted CV. Drafts: first name, current title and employer, job title, company, location, sell points, criteria, selected redacted CV paragraphs, previous outreach on that opportunity. Reply classification: the redacted pasted reply | Decision support and drafting |
| ClamAV signature mirrors | Nothing about candidates (signature downloads only) | Malware definitions |

The gateway forwards requests to the model provider configured in the lab (outside this repository). If that provider
retains data under its own terms, those terms apply. Direct OpenAI requests (if switched on) use `store=false`.

## Consent for recordings
Each call records consent status and source. By default AI analysis is blocked unless consent is recorded as obtained or not
required (configurable). Kestrel does not obtain consent itself.
