/**
 * Opaque bearer/recovery secrets. Raw values exist only in the HTTP response
 * that issues them; persistence receives only their SHA-256 hex digest.
 */
import { createHash, randomBytes } from 'node:crypto';

export const OPAQUE_TOKEN_BYTES = 32;
export const OPAQUE_TOKEN_LENGTH = 43;
export const SHA256_HEX_LENGTH = 64;

const OPAQUE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const SHA256_HEX_PATTERN = /^[0-9a-f]{64}$/;

/** 32 CSPRNG bytes encoded as unpadded base64url (43 ASCII characters). */
export function generateOpaqueToken(): string {
  return randomBytes(OPAQUE_TOKEN_BYTES).toString('base64url');
}

/** SHA-256 of the UTF-8 token, lowercase hex. This is the only form stored in the database. */
export function hashOpaqueToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export function isOpaqueToken(value: string): boolean {
  return OPAQUE_TOKEN_PATTERN.test(value);
}

export function isSha256Hex(value: string): boolean {
  return SHA256_HEX_PATTERN.test(value);
}
