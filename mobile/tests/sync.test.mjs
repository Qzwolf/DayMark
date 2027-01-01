import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { device, entry, attach } from './sync-support.mjs';
import { IntegrityError } from '../src/sync/engine.ts';
import { schema } from '../src/db/schema.ts';

test('an existing offline database upgrades without losing entries, tags, photos or lock', () => {
  const { dao, db } = device((database) => {
    database.exec(schema);
    database.exec(`
      INSERT INTO local_diaries(id,content,diary_date,diary_year,diary_month,diary_day,
        diary_time,created_at,updated_at) VALUES('a','#记录','2024-01-01',2024,1,1,'11:00','t','t');
      INSERT INTO local_diary_tags VALUES('a','记录');
      INSERT INTO local_media VALUES('p','a','p.webp',NULL,'digest','PENDING');
      INSERT INTO preferences VALUES('lock','1');`);
  });
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 2);
  assert.equal(dao.byTag('记录')[0].media[0].local_path, 'p.webp');
  assert.equal(dao.sync.dirty()[0].local_revision, 1);
  assert.equal(dao.sync.cursor(), '0');
  assert.equal(dao.locked(), true);
});

const key = randomBytes(32).toString('base64');
function cloud() {
  const rows = new Map();
  let version = 0;
  return {
    rows,
    async push(batch) {
      const conflicts = [];
      version++;
      for (const { id, baseVersion, ...box } of batch) {
        if (rows.get(id)?.syncVersion > baseVersion) conflicts.push(id);
        else rows.set(id, { ...box, id, syncVersion: version });
      }
      return { newVersion: version, conflicts };
    },
    async pull(cursor) {
      return {
        changes: [...rows.values()]
          .filter((r) => r.syncVersion > Number(cursor))
          .sort((a, b) => a.syncVersion - b.syncVersion),
        hasMore: false,
        nextCursor: String(version),
      };
    },
  };
}

test('missing push response + another edit resolves the receipt without duplicating the original', async () => {
  const api = cloud(),
    a = device();
  const d = entry();
  a.dao.save(d);
  await assert.rejects(
    a.sync(
      {
        ...api,
        push: async (batch) => {
          await api.push(batch);
          throw Error('response lost');
        },
      },
      key,
    ),
  );
  assert.equal(a.dao.sync.pending(), true);
  assert.equal(a.dao.sync.cursor(), '0');
  a.dao.save({ ...d, content: '重新编辑 #新的' });
  assert.equal((await a.sync(api, key)).conflicts, 0);
  assert.equal(a.dao.all().length, 1);
  assert.equal(a.dao.sync.get(d.id).base_version, 2);
  assert.equal(a.dao.sync.hasAttempts(), false);
  const b = device();
  await b.sync(api, key);
  assert.equal(b.dao.byTag('新的').length, 1);
});

test('a save during push stays dirty until acknowledged at a later version', async () => {
  const api = cloud(),
    a = device();
  const d = entry();
  a.dao.save(d);
  let count = 0;
  await a.sync(
    {
      ...api,
      push: async (batch) => {
        if (++count === 1) a.dao.save({ ...d, content: '本地第二次修改' });
        else assert.equal(batch[0].baseVersion, 1);
        return api.push(batch);
      },
    },
    key,
  );
  assert.equal(count, 2);
  assert.equal(a.dao.all()[0].content, '本地第二次修改');
  assert.equal(a.dao.sync.pending(), false);
});

test('an edit during pull is preserved separately, including an editor opened before the update', async () => {
  const api = cloud(),
    a = device(),
    b = device();
  const d = entry();
  a.dao.save(d);
  await a.sync(api, key);
  await b.sync(api, key);
  const before = b.dao.all()[0];
  a.dao.save({ ...d, content: '远端 #甲' });
  await a.sync(api, key);
  let once = false;
  await b.sync(
    {
      ...api,
      pull: async (cursor) => {
        if (!once) {
          once = true;
          b.dao.save({ ...d, content: '本地 #乙' });
        }
        return api.pull(cursor);
      },
    },
    key,
  );
  assert.equal(b.dao.byTag('乙')[0].content, '[同步冲突] 本地 #乙');
  assert.equal(b.dao.byTag('甲')[0].id, d.id);
  assert.equal(b.dao.save({ ...before, content: '未保存的 #丙' }, before.local_revision), true);
  assert.equal(b.dao.byTag('丙')[0].content, '[同步冲突] 未保存的 #丙');
  assert.throws(() => b.dao.remove(d.id, before.local_revision));
  assert.equal(b.dao.all().length, 3);
});

