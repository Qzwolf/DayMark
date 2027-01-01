import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createDao, DeleteConflict } from '../src/db/dao.ts';
import { tagsOf, inlineTags, appendTag, tagName } from '../src/tags.ts';
import { markdown } from '../src/markdown.ts';
import { ordinal, shift, monthGrid } from '../src/dates.ts';

function setup(db = new DatabaseSync(':memory:')) {
  const dao = createDao({
    execSync: (sql) => db.exec(sql),
    runSync: (sql, ...args) => db.prepare(sql).run(...args),
    getAllSync: (sql, ...args) => db.prepare(sql).all(...args),
    withTransactionSync(fn) {
      db.exec('BEGIN');
      try {
        fn();
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },
  });
  return { db, dao };
}
const draft = {
  id: 'a',
  content: '早餐 #美食 #美食 #Book_1',
  diary_date: '2026-01-01',
  diary_time: '09:20',
  weather: null,
  location: null,
  media: [],
};
const photo = {
  id: 'p',
  local_path: 'p.webp',
  oss_key: null,
  file_hash: 'hash',
  upload_status: 'PENDING',
};

test('saving #美食 alone immediately creates a navigable column that survives reopening', () => {
  const { db, dao } = setup();
  dao.save({ ...draft, content: '#美食' });
  assert.equal(dao.tagCount('a'), 1);
  assert.equal(dao.tags()[0].name, '美食');
  assert.equal(dao.byTag(dao.tags()[0].name)[0].content, '#美食');
  const reopened = setup(db).dao;
  assert.equal(reopened.tags()[0].count, 1);
  reopened.save({ ...draft, id: 'b', content: '午餐 ＃美食 # 美食 #美食#' });
  assert.equal(reopened.tags().length, 1);
  assert.equal(reopened.tags()[0].count, 2);
  assert.equal(reopened.byTag('美食', 2026).length, 2);
});

test('upgrading a missing or stale tag index recovers old diaries without modifying them', () => {
  const { db, dao } = setup();
  for (let i = 0; i < 103; i++)
    dao.save({ ...draft, id: String(i), content: i === 0 ? '#美食' : '火锅 ＃ 美食。' });
  dao.remove('1');
  db.exec(
    "DELETE FROM local_diary_tags; INSERT INTO local_diary_tags VALUES ('0','错栏');" +
      "DELETE FROM preferences WHERE name='tag_index_version';" +
      "UPDATE local_diaries SET base_version=21, sync_status='SYNCED'",
  );
  const before = dao.all();
  const upgraded = setup(db).dao;
  assert.equal(upgraded.tags().length, 1);
  assert.equal(upgraded.byTag('美食').length, 102);
  assert.equal(upgraded.tagCount('1'), 0);
  assert.deepEqual(upgraded.all(), before);
  assert.equal(upgraded.sync.dirty().length, 0);
  db.exec('DELETE FROM local_diary_tags');
  upgraded.rebuildTags();
  assert.equal(upgraded.tags()[0].count, 102);
  assert.equal(upgraded.byTag('错栏').length, 0);
});

test('highlights, input methods and quick tag selection share one parser', () => {
  const s = '🍚＃　美食# 今天 #旅行#摄影，#\u200b美食。#️⃣书账\n#\n普通文字';
  assert.deepEqual(tagsOf(s), ['美食', '旅行', '摄影', '书账']);
  assert.deepEqual(
    inlineTags(s).map((t) => s.slice(t.start, t.end)),
    ['＃　美食#', '#旅行', '#摄影', '#\u200b美食', '#️⃣书账'],
  );
  assert.deepEqual(tagsOf('正常文字 # # ！'), []);
  assert.equal(tagName('＃ 美食#'), '美食');
  assert.equal(tagName('美食'), '美食');
  assert.equal(tagName('美食 #旅行'), undefined);
  assert.equal(appendTag('早饭', '美食'), '早饭 #美食 ');
  assert.equal(appendTag('早饭 ＃美食', '美食'), '早饭 ＃美食');
  assert.deepEqual(tagsOf(appendTag('', '美食') + '今天吃火锅'), ['美食']);
});

test('edit moves dates, replaces tags, preserves creation and base version', () => {
  const { db, dao } = setup();
  dao.save(draft);
  assert.deepEqual(
    dao.tags().map((t) => t.count),
    [1, 1],
  );
  const created = dao.all()[0].created_at;
  db.exec("UPDATE local_diaries SET base_version=7,sync_status='SYNCED'");
  dao.save({ ...draft, content: 'New #书账', diary_date: '2024-02-29' });
  assert.deepEqual(dao.days(2026, 1), []);
  assert.deepEqual(dao.days(2024, 2), [29]);
  assert.equal(dao.byTag('美食').length, 0);
  const row = dao.byTag('书账', 2024)[0];
  assert.equal(row.created_at, created);
  assert.equal(row.base_version, 7);
  assert.equal(row.sync_status, 'DIRTY');
  assert.throws(() => dao.save({ ...draft, diary_date: '2025-02-29' }));
});
test('anniversary order, year filter, literal search and tombstones', () => {
  const { dao, db } = setup();
  dao.save(draft);
  dao.save({ ...draft, id: 'b', diary_date: '2023-01-01' });
  dao.save({ ...draft, id: 'c', diary_time: '08:00', content: '100% #美食' });
  assert.deepEqual(
    dao.onThisDay(1, 1).map((d) => d.id),
    ['c', 'a', 'b'],
  );
  assert.equal(dao.onThisDay(1, 1, 2023).length, 1);
  assert.equal(dao.search('%').length, 1);
  assert.equal(dao.search('book').length, 2);
  assert.equal(dao.byTag('美食', 2026).length, 2);
  assert.equal(dao.months()[0].count, 2);
  dao.remove('b');
  assert.equal(dao.tags().find((t) => t.name === '美食').count, 2);
  assert.deepEqual(dao.days(2023, 1), []);
  assert.equal(dao.months().length, 1);
  assert.equal(db.prepare("SELECT is_deleted FROM local_diaries WHERE id='b'").get().is_deleted, 1);
});
test('media constraint failure rolls back entry and tags', () => {
  const { dao } = setup();
  dao.save({ ...draft, media: [photo] });
  assert.throws(() => dao.save({ ...draft, content: '#新', media: [photo, photo] }));
  assert.equal(dao.byTag('美食')[0].media.length, 1);
  assert.equal(dao.all()[0].content, draft.content);
});
test('export keeps both years and relative WebP links', () => {
  const { dao } = setup();
  dao.save(draft);
  dao.save({
    ...draft,
    id: 'b',
    diary_date: '2024-01-01',
    media: [
      { id: 'x', local_path: 'x.webp', oss_key: null, file_hash: 'x', upload_status: 'PENDING' },
    ],
  });
  assert.equal(markdown(dao.all(), 'YYYY-MM-DD').size, 2);
  const text = markdown(dao.all(), 'MM-DD').get('01-01.md');
  for (const part of ['2026-01-01', '2024-01-01', 'media/x.webp', '09:20'])
    assert.ok(text.includes(part));
});
test('calendar leap year, month rollover, preference', () => {
  assert.equal(ordinal('2024-12-31'), 366);
  assert.equal(shift('2024-01-31', 0, 1), '2024-02-01');
  assert.equal(shift('2024-03-01', -1), '2024-02-29');
  assert.ok(monthGrid('2024-02-01').includes('2024-02-29'));
  const { dao } = setup();
  assert.equal(dao.locked(), false);
  dao.setLocked(true);
  assert.equal(dao.locked(), true);
});

test('one day accepts edits, a move, a deletion and a new entry without rewriting other rows', () => {
  const { db, dao } = setup();
  dao.save(draft);
  dao.save({ ...draft, id: 'b', content: '同一分钟 #补记' });
  dao.save({ ...draft, id: 'c', diary_time: '12:30', content: '#午餐' });
  dao.save({ ...draft, id: 'd', diary_time: '19:30', content: '#晚餐' });
  dao.save({ ...draft, id: 'past', diary_date: '2025-01-01' });
  db.exec("UPDATE local_diaries SET base_version=5, sync_status='SYNCED'");
  const [a, b, c, d] = dao.onThisDay(1, 1, 2026);
  const past = dao.sync.get('past');
  const conflicts = dao.saveChanges([
    { draft: { ...a, content: '#早饭' }, expectedRevision: a.local_revision },
    { draft: { ...b, diary_date: '2025-12-31' }, expectedRevision: b.local_revision },
    { removeId: c.id, expectedRevision: c.local_revision },
    { draft: { ...draft, id: 'new', diary_time: '10:00', content: '#散步' } },
  ]);
  assert.equal(conflicts, 0);
  const day = dao.onThisDay(1, 1, 2026);
  assert.deepEqual(
    day.map((r) => r.id),
    ['a', 'new', 'd'],
  );
  assert.equal(day[0].created_at, a.created_at);
  assert.equal(day[0].base_version, 5);
  assert.equal(day[0].local_revision, a.local_revision + 1);
  assert.equal(dao.byTag('早饭')[0].id, 'a');
  assert.equal(dao.byTag('补记')[0].diary_date, '2025-12-31');
  assert.equal(dao.byTag('午餐').length, 0);
  assert.equal(dao.sync.get('c').is_deleted, 1);
  assert.deepEqual(day[2], d);
  assert.deepEqual(dao.sync.get('past'), past);
});

test('stale edits fork independently while other day changes still save', () => {
  const { dao } = setup();
  dao.save(draft);
  dao.save({ ...draft, id: 'b', diary_time: '15:00' });
  const [a, b] = dao.all();
  dao.save({ ...a, content: '远端新版' });
  dao.remove('b');
  const conflicts = dao.saveChanges([
    { draft: { ...a, content: '#早' }, expectedRevision: a.local_revision },
    { draft: { ...b, content: '#午' }, expectedRevision: b.local_revision },
    { draft: { ...draft, id: 'c', content: '#晚' } },
  ]);
  assert.equal(conflicts, 2);
  assert.equal(dao.sync.get('a').content, '远端新版');
  assert.equal(dao.sync.get('b').is_deleted, 1);
  assert.equal(dao.byTag('早')[0].content, '[同步冲突] #早');
  assert.equal(dao.byTag('午')[0].content, '[同步冲突] #午');
  assert.equal(dao.byTag('晚')[0].id, 'c');
});

test('a stale deletion identifies its row and rolls back prior edits and conflict copies', () => {
  const { dao } = setup();
  dao.save(draft);
  dao.save({ ...draft, id: 'b', content: '#旧' });
  const b = dao.sync.get('b');
  dao.save({ ...b, content: '#新版' });
  dao.save({ ...draft, id: 'c', content: '#原文' });
  dao.save({ ...draft, id: 'c', content: '#远端' });
  const before = dao.all();
  assert.throws(
    () =>
      dao.saveChanges([
        { draft: { ...draft, content: '#早餐' }, expectedRevision: 1 },
        { draft: { ...draft, id: 'c', content: '#新增' }, expectedRevision: 1 },
        { removeId: 'b', expectedRevision: b.local_revision },
      ]),
    (error) => error instanceof DeleteConflict && error.id === 'b',
  );
  assert.deepEqual(dao.all(), before);
  assert.equal(dao.byTag('早餐').length, 0);
  assert.equal(dao.byTag('新版')[0].id, 'b');
});

test('an attachment error rolls back the entire day including deletes and tags', () => {
  const { dao } = setup();
  dao.save(draft);
  dao.save({ ...draft, id: 'b', content: '#午餐', media: [photo] });
  const before = dao.all();
  assert.throws(
    () =>
      dao.saveChanges([
        { removeId: 'a', expectedRevision: 1 },
        {
          draft: { ...draft, id: 'b', content: '#修改', media: [photo, photo] },
          expectedRevision: 1,
        },
      ]),
    /UNIQUE constraint failed: local_media.id/,
  );
  assert.deepEqual(dao.all(), before);
  assert.equal(dao.byTag('美食')[0].id, 'a');
  assert.equal(dao.byTag('午餐')[0].id, 'b');
});

test('saving an open draft retains photos uploaded during editing', () => {
  const { dao } = setup();
  dao.save({ ...draft, media: [photo] });
  const before = dao.all()[0];
  const uploaded = {
    ...photo,
    upload_status: 'UPLOADED',
    remote_id: 'r',
    file_iv: 'iv',
    oss_key: 'key',
  };
  assert.equal(dao.sync.uploaded(before, uploaded), true);
  dao.saveChanges([
    { draft: { ...before, content: '#照片' }, expectedRevision: before.local_revision },
  ]);
  assert.deepEqual(dao.all()[0].media, [uploaded]);
  assert.equal(before.media[0].upload_status, 'PENDING');
});
