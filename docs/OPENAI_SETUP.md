# AI provider setup

Kestrel's AI is optional decision support. Without it the CRM works fully. The provider is chosen by environment only; the
admin UI has no endpoint field.

## Default: the home LiteLLM gateway
The owner chose the lab's LiteLLM gateway, overriding the original brief's "OpenAI direct only" rule.
```ini
AI_PROVIDER=litellm
LITELLM_BASE_URL=<ai-gateway-url>/v1
LITELLM_API_KEY_FILE=/run/secrets/litellm_api_key
AI_MODEL_ANALYSIS=smart       # criteria, CV and call assessments
AI_MODEL_DRAFTING=fast        # outreach drafts, reply classification
AI_TIMEOUT_MS=90000
```
Kestrel uses OpenAI-compatible chat completions with a strict JSON schema (the gateway door allows only that route). The
gateway key `kestrel` is limited to the `smart` and `fast` models with a monthly budget (2 USD per 30 days) and rate limits,
managed in Home Ops. Requests stay well under the door's 256 KB body limit (sources are capped).

## Direct OpenAI (future option)
```ini
AI_PROVIDER=openai
OPENAI_API_KEY_FILE=/run/secrets/openai_api_key
# OPENAI_BASE_URL defaults to https://api.openai.com/v1; any other host is refused at boot
AI_MODEL_ANALYSIS=<model>
AI_MODEL_DRAFTING=<model>
```
Uses the Responses API with `store=false`, strict JSON schema output, no tools, no web search, no conversations.

## Direct Anthropic (future option)
```ini
AI_PROVIDER=anthropic
ANTHROPIC_API_KEY_FILE=/run/secrets/anthropic_api_key
# ANTHROPIC_BASE_URL defaults to https://api.anthropic.com; any other host is refused at boot
AI_MODEL_ANALYSIS=<model>
AI_MODEL_DRAFTING=<model>
```
Uses the Messages API with one forced structured-output tool whose arguments are the answer (the tool is never executed).

## Switching off
`AI_PROVIDER=none`, or Settings, Workspace, AI enabled off.

## Failure handling
Not configured, budget exhausted, rate limited, timeout, invalid output, model unavailable, context too large and provider
outage each produce a plain message on the analysis; rate limits and outages retry once in the worker. Nothing in the CRM
waits on AI.

## What is sent
See `docs/DATA_PROTECTION.md`. Text is redacted deterministically first; sources are delimited as untrusted evidence.
