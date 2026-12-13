import crypto from 'node:crypto';

const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;
const TAG_BYTES = 16;
const VERSION_PREFIX = 'v1';

// Ephemeral fallback key for local preview when TOKEN_ENCRYPTION_KEY is not configured.
// Never hardcoded; generated fresh per process.
const EPHEMERAL_ENCRYPTION_KEY = crypto.randomBytes(32);

function deriveAesKey(rawKey?: string): Buffer {
  const configured = rawKey ?? process.env['TOKEN_ENCRYPTION_KEY']?.trim();
  if (configured && configured.length > 0) {
    return crypto.createHash('sha256').update(configured, 'utf8').digest();
  }
  return EPHEMERAL_ENCRYPTION_KEY;
}

/**
 * Encrypts sensitive OAuth tokens at rest using AES-256-GCM with a unique 96-bit IV
 * and 128-bit authentication tag.
 */
export function encryptSecretToken(plaintext: string, overrideKey?: string): string {
  const key = deriveAesKey(overrideKey);
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv, { authTagLength: TAG_BYTES });
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return [
    VERSION_PREFIX,
    iv.toString('base64url'),
    authTag.toString('base64url'),
    encrypted.toString('base64url'),
  ].join(':');
}

/**
 * Decrypts an AES-256-GCM token string and verifies authentication tag integrity.
 * Throws if ciphertext, IV, or auth tag has been tampered with or the key mismatches.
 */
export function decryptSecretToken(payload: string, overrideKey?: string): string {
  const parts = payload.split(':');
  if (parts.length !== 4 || parts[0] !== VERSION_PREFIX) {
    throw new Error('Unsupported encrypted token format.');
  }
  const [, ivB64, tagB64, ctB64] = parts;
  const iv = Buffer.from(ivB64, 'base64url');
  const authTag = Buffer.from(tagB64, 'base64url');
  const ciphertext = Buffer.from(ctB64, 'base64url');

  if (iv.length !== IV_BYTES || authTag.length !== TAG_BYTES) {
    throw new Error('Malformed encrypted token metadata.');
  }

  const key = deriveAesKey(overrideKey);
  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv, { authTagLength: TAG_BYTES });
  decipher.setAuthTag(authTag);

  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return decrypted.toString('utf8');
}
