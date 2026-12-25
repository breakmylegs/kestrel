import { readFileSync, existsSync } from 'node:fs';
import { z } from 'zod';

/** Read NAME, or the contents of the file named by NAME_FILE (Docker secrets). Never logged. */
export function secret(name: string): string | undefined {
  const file = process.env[`${name}_FILE`];
  if (file && existsSync(file)) {
    const v = readFileSync(file, 'utf8').trim();
    if (v) return v;
  }
  const v = process.env[name];
  return v && v.trim() ? v.trim() : undefined;
}

// AI provider selection (Peter, 25 Dec 2026): the lab LiteLLM gateway is the default. Direct OpenAI and Anthropic are
// supported for the future and accept only their official hosts. Endpoints come from environment or secret files only;
// the admin UI never offers a base URL field. An http://127.0.0.1 mock is accepted only under NODE_ENV=test.
export const AI_PROVIDERS = ['litellm', 'openai', 'anthropic', 'none'] as const;
export type AiProviderName = (typeof AI_PROVIDERS)[number];
export const OFFICIAL_HOSTS: Record<'openai' | 'anthropic', string> = { openai: 'api.openai.com', anthropic: 'api.anthropic.com' };

/** Validates the endpoint for the chosen provider and returns the base URL to use. Throws on anything unexpected. */
export function resolveAiEndpoint(provider: AiProviderName, url: string | undefined, env = process.env.NODE_ENV): string | null {
  if (provider === 'none') return null;
  const fallback = provider === 'openai' ? 'https://api.openai.com/v1' : provider === 'anthropic' ? 'https://api.anthropic.com' : '';
  const target = url && url.trim() ? url.trim() : fallback;
  if (!target) throw new Error('LITELLM_BASE_URL is required when AI_PROVIDER=litellm');
  let u: URL;
  try { u = new URL(target); } catch { throw new Error(`Refusing ${provider} endpoint: not a valid URL`); }
  if (u.username || u.password) throw new Error(`Refusing ${provider} endpoint: credentials in the URL`);
  if (env === 'test' && u.protocol === 'http:' && u.hostname === '127.0.0.1') return target;
  if (provider === 'litellm') {
    if (!['http:', 'https:'].includes(u.protocol)) throw new Error('Refusing LiteLLM endpoint: http or https only');
    return target.replace(/\/$/, '');
  }
  const host = OFFICIAL_HOSTS[provider];
  if (u.protocol !== 'https:' || u.hostname !== host) throw new Error(`Refusing ${provider} endpoint ${u.hostname}: only https://${host} is approved`);
  return target.replace(/\/$/, '');
}

const Env = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  APP_NAME: z.string().default('Kestrel'),
  APP_TAGLINE: z.string().default('Recruiting signal, made clear'),
  APP_PUBLIC_URL: z.string().url().default('http://localhost:3100'),
  APP_ALT_URLS: z.string().default(''), // extra public origins accepted (comma separated), e.g. an interim hostname
  OIDC_ISSUER: z.string().default(''),
  OIDC_CLIENT_ID: z.string().default(''),
  OIDC_ROLE_CLAIM: z.string().default('urn:zitadel:iam:org:project:roles'),
  OIDC_SCOPES: z.string().default('openid profile email urn:zitadel:iam:org:project:roles'),
  WORKSPACE_SLUG: z.string().default('default'),
  WORKSPACE_NAME: z.string().default('Recruiting'),
  DOCUMENT_DIR: z.string().default('./.data/documents'),
  QUARANTINE_DIR: z.string().default('./.data/quarantine'),
  UPLOAD_MAX_BYTES: z.coerce.number().default(15 * 1024 * 1024),
  CLAMAV_HOST: z.string().default(''),
  CLAMAV_PORT: z.coerce.number().default(3310),
  CLAMAV_REQUIRED: z.enum(['true', 'false']).default('true'),
  AI_PROVIDER: z.enum(AI_PROVIDERS).default('litellm'),
  LITELLM_BASE_URL: z.string().default(''),
  OPENAI_BASE_URL: z.string().default(''),
  ANTHROPIC_BASE_URL: z.string().default(''),
  AI_MODEL_ANALYSIS: z.string().default('smart'),
  AI_MODEL_DRAFTING: z.string().default('fast'),
  AI_TIMEOUT_MS: z.coerce.number().default(90_000),
  GOOGLE_CLIENT_ID: z.string().default(''),
  GOOGLE_REDIRECT_URI: z.string().default(''),
  KRISP_API_BASE: z.string().default('https://api.krisp.ai'),
  MCP_ENABLED: z.enum(['true', 'false']).default('false'),
  MCP_AUDIENCE: z.string().default(''),
  TRUST_PROXY_HOPS: z.coerce.number().default(1),
  TEST_AUTH: z.enum(['true', 'false']).default('false'),
  WEBHOOK_MAX_BYTES: z.coerce.number().default(2 * 1024 * 1024),
  LOG_LEVEL: z.string().default('info'),
});

export type Config = z.infer<typeof Env> & {
  aiApiKey?: string;
  aiBaseUrl: string | null;
  oidcClientSecret?: string;
  googleClientSecret?: string;
  publicOrigins: string[];
};

let cached: Config | null = null;

export function config(): Config {
  if (cached) return cached;
  const env = Env.parse(process.env);
  if (env.NODE_ENV === 'production' && env.TEST_AUTH === 'true') {
    throw new Error('TEST_AUTH must never be enabled in production');
  }
  // Fail closed at boot if a direct provider is pointed at anything but its official host.
  const urlFor = { litellm: env.LITELLM_BASE_URL, openai: env.OPENAI_BASE_URL, anthropic: env.ANTHROPIC_BASE_URL, none: '' }[env.AI_PROVIDER];
  const keyFor = { litellm: 'LITELLM_API_KEY', openai: 'OPENAI_API_KEY', anthropic: 'ANTHROPIC_API_KEY', none: '' }[env.AI_PROVIDER];
  let aiBaseUrl: string | null = null;
  try { aiBaseUrl = resolveAiEndpoint(env.AI_PROVIDER, urlFor, env.NODE_ENV); } catch (e) {
    // A litellm provider with no URL is "not configured", not a boot failure. Anything else is refused.
    if (!(env.AI_PROVIDER === 'litellm' && !urlFor)) throw e;
  }
  const publicOrigins = [env.APP_PUBLIC_URL, ...env.APP_ALT_URLS.split(',').map((s) => s.trim()).filter(Boolean)].map((u) => new URL(u).origin);
  cached = {
    ...env,
    aiApiKey: keyFor ? secret(keyFor) : undefined,
    aiBaseUrl,
    oidcClientSecret: secret('OIDC_CLIENT_SECRET'),
    googleClientSecret: secret('GOOGLE_CLIENT_SECRET'),
    publicOrigins,
  };
  return cached;
}

export function resetConfigForTests() { cached = null; }
