import OpenAI from 'openai';
import { config, AiProviderError, type AiProvider, type AiRequest, type AiResult } from '@kestrel/core';

// Three interchangeable AI providers behind one port. LiteLLM is the default (Peter, 25 Dec 2026). Every request:
// no tools, no web search, no persistent conversations, strict JSON schema output, bounded time.

function classify(e: unknown): AiProviderError {
  if (e instanceof AiProviderError) return e;
  const err = e as { status?: number; code?: string; name?: string; message?: string; error?: { code?: string; type?: string } };
  const status = err.status ?? 0;
  const code = err.code ?? err.error?.code ?? err.error?.type ?? '';
  const msg = String(err.message ?? '');
  if (err.name === 'APIConnectionTimeoutError' || /timed? ?out|ETIMEDOUT|AbortError/i.test(msg)) return new AiProviderError('timeout', 'The AI provider timed out', true);
  if (status === 429 && /quota|budget|insufficient/i.test(code + msg)) return new AiProviderError('insufficient_quota', 'AI budget or quota exhausted');
  if (status === 400 && /budget/i.test(msg)) return new AiProviderError('insufficient_quota', 'AI budget exhausted');
  if (status === 429) return new AiProviderError('rate_limited', 'AI provider rate limit', true);
  if (status === 401 || status === 403) return new AiProviderError('not_configured', 'The AI key was refused');
  if (status === 404 || /model.*(not found|does not exist|invalid)/i.test(msg)) return new AiProviderError('model_unavailable', 'The configured model is unavailable');
  if (/context|too long|maximum.*tokens|413/i.test(msg) || status === 413) return new AiProviderError('context_too_large', 'The request is too large for the model');
  if (status >= 500 || /ECONNREFUSED|ENOTFOUND|ECONNRESET|fetch failed/i.test(msg)) return new AiProviderError('provider_error', 'The AI provider is unavailable', true);
  return new AiProviderError('provider_error', 'The AI provider returned an error');
}

function parseJson(text: string | null | undefined, finish?: string | null): unknown {
  if (!text || !text.trim()) throw new AiProviderError('invalid_output', 'Empty reply from the model');
  if (finish === 'length' || finish === 'max_tokens') throw new AiProviderError('invalid_output', 'The model reply was cut off');
  const t = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  try { return JSON.parse(t); } catch { throw new AiProviderError('invalid_output', 'The model reply was not valid JSON'); }
}

/** LiteLLM gateway: OpenAI-compatible chat completions (the only route the lab's door allows). */
export class LiteLlmProvider implements AiProvider {
  private client: OpenAI | null = null;
  configured() { const c = config(); return c.AI_PROVIDER === 'litellm' && !!c.aiBaseUrl && !!c.aiApiKey; }
  private get() {
    const c = config();
    if (!this.configured()) throw new AiProviderError('not_configured', 'LiteLLM is not configured');
    this.client ??= new OpenAI({ apiKey: c.aiApiKey!, baseURL: c.aiBaseUrl!, timeout: c.AI_TIMEOUT_MS, maxRetries: 0 });
    return this.client;
  }
  async run(req: AiRequest): Promise<AiResult> {
    const client = this.get();
    try {
      const res = await client.chat.completions.create({
        model: req.model,
        messages: [{ role: 'system', content: req.system }, { role: 'user', content: req.input }],
        response_format: { type: 'json_schema', json_schema: { name: req.schemaName, schema: req.jsonSchema, strict: true } },
        max_tokens: Math.max(2500, req.maxOutputTokens ?? 4000),
      });
      const choice = res.choices[0];
      return { output: parseJson(choice?.message?.content, choice?.finish_reason), model: res.model ?? req.model, requestId: res.id, inputTokens: res.usage?.prompt_tokens, outputTokens: res.usage?.completion_tokens };
    } catch (e) { throw classify(e); }
  }
}

/** Direct OpenAI (official host only): Responses API with store=false. */
export class OpenAiProvider implements AiProvider {
  private client: OpenAI | null = null;
  configured() { const c = config(); return c.AI_PROVIDER === 'openai' && !!c.aiApiKey; }
  async run(req: AiRequest): Promise<AiResult> {
    const c = config();
    if (!this.configured()) throw new AiProviderError('not_configured', 'OpenAI is not configured');
    this.client ??= new OpenAI({ apiKey: c.aiApiKey!, baseURL: c.aiBaseUrl!, timeout: c.AI_TIMEOUT_MS, maxRetries: 0 });
    try {
      const res = await this.client.responses.create({
        model: req.model, store: false, instructions: req.system, input: req.input, max_output_tokens: req.maxOutputTokens ?? 4000,
        text: { format: { type: 'json_schema', name: req.schemaName, schema: req.jsonSchema, strict: true } },
      });
      if (res.status === 'incomplete') throw new AiProviderError('invalid_output', 'The model reply was cut off');
      return { output: parseJson(res.output_text), model: res.model, requestId: res.id, inputTokens: res.usage?.input_tokens, outputTokens: res.usage?.output_tokens };
    } catch (e) { throw classify(e); }
  }
}

/** Direct Anthropic (official host only): Messages API, structured output through a single forced tool whose input is
 *  the schema. The tool is never executed; its arguments are the JSON answer. */
export class AnthropicProvider implements AiProvider {
  configured() { const c = config(); return c.AI_PROVIDER === 'anthropic' && !!c.aiApiKey; }
  async run(req: AiRequest): Promise<AiResult> {
    const c = config();
    if (!this.configured()) throw new AiProviderError('not_configured', 'Anthropic is not configured');
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), c.AI_TIMEOUT_MS);
    try {
      const res = await fetch(`${c.aiBaseUrl}/v1/messages`, {
        method: 'POST', signal: ctl.signal,
        headers: { 'content-type': 'application/json', 'x-api-key': c.aiApiKey!, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({
          model: req.model, max_tokens: req.maxOutputTokens ?? 4000, system: req.system, messages: [{ role: 'user', content: req.input }],
          tools: [{ name: req.schemaName, description: 'Return the answer in this exact structure.', input_schema: req.jsonSchema }],
          tool_choice: { type: 'tool', name: req.schemaName },
        }),
      });
      const body = await res.json().catch(() => ({})) as { id?: string; model?: string; stop_reason?: string; content?: { type: string; input?: unknown }[]; usage?: { input_tokens?: number; output_tokens?: number }; error?: { type?: string; message?: string } };
      if (!res.ok) throw Object.assign(new Error(body.error?.message ?? `HTTP ${res.status}`), { status: res.status, code: body.error?.type });
      if (body.stop_reason === 'max_tokens') throw new AiProviderError('invalid_output', 'The model reply was cut off');
      const tool = body.content?.find((b) => b.type === 'tool_use');
      if (!tool?.input) throw new AiProviderError('invalid_output', 'The model did not return structured output');
      return { output: tool.input, model: body.model ?? req.model, requestId: body.id, inputTokens: body.usage?.input_tokens, outputTokens: body.usage?.output_tokens };
    } catch (e) { throw classify(e); } finally { clearTimeout(timer); }
  }
}

export function createAiProvider(): AiProvider {
  switch (config().AI_PROVIDER) {
    case 'openai': return new OpenAiProvider();
    case 'anthropic': return new AnthropicProvider();
    case 'litellm': return new LiteLlmProvider();
    default: return { configured: () => false, run: async () => { throw new AiProviderError('not_configured', 'AI is switched off'); } };
  }
}
