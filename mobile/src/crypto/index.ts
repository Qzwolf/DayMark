import { fromByteArray as encode, toByteArray } from 'base64-js';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import { deriveKey, gcm, randomBytes } from './primitives.ts';

export type Vault = { passwordWrap: string; recoveryWrap: string };
export type Box = { encryptedPayload: string; iv: string };

function decode(value: string) {
  const bytes = toByteArray(value);
  // base64-js accepts non-canonical encodings. Require the standard padded alphabet.
  if (encode(bytes) !== value) throw new Error('Invalid Base64');
  return bytes;
}

export async function encryptBytes(key: string, bytes: Uint8Array, aad: string) {
  const nonce = await randomBytes(12);
  return { bytes: await gcm('encrypt', decode(key), bytes, nonce, aad), iv: encode(nonce) };
}

export async function decryptBytes(key: string, bytes: Uint8Array, iv: string, aad: string) {
  return gcm('decrypt', decode(key), bytes, decode(iv), aad);
}

export async function encrypt(key: string, bytes: Uint8Array, aad: string): Promise<Box> {
  const sealed = await encryptBytes(key, bytes, aad);
  return { encryptedPayload: encode(sealed.bytes), iv: sealed.iv };
}

export async function decrypt(key: string, box: Box, aad: string) {
  return decryptBytes(key, decode(box.encryptedPayload), box.iv, aad);
}

export function normalizeRecoveryKey(value: string) {
  const hex = value.replace(/[\s-]/g, '');
  if (!/^[a-fA-F0-9]{64}$/.test(hex)) throw new Error('Invalid recovery key');
  return hex.toUpperCase().replace(/(.{8})(?=.)/g, '$1-');
}

// v1 fixes PBKDF2-HMAC-SHA256 at 600,000 iterations. Use a new version for future KDF changes.
type Role = 'password' | 'recovery';
const context = (role: Role) => 'daymark:v1:vault:' + role;

async function wrap(wrappingKey: string, dataKey: Uint8Array, role: Role) {
  const box = await encrypt(wrappingKey, dataKey, context(role));
  return ['v1', box.iv, box.encryptedPayload].join('.');
}

async function unwrap(wrappingKey: string, envelope: string, role: Role) {
  const [version, iv, encryptedPayload, extra] = envelope.split('.');
  if (version !== 'v1' || !iv || !encryptedPayload || extra !== undefined) {
    throw new Error('Invalid vault format');
  }
  const key = await decrypt(wrappingKey, { iv, encryptedPayload }, context(role));
  if (key.length !== 32) throw new Error('Invalid data key');
  return encode(key);
}

// Only vault goes to the server. The two independent wrapping keys unlock the same random data key.
export async function createVault(password: string, salt: string) {
  const passwordKey = encode(await deriveKey(password, decode(salt)));
  const key = await randomBytes(32);
  const recovery = await randomBytes(32);
  const vault: Vault = {
    passwordWrap: await wrap(passwordKey, key, 'password'),
    recoveryWrap: await wrap(encode(recovery), key, 'recovery'),
  };
  return {
    vault,
    key: encode(key),
    passwordKey,
    recoveryKey: normalizeRecoveryKey(bytesToHex(recovery)),
  };
}

export async function openVault(vault: Vault, password: string, salt: string) {
  const passwordKey = encode(await deriveKey(password, decode(salt)));
  const key = await unwrap(passwordKey, vault.passwordWrap, 'password');
  return { key, passwordKey };
}

export async function recoverVault(vault: Vault, recoveryKey: string) {
  const bytes = hexToBytes(normalizeRecoveryKey(recoveryKey).replace(/-/g, ''));
  return unwrap(encode(bytes), vault.recoveryWrap, 'recovery');
}