test('remote delete cannot silently discard a dirty body', async () => {
  const api = cloud(),
    a = device(),
    b = device(),
    d = entry();
  a.dao.save(d);
  await a.sync(api, key);
  await b.sync(api, key);
  a.dao.remove(d.id);
  b.dao.save({ ...d, content: '最后的 #修改' });
  await a.sync(api, key);
  await b.sync(api, key);
  assert.equal(b.dao.sync.get(d.id).is_deleted, 1);
  assert.equal(b.dao.all()[0].content, '[同步冲突] 最后的 #修改');
  assert.equal(b.dao.byTag('散步').length, 0);
});

test('bad GCM tag or forged deletion cannot advance cursor or apply part of a page', async () => {
  const api = cloud(),
    a = device(),
    b = device();
  a.dao.save(entry('first'));
  a.dao.save(entry('second'));
  await a.sync(api, key);
  const last = [...api.rows.values()].at(-1);
  last.isDeleted = true;
  await assert.rejects(b.sync(api, key), IntegrityError);
  assert.equal(b.dao.sync.cursor(), '0');
  assert.equal(b.dao.all().length, 0);
  last.isDeleted = false;
  last.iv = (last.iv[0] === 'A' ? 'B' : 'A') + last.iv.slice(1);
  await assert.rejects(b.sync(api, key), IntegrityError);
  assert.equal(b.dao.sync.cursor(), '0');
});

test('a failed attachment PUT stays pending, never publishes a broken photo or plaintext', async () => {
  const api = cloud(),
    a = device(),
    b = device(),
    d = entry('');
  const original = await attach(a, d);
  a.dao.save(d);
  await assert.rejects(
    a.sync(
      {
        ...api,
        upload: async () => {
          throw Error('offline');
        },
      },
      key,
    ),
  );
  assert.equal(a.dao.sync.pending(), true);
  assert.equal(a.dao.all()[0].media[0].upload_status, 'PENDING');
  await b.sync(api, key);
  assert.equal(b.dao.all().length, 0);
  let data;
  await a.sync(
    {
      ...api,
      upload: async (id, iv, bytes) => {
        assert.equal(id, d.id);
        assert.equal(bytes.length, original.length + 16);
        data = bytes;
        return { id: crypto.randomUUID(), ossKey: 'opaque' };
      },
    },
    key,
  );
  await assert.rejects(
    b.sync({ ...api, download: async () => new Uint8Array(data.length) }, key),
    IntegrityError,
  );
  assert.equal(b.dao.sync.cursor(), '1');
  b.db.exec(
    `CREATE TRIGGER fail_media BEFORE INSERT ON local_media BEGIN SELECT RAISE(ABORT,'storage full'); END;`,
  );
  await assert.rejects(b.sync({ ...api, download: async () => data }, key));
  assert.equal(b.disk.size, 0);
  assert.equal(b.dao.sync.cursor(), '1');
  b.db.exec('DROP TRIGGER fail_media');
  await b.sync({ ...api, download: async () => data }, key);
  assert.deepEqual(await b.io.read(b.dao.all()[0].media[0]), original);
});

test('sync uses the opaque intra-batch cursor, and SQLite abort rolls back rows with cursor', async () => {
  const api = cloud(),
    a = device(),
    b = device();
  a.dao.save(entry('first'));
  a.dao.save(entry('second'));
  await a.sync(api, key);
  const rows = [...api.rows.values()];
  const partial = '1:' + rows[0].id;
  const paged = {
    ...api,
    pull: async (c) =>
      c === '0'
        ? { changes: [rows[0]], nextCursor: partial, hasMore: true }
        : (assert.equal(c, partial), { changes: [rows[1]], nextCursor: '1', hasMore: false }),
  };
  b.db.exec(`CREATE TRIGGER fail_cursor BEFORE INSERT ON preferences
    WHEN NEW.name='last_sync_cursor' BEGIN SELECT RAISE(ABORT,'storage failure'); END;`);
  await assert.rejects(b.sync(paged, key));
  assert.equal(b.dao.sync.cursor(), '0');
  assert.equal(b.dao.all().length, 0);
  b.db.exec('DROP TRIGGER fail_cursor');
  await b.sync(paged, key);
  assert.equal(b.dao.all().length, 2);
  assert.equal(b.dao.sync.cursor(), '1');
});
