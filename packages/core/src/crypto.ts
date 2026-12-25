import { createCipheriv, createDecipheriv, randomBytes, createHmac, createHash, timingSafeEqual, hkdfSync } from 'node:crypto';
import { secret } from './config';

// AES-256-GCM authenticated encryption from Node's crypto (OpenSSL). No custom algorithms.
// Key material: KESTREL_MASTER_KEY(_FILE), 32 random bytes as base64 or hex, held outside the database.
// Sub-keys are derived with HKDF-SHA256 per purpose so one key file serves credentials, documents and hashing.
// Format: v1.<keyId>.<iv b64url>.<tag b64url>.<ciphertext b64url>

type Purpose = 'credentials' | 'documents' | 'suppression' | 'payloads';

let master: Buffer | null = null;
function masterKey(): Buffer {
  if (master) return master;
  const raw = secret('KESTREL_MASTER_KEY');
  if (!raw) {
    // Tests and explicit local development only; never in production.
    if (process.env.NODE_ENV !== 'production' && (process.env.NODE_ENV === 'test' || process.env.KESTREL_TEST === '1' || process.env.KESTREL_DEV_INSECURE_KEY === '1')) {
      master = createHash('sha256').update('kestrel-test-only-key').digest();
      return master;
    }
    throw new Error('KESTREL_MASTER_KEY is not configured');
  }
  const buf = /^[0-9a-fA-F]{64}$/.test(raw) ? Buffer.from(raw, 'hex') : Buffer.from(raw, 'base64');
  if (buf.length !== 32) throw new Error('KESTREL_MASTER_KEY must be 32 bytes (base64 or hex)');
  master = buf;
  return master;
}

export function keyId(): string {
  return createHash('sha256').update(masterKey()).digest('hex').slice(0, 8);
}

function subKey(purpose: Purpose): Buffer {
  return Buffer.from(hkdfSync('sha256', masterKey(), Buffer.alloc(0), `kestrel:${purpose}:v1`, 32));
}

const b64u = (b: Buffer) => b.toString('base64url');

export function encryptWith(key: Buffer, plaintext: Buffer, aad?: string): Buffer {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  if (aad) c.setAAD(Buffer.from(aad));
  const ct = Buffer.concat([c.update(plaintext), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]);
}

export function decryptWith(key: Buffer, blob: Buffer, aad?: string): Buffer {
  const iv = blob.subarray(0, 12), tag = blob.subarray(12, 28), ct = blob.subarray(28);
  const d = createDecipheriv('aes-256-gcm', key, iv);
  if (aad) d.setAAD(Buffer.from(aad));
  d.setAuthTag(tag);
  return Buffer.concat([d.update(ct), d.final()]);
}

/** Encrypt a short secret (refresh token, API key, webhook secret, raw payload) for storage in the database. */
export function encryptSecret(plain: string, purpose: Purpose = 'credentials', aad?: string): string {
  const blob = encryptWith(subKey(purpose), Buffer.from(plain, 'utf8'), aad);
  return `v1.${keyId()}.${b64u(blob)}`;
}

export function decryptSecret(enc: string, purpose: Purpose = 'credentials', aad?: string): string {
  const [v, , data] = enc.split('.');
  if (v !== 'v1' || !data) throw new Error('unsupported ciphertext');
  return decryptWith(subKey(purpose), Buffer.from(data, 'base64url'), aad).toString('utf8');
}

// Envelope encryption for documents: a random 256-bit data key per file encrypts the file; the data key is wrapped
// with the documents sub-key and stored on the row. Deleting the wrapped key crypto-shreds the file and any backup.
export function newDataKey(): { key: Buffer; wrapped: string } {
  const key = randomBytes(32);
  return { key, wrapped: `v1.${keyId()}.${b64u(encryptWith(subKey('documents'), key))}` };
}

export function unwrapDataKey(wrapped: string): Buffer {
  const [v, , data] = wrapped.split('.');
  if (v !== 'v1' || !data) throw new Error('unsupported wrapped key');
  return decryptWith(subKey('documents'), Buffer.from(data, 'base64url'));
}

/** Keyed hash for suppression identifiers so a deleted person's identifiers are not stored in clear. */
export function suppressionHash(normalised: string): string {
  return createHmac('sha256', subKey('suppression')).update(normalised).digest('hex');
}

export function sha256Hex(data: string | Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

/** Constant-time comparison of secrets of possibly different lengths. */
export function safeEqual(a: string, b: string): boolean {
  const ha = createHash('sha256').update(a).digest();
  const hb = createHash('sha256').update(b).digest();
  return timingSafeEqual(ha, hb) && a.length === b.length;
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

export function resetKeysForTests() { master = null; }
