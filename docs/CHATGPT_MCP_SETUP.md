# ChatGPT MCP integration

**Status: planned, disabled.** There is no MCP endpoint in the application yet. `MCP_ENABLED=false` and Caddy answers 404 on
`/mcp`. This document records the design so it can be built and reviewed. Do not enable anything until the endpoint exists
and has been tested.

## Design
- Streamable HTTP at `https://kestrel.peterjkelly.com/mcp`, using the official Model Context Protocol SDK, running inside
  the web app and calling the same core services with an `Actor` of kind `mcp`.
- OAuth through the existing ZITADEL: a dedicated application in the "Kestrel" project for ChatGPT, JWT access tokens with
  a dedicated audience (`MCP_AUDIENCE`), validated against ZITADEL's JWKS. Protected Resource Metadata published so ChatGPT
  can discover the authorisation server. Never unauthenticated.
- Each call needs both the user's Kestrel role and an OAuth scope (already enforced in `packages/core/src/permissions.ts`):

| Scope | Allows |
|---|---|
| `kestrel:read` | Read records and reports |
| `kestrel:write` | Create tasks, notes, outreach drafts, record responses or contact status |
| `kestrel:documents` | Read CV text (explicit, off by default) |
| `kestrel:transcripts` | Read transcript text (explicit, off by default) |

Permissions with no scope mapping (sending email, exporting, deleting, moving stages to hired or rejected, admin and
integration settings) are refused for MCP actors by design.

## Planned tools
Read: `list_jobs`, `get_job`, `list_job_pipeline`, `search_candidates`, `get_candidate_summary`, `list_stalled_candidates`,
`list_follow_ups`, `get_outreach_metrics`, `get_pipeline_metrics`, `list_unmatched_calls`, `get_call_summary`.
Controlled write (marked as requiring confirmation in ChatGPT): `create_task`, `create_note`, `create_outreach_draft`,
`update_contact_status`.
Not exposed: sending email or LinkedIn messages, raw credentials, full CV or transcript text by default, deletion, bulk
export, role changes, integration configuration, hired or rejected transitions.

Every call: workspace-scoped, audited (`actor_kind = mcp`), rate limited, timed out, concise results with minimal personal data.

## Setup steps (when built)
1. ZITADEL: add an application "Kestrel MCP" (web, code flow with PKCE) in the Kestrel project, JWT access tokens, add
   ChatGPT's callback URL, create the project scopes above as roles or use audience scoping as implemented.
2. Kestrel: set `MCP_ENABLED=true` and `MCP_AUDIENCE`; Home Ops changes the Caddy block from `respond 404` to proxying `/mcp`.
3. ChatGPT: Settings, Connectors (developer mode), add a custom MCP connector with the URL and the OAuth client details.
4. Test prompts: "List my open jobs", "Which candidates on <job> are stalled?", "Draft a follow-up note for <candidate>"
   (should ask for confirmation).

## Revocation and emergency off
Remove the connector in ChatGPT, revoke the user's grant or the application in ZITADEL, set `MCP_ENABLED=false` and restore
`respond 404` in Caddy. Any of these stops access.

## Risks
Data leaving to ChatGPT under OpenAI's terms; prompt injection through record content reaching ChatGPT; over-broad scopes.
Mitigated by minimal fields, scopes, audit, read-mostly tools and no send or delete tools.
