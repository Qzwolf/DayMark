// Explicit opt-in: runs on an isolated local DayMark test stack and creates a disposable user.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { authenticate, client } from '../src/sync/api.ts';
import { createVault, openVault, recoverVault } from '../src/crypto/index.ts';
import { entry, device, attach } from './sync-support.mjs';
import { createManager } from '../src/sync/session.ts';

const endpoint = process.env.DAYMARK_TEST_URL;
if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(endpoint ?? ''))
  throw Error('Set DAYMARK_TEST_URL to the isolated local test server origin');

test('two devices: authentication, E2EE, S3, conflicts, recovery, paged pull, delete and refresh', async () => {
  const email = randomUUID() + '@example.invalid';
  const login = randomUUID(),
    password = randomUUID();
  const tokens = await authenticate(endpoint, email, login, true);
  const left = client(endpoint, tokens, async () => {});
  const vault = await createVault(password, tokens.kdfSalt);
  assert.equal(await left.vault(), null);
  await left.createVault(vault.vault);
  await assert.rejects(() => left.createVault(vault.vault), { status: 409 });
  const again = await authenticate(endpoint, email, login, false);
  let refreshed = false;
  const right = client(endpoint, { ...again, accessToken: 'expired' }, async () => {
    refreshed = true;
  });
  const wrapped = await right.vault();
  assert.ok(refreshed);
  await assert.rejects(() => openVault(wrapped, 'wrong password', again.kdfSalt));
  const key = await recoverVault(wrapped, vault.recoveryKey);
  assert.ok(key === vault.key && (await openVault(wrapped, password, again.kdfSalt)).key === key);

  const a = device(),
    b = device();
  const draft = entry('私人测试 #摄影');
  const original = await attach(a, draft);
  a.dao.save(draft);
  await a.sync(left, key);
  const remote = (await right.pull('0')).changes[0];
  assert.equal(Buffer.from(remote.iv, 'base64').length, 12);
  assert.equal(JSON.stringify(remote).includes(draft.content), false);
  const media = a.dao.all()[0].media[0];
  assert.equal(media.upload_status, 'UPLOADED');
  const ciphertext = await right.download(media.remote_id);
  assert.equal(ciphertext.length, original.length + 16);
  assert.notDeepEqual(ciphertext.slice(0, original.length), original);
  await b.sync(right, key);
  assert.equal(b.dao.byTag('摄影', 2024)[0].content, draft.content);
  assert.deepEqual(await b.io.read(b.dao.all()[0].media[0]), original);
  assert.equal(b.dao.onThisDay(2, 29)[0].location, '树林');
  a.dao.save({ ...a.dao.all()[0], content: 'A #旅行' });
  b.dao.save({ ...b.dao.all()[0], content: 'B #餐厅' });
  await a.sync(left, key);
  assert.equal((await b.sync(right, key)).conflicts, 1);
  await a.sync(left, key);
  assert.equal(a.dao.all().length, 2);
  assert.equal(a.dao.byTag('餐厅')[0].content, '[同步冲突] B #餐厅');
  assert.equal(b.dao.byTag('旅行')[0].content, 'A #旅行');
  assert.deepEqual(await a.io.read(a.dao.byTag('餐厅')[0].media[0]), original);
  a.dao.remove(draft.id);
  for (let n = 0; n < 54; n++) a.dao.save(entry('记录 ' + n + ' #分页'));
  await a.sync(left, key);
  await b.sync(right, key);
  assert.equal(b.dao.byTag('分页').length, 54);
  assert.equal(b.dao.byTag('旅行').length, 0);
  assert.equal(b.dao.sync.get(draft.id).is_deleted, 1);
  assert.equal(b.dao.sync.pending(), false);
  assert.equal(a.dao.sync.cursor(), b.dao.sync.cursor());
  const isolated = client(
    endpoint,
    await authenticate(endpoint, randomUUID() + '@example.invalid', randomUUID(), true),
    async () => {},
  );
  assert.equal((await isolated.pull('0')).changes.length, 0);
  assert.equal(await isolated.vault(), null);
  await assert.rejects(() => isolated.download(a.dao.byTag('餐厅')[0].media[0].remote_id), {
    status: 404,
  });
});

test('setup gates sync, pins each profile, resumes from secure storage and supports recovery', async () => {
  const email = randomUUID() + '@example.invalid';
  const login = randomUUID(),
    password = randomUUID();
  const a = device(),
    b = device(),
    vaults = new Map();
  let state;
  const open = (d, storage) =>
    createManager(
      d.dao,
      endpoint,
      {
        get: async (id) => storage.get(id) ?? null,
        set: async (id, v) => {
          storage.set(id, v);
        },
        clear: async (id) => {
          storage.delete(id);
        },
      },
      d.io,
      (s) => {
        state = s;
      },
      () => {},
    );
  const manager = open(a, vaults);
  const draft = entry('从本机开始 #咖啡');
  a.dao.save(draft);
  await manager.retry();
  assert.equal(manager.initial.enabled, false);
  assert.equal(await manager.login(email, login, true), false);
  await assert.rejects(() => manager.prepare(login));
  const recovery = await manager.prepare(password);
  assert.equal(vaults.size, 0);
  assert.equal(a.dao.sync.pref('cloud_binding'), undefined);
  await manager.confirm();
  await Promise.all([manager.retry(), manager.retry(), manager.retry()]);
  assert.equal(state.status, 'synced');
  assert.equal(vaults.size, 1);
  const record = [...vaults.values()][0];
  assert.ok(JSON.parse(record).passwordKey);
  for (const secret of [password, login, recovery]) assert.equal(record.includes(secret), false);
  const relaunched = open(a, vaults);
  assert.ok(relaunched.initial.enabled);
  a.dao.save({ ...draft, content: '跨设备 #咖啡' });
  await relaunched.retry();
  await relaunched.pause();
  assert.equal(vaults.size, 0);
  assert.equal(state.enabled, false);
  await assert.rejects(() => relaunched.login('other@example.invalid', login, false));
  assert.equal(await relaunched.login(email, login, false), true);
  await assert.rejects(() => relaunched.unlock('wrong master password', false));
  assert.equal(vaults.size, 0);
  await relaunched.unlock(password, false);
  await relaunched.retry();
  const restored = open(b, new Map());
  assert.equal(await restored.login(email, login, false), true);
  await restored.unlock(recovery, true);
  await restored.retry();
  assert.equal(b.dao.byTag('咖啡')[0].content, '跨设备 #咖啡');
});
