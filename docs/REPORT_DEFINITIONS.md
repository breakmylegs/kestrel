# Report definitions

All reports are live PostgreSQL queries over application records (`packages/core/src/services/reports.ts`). Times are stored
in UTC and shown in the user's time zone. Default range: the last 30 days. Filters: date range, recruiter (opportunity
owner), job, client, source and channel. Recruiters and administrators see all recruiters; hiring managers see their jobs;
users without `report.read_all` see their own opportunities. Every figure drills down to the opportunities behind it
(`/reports/drill`), and sections export to CSV (audited, spreadsheet formula injection guarded).

There are no email open or click metrics: Kestrel uses no tracking pixels or link tracking.

## Outreach
| Metric | Definition |
|---|---|
| People contacted | Distinct people with at least one email sent through Gmail or LinkedIn message marked sent in the period |
| Gmail sent, LinkedIn marked sent | Messages with status sent (Gmail confirmed) or marked sent (LinkedIn, recruiter-recorded time) in the period |
| Response rate | Opportunities with a recorded reply (positive, neutral, negative or later) divided by opportunities contacted in the period |
| Positive-response rate | Opportunities with a recorded positive reply divided by opportunities contacted in the period |
| Responses by outcome | Recorded responses in the period by positive, neutral, negative, later, no response, do not contact |
| Median time to response | Median hours from first message to first recorded reply, for replies recorded in the period |
| Drafts created | Outreach drafts created in the period, by channel when filtered |
| Follow-ups completed | Completed tasks of type follow-up, LinkedIn or email in the period |
| No-response volume | Responses recorded as no response in the period |
| Do-not-contact rate | Responses recorded as do not contact divided by all responses in the period |
| By channel, template, job, recruiter | The same contact and reply counts split by dimension |

## Pipeline health
| Metric | Definition |
|---|---|
| Candidates by stage | Opportunities currently in each stage on open and paused jobs |
| Stage conversion (funnel) | Opportunities reaching each milestone (identified, contacted, replied, screen, submitted, interview, offer, hired) with the milestone date in the period, and the share of the previous milestone |
| Time in stage | Average and median days in each stage, for stage exits in the period |
| Stalled | Open opportunities on open jobs with no activity for longer than the workspace threshold (default 10 days) |
| Additions and exits | Opportunities added, and moves into hired, rejected or withdrawn, in the period |
| Time to first contact | Median days from adding a person to a job to the first message |
| Reply to recruiter screen | Median days from first reply to entering a screen-milestone stage |
| Time to fill | Median days from a job opening to it being marked filled, for jobs filled in the period |
| Active jobs without recent activity | Open jobs with no activity in the last 7 days |
| Rejection and withdrawal reasons | Counts of recorded outcome reasons |

Milestones come from each stage's `milestone` setting in the database, not from stage names. Durations never go below zero.

## Source effectiveness
Per source: candidates added, positive replies, screens, submissions, interviews, hires and median pipeline duration.

## Recruiter activity
Per recruiter: candidates added, outreach sent, follow-ups completed, calls reviewed, screens, stage moves and overdue tasks.
Activity volume is context, not a performance score.

## AI operations
Analyses requested, succeeded and failed by kind, average processing time, tokens by model, human reviews completed, and
findings confirmed, challenged or marked incorrect. There is no "AI accuracy" figure because there is no validated measure.

## Integration health
Gmail and Krisp connection states, last Krisp webhook, last AI success and failure, queue depth (pending, running, dead),
worker heartbeat, last backup.
