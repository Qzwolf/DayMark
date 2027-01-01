import test from 'node:test';
import assert from 'node:assert/strict';
import { createDecipheriv, pbkdf2Sync, randomBytes } from 'node:crypto';
import {
  createVault,
  openVault,
  recoverVault,
  normalizeRecoveryKey,
  encrypt,
  decrypt,
  encryptBytes,
  decryptBytes,
} from '../src/crypto/index.ts';
import { deriveKey } from '../src/crypto/primitives.ts';

const password = '山间 · 日记 🔑  ';
const salt = 'AQIDBAUGBwg=';
const entry = 'daymark:v1:entry:4';
const raw = (value) => Buffer.from(value, 'base64');

test('separate password and recovery wraps reopen one data key', async () => {
  const saved = await createVault(password, salt);
  const { key, passwordKey, recoveryKey } = saved;
  const serialized = JSON.stringify(saved.vault);
  const vault = JSON.parse(serialized);
  for (const secret of [password, passwordKey, recoveryKey, key])
    assert.ok(!serialized.includes(secret));
  assert.deepEqual(Object.keys(vault).sort(), ['passwordWrap', 'recoveryWrap']);
  assert.equal(raw(key).length, 32);
  assert.notEqual(key, passwordKey);
  assert.equal(passwordKey, pbkdf2Sync(password, raw(salt), 600000, 32, 'sha256').toString('base64'));
  assert.deepEqual(await openVault(vault, password, salt), { key, passwordKey });
  assert.match(recoveryKey, /^[A-F0-9]{8}(-[A-F0-9]{8}){7}$/);
  const transcription = recoveryKey.toLowerCase().replaceAll('-', ' ');
  assert.equal(normalizeRecoveryKey(transcription), recoveryKey);
  assert.equal(await recoverVault(vault, transcription), key);
  await assert.rejects(openVault(vault, password.trim(), salt));
  await assert.rejects(openVault(vault, password, 'BQMEBQYHCAk='));
  await assert.rejects(recoverVault(vault, 'not-a-key'));
  await assert.rejects(recoverVault(vault, 'F'.repeat(64)));
  await assert.rejects(recoverVault({ ...vault, recoveryWrap: vault.passwordWrap }, recoveryKey));
  await assert.rejects(
    recoverVault({ ...vault, recoveryWrap: 'v2.' + vault.recoveryWrap }, recoveryKey),
  );
  await assert.rejects(createVault('', salt));
  await assert.rejects(createVault(password, 'AA=='));
});

test('Hermes PBKDF2 fallback matches the platform implementation', async () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  const expected = await deriveKey(password, raw(salt));
  try {
    Object.defineProperty(globalThis, 'crypto', { configurable: true, value: undefined });
    const actual = await deriveKey(password, raw(salt));
    assert.deepEqual(actual, expected);
  } finally {
    Object.defineProperty(globalThis, 'crypto', descriptor);
  }
});

test('entry encryption uses fresh 12-byte IVs, authenticated context and 128-bit tags', async () => {
  const key = randomBytes(32).toString('base64');
  const body = new TextEncoder().encode(
    JSON.stringify({ content: '🌅 #晨光', diary_date: '2026-08-01' }),
  );
  const a = await encrypt(key, body, entry);
  const b = await encrypt(key, body, entry);
  assert.notEqual(a.iv, b.iv);
  assert.notEqual(a.encryptedPayload, b.encryptedPayload);
  assert.equal(raw(a.iv).length, 12);
  assert.equal(raw(a.encryptedPayload).length, body.length + 16);
  assert.deepEqual(await decrypt(key, a, entry), body);
  await assert.rejects(decrypt(key, a, entry + ':wrong-id'));
  await assert.rejects(decrypt(key, { ...a, iv: b.iv }, entry));
  await assert.rejects(decrypt(key, { ...a, iv: 'AA==' }, entry));
  await assert.rejects(encrypt(randomBytes(16).toString('base64'), body, entry));
  const sealed = raw(a.encryptedPayload);
  const decipher = createDecipheriv('aes-256-gcm', raw(key), raw(a.iv));
  decipher.setAAD(Buffer.from(entry));
  decipher.setAuthTag(sealed.subarray(-16));
  const plain = Buffer.concat([decipher.update(sealed.subarray(0, -16)), decipher.final()]);
  assert.deepEqual(plain, Buffer.from(body));
});

test('binary attachments can round-trip and reject a modified body or tag', async () => {
  const key = randomBytes(32).toString('base64');
  const data = new Uint8Array(randomBytes(256 * 1024 + 1));
  const aad = 'daymark:v1:media:photo';
  const { bytes, iv } = await encryptBytes(key, data, aad);
  assert.equal(bytes.length, data.length + 16);
  assert.deepEqual(await decryptBytes(key, bytes, iv, aad), data);
  for (const index of [0, bytes.length - 1]) {
    const changed = bytes.slice();
    changed[index] ^= 1;
    await assert.rejects(decryptBytes(key, changed, iv, aad));
  }
  await assert.rejects(decryptBytes(key, bytes, iv, entry));
});
