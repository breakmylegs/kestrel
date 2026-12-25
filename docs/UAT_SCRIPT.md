# User acceptance test script

Use synthetic people only (example.test addresses). Tick each step. Roles: A = workspace admin, R = recruiter,
H = hiring manager, V = read only.

| # | As | Step | Expected |
|---|---|---|---|
| 1 | A | Open https://kestrel.peterjkelly.com, Continue with single sign-on | ZITADEL login, MFA if enabled, back on Today |
| 2 | A | Settings, Members | You are listed as Workspace admin; role mappings show the four ZITADEL roles |
| 3 | R | Jobs, Create job with description, recruiter and hiring-manager notes | Job opens; sources shown separately with provenance |
| 4 | R | Overview, add two criteria with weights; try "Structure criteria with AI" | Criteria listed; AI suggestions appear as proposed and need Confirm or Reject |
| 5 | R | People, Add person with a synthetic CV (PDF or DOCX) and link to the job | Upload scanned and stored; CVs tab shows version 1, extracted text with paragraph anchors |
| 6 | R | Add the same email again | Blocked as an exact duplicate with a link to the existing record |
| 7 | R | Link the person to a second job | One identity, two opportunities |
| 8 | R | Outreach, LinkedIn connection note, write or AI draft, Copy | Toast says copying is not sending; status Draft ready |
| 9 | R | Mark sent with a time a few minutes ago | Contact status Contacted; activity shows the sent time |
| 10 | R | Record response, positive, paste reply text | Contact status Replied positive; appears in Today's positive replies |
| 11 | R | Settings, Integrations, Connect Gmail (after Google setup) | Account, date and scopes shown; no token visible |
| 12 | R | Outreach, Email, Send via Gmail, confirm in the preview | Sent; message id recorded; contact status unchanged before confirmation |
| 13 | R | Send a synthetic Krisp webhook (`docs/KRISP_SETUP.md`) twice | Second answers duplicate; call appears once under Calls |
| 14 | R | Link an unmatched call; assign speakers; record consent; Run analysis | Findings with timestamps that scroll to the transcript; AI banner shown |
| 15 | R | Challenge one finding with a comment; Complete review with your own conclusion | Review recorded separately; stage unchanged |
| 16 | R | Candidate Overview, Run assessment | Evidence coverage computed from criteria weights; every criterion links to CV paragraphs |
| 17 | R | Job Pipeline, move the person by keyboard (Move to...) and by drag; try Rejected | Moves recorded in activity; Rejected asks for a reason |
| 18 | R | Reports, Outreach and Pipeline health | Figures reflect the steps above; drilling down lists the person |
| 19 | V | Open the candidate and the job | Can read; no edit, send, upload, export or AI buttons; direct API calls refused |
| 20 | H | Open Jobs | Only jobs where they are hiring manager; can add feedback notes; cannot export |
| 21 | A | Candidate, Privacy, Export data | ZIP with candidate.json and the CV |
| 22 | A | Schedule deletion, then Delete now (type the name) | Person becomes "Deleted person"; documents purged; re-adding a do-not-contact person is refused |
| 23 | A | Settings, Integrations with AI unavailable | CRM pages work; AI actions explain why they are unavailable |
| 24 | A | `curl https://kestrel.peterjkelly.com/health/version` | Shows the deployed commit |
