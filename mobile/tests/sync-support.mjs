import { DatabaseSync } from 'node:sqlite';
import { createDao } from '../src/db/dao.ts';
import { randomUUID, createHash } from 'node:crypto';
import { synchronize } from '../src/sync/engine.ts';

export function device(beforeMigration) {
  const db = new DatabaseSync(':memory:');
  beforeMigration?.(db);
  const dao = createDao({
    execSync: (sql) => db.exec(sql),
    runSync: (sql, ...params) => db.prepare(sql).run(...params),
    getAllSync: (sql, ...params) => db.prepare(sql).all(...params),
    withTransactionSync(task) {
      db.exec('BEGIN');
      try {
        task();
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
  });
  const disk = new Map();
  const io = {
    discard: (path) => disk.delete(path),
    async read(m) {
      if (!disk.has(m.local_path)) throw Error('missing file');
      return disk.get(m.local_path);
    },
    async store(bytes) {
      const path = randomUUID() + '.webp';
      disk.set(path, bytes);
      return path;
    },
  };
  return { db, dao, disk, io, sync: (api, key) => synchronize(dao, api, key, io) };
}

export function entry(content = '晴天 #散步') {
  return {
    id: randomUUID(),
    content,
    diary_date: '2024-02-29',
    diary_time: '08:30',
    location: '树林',
    weather: '晴',
    media: [],
  };
}

export async function attach(device, draft) {
  const bytes = Uint8Array.from([82, 73, 70, 70, 0, 255, 1, 2, 87, 69, 66, 80, 128]);
  draft.media.push({
    id: randomUUID(),
    local_path: await device.io.store(bytes),
    file_hash: createHash('sha256').update(bytes).digest('hex'),
    oss_key: null,
    upload_status: 'PENDING',
  });
  return bytes;
}
