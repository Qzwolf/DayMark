import test from 'node:test';
import assert from 'node:assert/strict';
import { dayChanges, insertRow, loadDay } from '../src/dayDrafts.ts';
import { attach, device, entry } from './sync-support.mjs';

const day = '2024-02-29';
const now = new Date(2027, 0, 1, 8, 30);
function journal() {
  const phone = device();
  phone.dao.save({ ...entry('日出'), id: 'a' });
  phone.dao.save({ ...entry('日落'), id: 'b', diary_time: '18:15' });
  return phone;
}

test('opens only the selected date and inserts same-minute drafts in order', () => {
  const { dao } = journal();
  dao.save({ ...entry(), diary_date: '2020-02-29' });
  dao.save({ ...entry(), diary_date: '2024-02-28' });
  dao.save({ ...entry(), id: 'deleted' });
  dao.remove('deleted');
  const rows = loadDay(dao, day);
  const next = insertRow(insertRow(rows, day, 'c', now), day, 'd', now);
  assert.deepEqual(
    rows.map((r) => r.id),
    ['a', 'b'],
  );
  assert.deepEqual(
    next.map((r) => r.id),
    ['a', 'c', 'd', 'b'],
  );
  assert.equal(next[2].diary_date, day);
  assert.equal(next[2].diary_time, '08:30');
});

test('skips untouched rows and blank additions but never silently clears a saved entry', () => {
  const { dao } = journal();
  const rows = insertRow(loadDay(dao, day), day, 'new', now);
  rows[1].content = '  \n';
  assert.deepEqual(dayChanges(rows).changes, []);
  rows[0].content = '日出 #早安';
  const { changes } = dayChanges(rows);
  assert.equal(changes.length, 1);
  assert.equal(changes[0].draft.id, 'a');
  assert.equal(changes[0].expectedRevision, rows[0].original.local_revision);
  rows[2].content = ' ';
  const invalid = dayChanges(rows);
  assert.equal(invalid.problem.id, 'b');
  assert.deepEqual(invalid.changes, []);
});

test('pending tags stay with their rows and an invalid tag blocks the whole save', () => {
  const { dao } = journal();
  const rows = loadDay(dao, day);
  rows[0].tagInput = '美景';
  rows[1].tagInput = '两个 标签';
  const invalid = dayChanges(rows);
  assert.equal(invalid.problem.id, 'b');
  assert.deepEqual(invalid.changes, []);
  rows[1].tagInput = '＃晚霞';
  dao.saveChanges(dayChanges(rows).changes);
  assert.equal(rows[0].content, '日出');
  assert.deepEqual(
    dao.byTag('美景').map((r) => r.id),
    ['a'],
  );
  assert.deepEqual(
    dao.byTag('晚霞').map((r) => r.id),
    ['b'],
  );
});

test('photo-only additions, moves, deletion and undo affect only the intended row', async () => {
  const phone = journal();
  const { dao } = phone;
  const [a, photo, b] = insertRow(loadDay(dao, day), day, 'photo', now);
  await attach(phone, photo);
  a.diary_date = '2024-03-01';
  b.removed = true;
  assert.deepEqual(dayChanges([b]).changes, [
    { removeId: b.id, expectedRevision: b.original.local_revision },
  ]);
  b.removed = false;
  assert.deepEqual(dayChanges([b, { ...photo, removed: true }]).changes, []);
  dao.saveChanges(dayChanges([a, photo, b]).changes);
  assert.equal(dao.sync.get('a').diary_date, '2024-03-01');
  assert.deepEqual(dao.sync.get('b'), b.original);
  const [saved] = loadDay(dao, day);
  assert.equal(saved.media[0].id, photo.media[0].id);
  assert.equal(dayChanges([{ ...saved, media: [] }]).problem.id, 'photo');
  const replaced = { ...saved, media: [] };
  await attach(phone, replaced);
  dao.saveChanges(dayChanges([replaced]).changes);
  assert.equal(dao.sync.get('photo').media[0].id, replaced.media[0].id);
  assert.equal(dao.referenced(saved.media[0].local_path), false);
});
