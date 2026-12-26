# Feature research and roadmap (26 Dec 2026)

Four parallel research passes, about 200 web searches in total, informed this list:
1. Competitor products (Gem, Ashby, Greenhouse, Lever, Loxo, Bullhorn, Recruit CRM, Manatal, Teamtailor, Workable,
   hireEZ, SeekOut, Juicebox, Paraform, Crelate, Vincere, Zoho Recruit, JobAdder, Recruitee, Pin, Metaview, BrightHire,
   Screenloop, Dover, Fetcher) through product docs, changelogs and G2, Capterra and TrustRadius reviews.
2. Recruiter pain points: surveys (LinkedIn Future of Recruiting, Greenhouse, Gem, Ashby, Bullhorn, Cronofy), recruiter
   newsletters, negative reviews and forum discussion (Reddit only second hand; it blocks automated reading).
3. Interface and experience patterns: Linear, Superhuman, Notion, Attio, Raycast, Front, Stripe, Vercel, GitHub, NN/g,
   GOV.UK Design System, Polaris, Atlassian, Cloudscape, Radix, WCAG 2.2.
4. Responsible AI in recruiting: EU AI Act (Annex III, Articles 4, 5, 26, 86), ICO 2024 audit and 2026 ADM report, UK
   DSIT guide, NYC Local Law 144, CJEU rulings, academic studies on automation bias and speech recognition accuracy.

Caveats: many figures are vendor claims; treat them as directional. Legal points need confirming before relying on them
(for example the Digital Omnibus dates).

## Rules every feature keeps
No LinkedIn scraping or automation. No tracking pixels or open and click tracking. No automatic reject, rank,
shortlist or progress, and no fit scores. No protected-characteristic inference. No emotion, accent, honesty,
personality or "culture fit" analysis. Every send is confirmed by a person. AI output is labelled and cites evidence.

## Excluded, with reasons
AI match scores and ranked search (automatic ranking; Commission lists ranking as high risk); browser extensions that
read LinkedIn pages (scraping); diversity filters from inferred gender or ethnicity (inference; criticised by the
ICO); open and click tracking (pixels, and unreliable); unattended sourcing or outreach agents (unconfirmed action);
emotion or facial analysis (prohibited in recruitment by AI Act Article 5(1)(f)); models trained on past hiring
decisions (bias, the Amazon case); "bias-free AI" claims.

## Roadmap, ranked by evidence and impact

### Batch 1: speed and keyboard-first working (pain point number one: too many clicks, slow, clunky)
1. Command palette with actions (go to, create, switch theme or density, open shortcuts), not only search. Built.
2. Keyboard shortcuts with sequences (G then T, J, P, O, C, R, S), `/` for search, `?` for a cheat sheet, and a
   setting that turns single-key shortcuts off (WCAG 2.1.4). Built.
3. Density setting, comfortable or compact, keeping 24 px touch targets (WCAG 2.5.8). Built.
4. Focus never hidden behind sticky bars (WCAG 2.4.11) and a strong visible focus ring in every theme. Built.
5. Optimistic updates with rollback and undo instead of "are you sure" for reversible actions. Partly built
   (task completion has undo); extend to stage moves and notes.
6. Peek panel with J and K through records; URL holds filters, sort and the open record. Planned.
7. Virtualised, keyboard-navigable grid with inline editing and column choice. Planned.

### Batch 2: recruiter workflow
8. Job criteria to Boolean and LinkedIn search strings (text only, for manual use), with a proxy check. Built.
9. Pre-send guard: warn before contacting someone who replied negatively, declined, is in another active process, or
   was contacted in the last 7 days (do-not-contact already blocks). Built.
10. Close-out when a job is filled, cancelled or archived: drafts kind, reviewed messages for every open opportunity
    and sets them to the right stage only on a person's confirmation. Built (drafts only, nothing sent).
11. Follow-up steps cancel automatically when a reply is recorded. Built.
12. Silver-medallist resurfacing: people who reached a late stage on a closed job, offered when a similar job opens.
    Built (suggestions, never a ranking).
13. Redacted, branded candidate submission (print or PDF) built from confirmed evidence. Planned.
14. Hiring-manager and client review links: signed, expiring, read-only and redacted, with approve or decline and a
    note logged to the record. Planned (needs a security review).
15. Interview self-scheduling from real free or busy time. Planned (needs Google Calendar scope; separate consent).
16. Client and business-development pipeline with fee reporting, for agency desks. Planned.

### Batch 3: AI that helps and stays decision support
17. Proxy and bias lint on job criteria and searches (graduation year, "digital native", "native speaker", postcode,
    gaps, "young"), with the reason and an override recorded. Built.
18. Requirements check: too many must-haves, degree requirements, years-of-experience minimums. Built.
19. Read-first mode: hide the AI assessment until the reviewer has opened the CV, to reduce anchoring (automation-bias
    research). Planned (next batch).
20. Quote verification: every AI evidence excerpt is checked word for word against the source; unverifiable quotes are
    marked in the evidence review. Built.
21. "Not found" wording instead of "does not meet". Built (label is "Not evidenced").
22. Interview kit: competency questions and anchored scales from confirmed criteria, approved by a person. Planned.
23. Call notes in the language of the call; recruiter-screen template. Planned.
24. Feedback-quality nudge for personality, appearance or culture-fit language in notes. Built.
25. AI feature register with a per-feature switch and a global switch. Partly built (global and workspace switch).

### Batch 4: compliance and trust
26. Per-candidate AI processing record in the subject-access export. Built (AI assessments are in the export).
27. Candidate notice and Article 14 notice tracking. Built (notice status fields).
28. Voluntary, self-declared monitoring data in aggregate only with a minimum group size. Planned.
29. DPIA support pack generated from the data-flow documentation. Planned.
30. Name-swap counterfactual tests for AI features in CI on synthetic CVs. Planned.

### Batch 5: collaboration and polish
31. Notification inbox with done and snooze; grouped by record. Planned.
32. Presence and collision warning on a record being edited by someone else. Planned.
33. First-run checklist with sample data. Planned.
34. Mobile interview brief and quick scorecard. Planned.

The "Built" markers are kept current as batches ship.
