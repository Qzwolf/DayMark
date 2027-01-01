import { pbkdf2Async } from '@noble/hashes/pbkdf2.js';
import { sha256 } from '@noble/hashes/sha2.js';

// Keep one wire format across Expo native, WebCrypto and the Node integration runner.
// The native module is loaded lazily so Node never imports React Native.
const iterations = 600_000;

export async function randomBytes(length: number) {
  if (globalThis.crypto?.subtle) return globalThis.crypto.getRandomValues(new Uint8Array(length));
  const { getRandomBytesAsync } = await import('expo-crypto');
  return getRandomBytesAsync(length);
}

export async function deriveKey(password: string, salt: Uint8Array): Promise<Uint8Array> {
  if (!password.trim() || salt.length < 8) throw new Error('Invalid password or salt');
  const input = new TextEncoder().encode(password);
  try {
    const subtle = globalThis.crypto?.subtle;
    if (!subtle) {
      return await pbkdf2Async(sha256, input, salt, { c: iterations, dkLen: 32, asyncTick: 8 });
    }
    const key = await subtle.importKey('raw', input, 'PBKDF2', false, ['deriveBits']);
    const params = { name: 'PBKDF2', hash: 'SHA-256', salt: new Uint8Array(salt), iterations };
    return new Uint8Array(await subtle.deriveBits(params, key, 256));
  } finally {
    input.fill(0);
  }
}

// Both providers return the ciphertext followed by the 16-byte authentication tag.
export async function gcm(
  operation: 'encrypt' | 'decrypt',
  key: Uint8Array,
  bytes: Uint8Array,
  nonce: Uint8Array,
  aad: string,
): Promise<Uint8Array> {
  if (
    key.length !== 32 ||
    nonce.length !== 12 ||
    !aad ||
    (operation === 'decrypt' && bytes.length < 16)
  ) {
    throw new Error('Invalid AES-256-GCM parameters');
  }
  const additionalData = new TextEncoder().encode(aad);
  const subtle = globalThis.crypto?.subtle;
  if (subtle) {
    const imported = await subtle.importKey('raw', new Uint8Array(key), 'AES-GCM', false, [operation]);
    const params = { name: 'AES-GCM', iv: new Uint8Array(nonce), additionalData, tagLength: 128 };
    return new Uint8Array(await subtle[operation](params, imported, new Uint8Array(bytes)));
  }
  const { AESEncryptionKey, AESSealedData, aesEncryptAsync, aesDecryptAsync } = await import(
    'expo-crypto'
  );
  const imported = await AESEncryptionKey.import(key);
  if (operation === 'decrypt') {
    return aesDecryptAsync(AESSealedData.fromParts(nonce, bytes, 16), imported, { additionalData });
  }
  const sealed = await aesEncryptAsync(bytes, imported, {
    nonce: { bytes: nonce },
    additionalData,
    tagLength: 16,
  });
  return sealed.ciphertext({ includeTag: true });
}
