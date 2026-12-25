# Krisp setup

Krisp provides meetings, transcripts, notes and action items. Kestrel ingests them, matches them safely and runs its own
reviewed analysis.

## Option A: webhook (recommended)
1. In Kestrel as an administrator: Settings, Integrations, Krisp, **Generate webhook secret** (workspace) or a personal one.
   The secret is shown once. Copy it.
2. Webhook URL: `https://kestrel.peterjkelly.com/api/webhooks/krisp/default` (`default` is the workspace slug).
3. In Krisp's Meeting Assistant integration settings, add a webhook to that URL with a custom header, either
   `Authorization: Bearer <secret>` or `X-Api-Key: <secret>`. Never put the secret in the URL (requests with it in the query
   string are refused).
4. Subscribe to transcript, notes and action-item events.

Accepted event types (adapter v1): `transcript.created`, `transcript_created`, `note.generated`, `notes_generated`,
`action_items.generated`, `action_items_generated`, `meeting.ended`, `meeting.updated`. Others answer 422.

Responses: 202 accepted, 200 duplicate (same event id), 401 bad secret, 413 over 2 MB, 415 not JSON, 422 schema or event
type, 429 rate limited. Processing happens in the worker; no AI runs during the request.

### Test with a synthetic payload
```bash
curl -s -X POST https://kestrel.peterjkelly.com/api/webhooks/krisp/default \
  -H "Authorization: Bearer $SECRET" -H 'Content-Type: application/json' -d '{
  "event_id": "test-001", "event": "transcript.created",
  "data": { "meeting": {
    "id": "mtg-test-001", "title": "Recruiter screen: test", "start_time": "2026-12-20T10:00:00Z", "end_time": "2026-12-20T10:20:00Z",
    "owner": { "email": "recruiter@example.test" },
    "attendees": [ { "name": "Sam Synthetic", "email": "sam@example.test" } ],
    "transcript": [
      { "speaker": "Speaker 1", "start": 3, "end": 8, "text": "Tell me about your last role." },
      { "speaker": "Speaker 2", "start": 9, "end": 20, "text": "I led a platform team of six." }
    ],
    "action_items": [ { "text": "Send the job description" } ] } } }'
```
Send it twice: the second answers `duplicate`. The meeting appears under Calls, linked automatically only when exactly one
known candidate attended.

## Option B: per-user API key
Settings, Integrations, Krisp API key: paste a Meeting Assistant API key (read scope preferred), optional expiry. Kestrel
tests it, stores it encrypted, shows only the last four characters, and can **Sync recent meetings** (14 days). The worker
also polls every 30 minutes as a fallback.

## Team or per-user
A workspace webhook covers everyone whose meetings Krisp sends to it; the meeting owner is matched to a Kestrel user by email.
Personal webhooks and API keys attach meetings to that user.

## Rotation
Generate a new secret (the old one stops working immediately), update the header in Krisp. Remove API keys with Delete.

## Matching and review
Ambiguous meetings go to the Unmatched calls queue; a recruiter links them to a candidate and job, optionally remembering the
attendee email (explicit opt-in). Assign speaker roles before analysis; recruiter statements never count as candidate
evidence. Record consent status; by default AI analysis waits for it.

## Troubleshooting
- Settings shows the last webhook time; Reports, Integration health shows failures.
- 401: header missing or secret rotated. 422: payload shape differs. The adapter in
  `packages/core/src/services/krisp.ts` (`KrispMeetingPayload`, `normaliseMeeting`) maps Krisp's fields and may need
  adjusting if Krisp changes its payloads. The API client paths are in `packages/integrations/src/krisp.ts`.
- Raw payloads are kept encrypted for the troubleshooting window (default 7 days).
