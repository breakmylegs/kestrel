// Ports for external services. The web app and worker install real implementations from @kestrel/integrations;
// tests install mocks. Core never imports provider SDKs directly, so the CRM works when any provider is absent.

export type AiErrorCode =
  | 'not_configured' | 'insufficient_quota' | 'rate_limited' | 'timeout' | 'invalid_output' | 'model_unavailable'
  | 'context_too_large' | 'provider_error' | 'refused';

export class AiProviderError extends Error {
  constructor(public code: AiErrorCode, message: string, public retryable = false) { super(message); }
}

export type AiRequest = {
  model: string;
  system: string;
  input: string;
  schemaName: string;
  jsonSchema: Record<string, unknown>;
  maxOutputTokens?: number;
};

export type AiResult = { output: unknown; model: string; requestId?: string; inputTokens?: number; outputTokens?: number };

export interface AiProvider {
  configured(): boolean;
  run(req: AiRequest): Promise<AiResult>;
}

export type GmailSendResult = { id: string; threadId?: string };
export class GmailError extends Error {
  /** kind: rejected = definite failure (nothing sent); revoked = token invalid; ambiguous = may have been sent. */
  constructor(public kind: 'rejected' | 'revoked' | 'ambiguous' | 'not_configured', message: string) { super(message); }
}

export interface GoogleProvider {
  configured(): boolean;
  authUrl(state: string, codeChallenge: string, loginHint?: string): string;
  exchange(code: string, codeVerifier: string): Promise<{ refreshToken?: string; accessToken: string; scopes: string[]; email?: string }>;
  send(refreshToken: string, rawMime: string): Promise<GmailSendResult>;
  profileEmail(refreshToken: string): Promise<string>;
  revoke(refreshToken: string): Promise<void>;
}

export type KrispMeetingSummary = { id: string; title?: string; startedAt?: string };
export interface KrispProvider {
  testKey(apiKey: string): Promise<{ ok: boolean; detail?: string }>;
  listRecentMeetings(apiKey: string, sinceIso: string): Promise<KrispMeetingSummary[]>;
  getMeeting(apiKey: string, id: string): Promise<unknown>; // raw payload, validated by core's schema
}

export type ScanResult = { status: 'clean' | 'infected' | 'error' | 'skipped'; detail?: string };
export interface Scanner {
  configured(): boolean;
  scan(data: Buffer): Promise<ScanResult>;
}

export type Providers = { ai: AiProvider; google: GoogleProvider; krisp: KrispProvider; scanner: Scanner };

const notConfiguredAi: AiProvider = {
  configured: () => false,
  run: async () => { throw new AiProviderError('not_configured', 'OpenAI is not configured'); },
};
const notConfiguredGoogle: GoogleProvider = {
  configured: () => false,
  authUrl: () => { throw new GmailError('not_configured', 'Google OAuth is not configured'); },
  exchange: async () => { throw new GmailError('not_configured', 'Google OAuth is not configured'); },
  send: async () => { throw new GmailError('not_configured', 'Google OAuth is not configured'); },
  profileEmail: async () => { throw new GmailError('not_configured', 'Google OAuth is not configured'); },
  revoke: async () => {},
};
const noKrisp: KrispProvider = {
  testKey: async () => ({ ok: false, detail: 'Krisp client not installed' }),
  listRecentMeetings: async () => [],
  getMeeting: async () => { throw new Error('Krisp client not installed'); },
};
const noScanner: Scanner = { configured: () => false, scan: async () => ({ status: 'skipped', detail: 'scanner not configured' }) };

let current: Providers = { ai: notConfiguredAi, google: notConfiguredGoogle, krisp: noKrisp, scanner: noScanner };

export function providers(): Providers { return current; }
export function setProviders(p: Partial<Providers>) { current = { ...current, ...p }; }
export function resetProviders() { current = { ai: notConfiguredAi, google: notConfiguredGoogle, krisp: noKrisp, scanner: noScanner }; }
