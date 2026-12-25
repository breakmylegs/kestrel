# Threat model

Assets: candidate personal data and CVs, transcripts, OAuth refresh tokens and API keys, the master key, recruiter
accounts, the ability to send email as a recruiter.

| Threat | Mitigation as built | Residual risk |
|---|---|---|
| Public internet attack surface | Only Caddy is public; one site; CrowdSec on the VM; health and webhook routes expose no data; MCP returns 404; no admin ports | Application bugs remain the main surface |
| OIDC session theft | Server-side sessions, hashed tokens, HttpOnly `__Host-` cookie, short idle timeout, HSTS, CSP | A compromised browser can use a live session |
| CSRF | SameSite cookies, Next.js action origin checks, Origin plus CSRF header on route handlers, logout POST only | Low |
| XSS from uploaded documents | Documents never rendered as app HTML; sandbox CSP on document responses; DOCX sanitised to a tag allow-list; strict nonce CSP on pages | Browser PDF viewer bugs |
| Malicious file upload | Sniffing, type agreement, macro/archive/executable/HTML refusal, ClamAV, quarantine, encrypted storage, random names | Novel malware ClamAV misses; files are never executed |
| Prompt injection in CVs, jobs, transcripts | Sources delimited and labelled as evidence; injected delimiters neutralised; system rules forbid following embedded instructions; no tools; strict schema; invented criteria dropped; banned conclusions rejected; humans review | A model may still be misled in wording; outputs are advisory |
| Webhook forgery and replay | Secret header, constant time, unique event id, schema validation, size and rate limits | A leaked secret allows injection of fake meetings until rotated |
| OAuth token theft | Refresh tokens encrypted with a key outside the database; never displayed or logged; revocable | Master key plus database compromise exposes tokens |
| SSRF | No user-controlled outbound URLs; provider hosts fixed; LinkedIn never fetched | Low |
| IDOR and cross-workspace access | Every service resolves records by id plus workspace and role scope; tested | Low |
| Bulk export abuse | Export only for admins (candidate) or report.export; audited; rate limited | An admin can export by design |
| MCP data exfiltration | Disabled by default; planned design requires OAuth, scopes, role, audit and minimal fields | Not live |
| Backup theft | age encryption to a key held only on the home host; documents additionally envelope-encrypted | Host compromise |
| Logs containing PII | Redaction and scrubbing; no bodies or texts logged | Free-text errors from providers are scrubbed but imperfect |
| Dependency compromise | Exact pins, lockfile, isolated builds without secrets, gitleaks, non-root runtime | A malicious package could act at runtime with app privileges |
| Accidental duplicate email | Row lock, send-attempt id, in-flight check, no automatic retry after ambiguous timeouts, person resolves uncertain sends | Gmail-side duplicates if a person re-sends manually |
| Unlawful or biased screening | No auto-decisions; protected characteristics excluded from prompts and criteria; human conclusion stored separately | Recruiter judgement remains responsible |
| Deployment pipeline abuse | Only `refs/heads/main` from the public repo; no webhook trigger; hooks disabled; secrets absent from builds; see Home Ops threat model | Anyone with push access can ship code that passes tests |
