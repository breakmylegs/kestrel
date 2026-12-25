import pino from 'pino';

// Structured logs with PII and secret redaction. Never log CV text, transcripts, message bodies, tokens or keys.
export const REDACT_PATHS = [
  'password', '*.password', 'token', '*.token', 'accessToken', '*.accessToken', 'refreshToken', '*.refreshToken',
  'refresh_token', '*.refresh_token', 'access_token', '*.access_token', 'id_token', '*.id_token', 'apiKey', '*.apiKey',
  'secret', '*.secret', 'authorization', '*.authorization', 'headers.authorization', 'headers.cookie', 'headers["x-api-key"]',
  'cookie', '*.cookie', 'email', '*.email', 'phone', '*.phone', 'body', '*.body', 'text', '*.text', 'transcript', '*.transcript',
  'extractedText', '*.extractedText', 'responseText', '*.responseText', 'payload', '*.payload', 'cv', '*.cv', 'content', '*.content',
];

const SECRETISH = /(sk-[A-Za-z0-9_-]{10,}|ya29\.[A-Za-z0-9_-]+|1\/\/[A-Za-z0-9_-]{20,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+|[A-Fa-f0-9]{40,})/g;
const EMAILISH = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;

/** Scrub free-text error messages before they reach logs or the database. */
export function scrub(s: unknown, max = 300): string {
  const str = typeof s === 'string' ? s : s instanceof Error ? s.message : JSON.stringify(s ?? '');
  return str.replace(SECRETISH, '[redacted]').replace(EMAILISH, '[email]').slice(0, max);
}

export const logger = pino({
  level: process.env.LOG_LEVEL ?? (process.env.NODE_ENV === 'test' ? 'silent' : 'info'),
  redact: { paths: REDACT_PATHS, censor: '[redacted]' },
  base: { svc: process.env.KESTREL_PROCESS ?? 'kestrel' },
  formatters: { level: (label) => ({ level: label }) },
  hooks: {
    logMethod(args, method) {
      // Scrub any string arguments (messages) for token-like content.
      const cleaned = args.map((a) => (typeof a === 'string' ? scrub(a, 2000) : a)) as Parameters<typeof method>;
      return method.apply(this, cleaned);
    },
  },
});
