import { dateKey, parseDate } from '../dates.ts';
import { tagsOf } from '../tags.ts';
import { schema, syncMigration } from './schema.ts';
import { syncStore } from './syncStore.ts';

type Param = string | number | null;
export interface Store {
  execSync(sql: string): void;
  runSync(sql: string, ...args: Param[]): { changes: number };
  getAllSync<T>(sql: string, ...args: Param[]): T[];
  withTransactionSync(task: () => void): void;
}

export type Media = {
  id: string;
  local_path: string;
  oss_key: string | null;
  file_hash: string;
  upload_status: 'PENDING' | 'UPLOADED';
  remote_id?: string | null;
  file_iv?: string | null;
};
export type Draft = {
  id: string;
  content: string;
  diary_date: string;
  diary_time: string;
  weather: string | null;
  location: string | null;
  media: Media[];
};
export type Entry = Draft & {
  diary_year: number;
  diary_month: number;
  diary_day: number;
  created_at: string;
  updated_at: string;
  is_deleted: 0 | 1;
  base_version: number;
  sync_status: 'SYNCED' | 'DIRTY';
  local_revision: number;
};
export type DiaryChange =
  | { draft: Draft; expectedRevision?: number }
  | { removeId: string; expectedRevision: number };

export class DeleteConflict extends Error {
  readonly id: string;
  constructor(id: string) {
    super('Entry has changed');
    this.id = id;
  }
}

export function createDao(db: Store, uuid = () => globalThis.crypto.randomUUID() as string) {
  db.execSync('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL;');
  const version = db.getAllSync<{ user_version: number }>('PRAGMA user_version')[0]?.user_version;
  if (version === 0) db.withTransactionSync(() => db.execSync(schema));
  if (version === 0 || version === 1) db.withTransactionSync(() => db.execSync(syncMigration));
  else if (version !== 2) throw new Error('Unsupported database version');

  function query(where: string, ...params: Param[]): Entry[] {
    // One joined query also returns entries without attachments.
    const rows = db.getAllSync<
      Omit<Entry, 'media'> & Omit<Media, 'id'> & { media_id: string | null }
    >(
      `SELECT d.*, m.id AS media_id, m.local_path, m.oss_key, m.file_hash, m.upload_status, m.remote_id, m.file_iv
       FROM local_diaries d LEFT JOIN local_media m ON m.diary_id=d.id
       WHERE ${where}
       ORDER BY d.diary_date DESC, d.diary_time ASC, d.created_at, d.id, m.rowid`,
      ...params,
    );
    const map = new Map<string, Entry>();
    for (const {
      media_id,
      local_path,
      oss_key,
      file_hash,
      upload_status,
      remote_id,
      file_iv,
      ...row
    } of rows) {
      const item: Entry = map.get(row.id) ?? { ...row, media: [] };
      if (media_id)
        item.media.push({
          id: media_id,
          local_path,
          oss_key,
          file_hash,
          upload_status,
          remote_id,
          file_iv,
        });
      map.set(row.id, item);
    }
    return [...map.values()];
  }

  function entries(where = '1', ...params: Param[]) {
    return query('d.is_deleted=0 AND ' + where, ...params);
  }

  function indexTags(id: string, content: string) {
    for (const tag of tagsOf(content))
      db.runSync('INSERT INTO local_diary_tags(diary_id,tag_name) VALUES (?,?)', id, tag);
  }

  // Callers own the transaction so remote rows, tags and cursor commit together.
  function write(d: Draft, remote = false) {
    const day = parseDate(d.diary_date);
    if (
      dateKey(day) !== d.diary_date ||
      !/^([01]\d|2[0-3]):[0-5]\d$/.test(d.diary_time) ||
      (!d.content.trim() && !d.media.length)
    )
      throw new Error('Invalid entry');
    const now = new Date().toISOString();
    const result = db.runSync(
      `INSERT INTO local_diaries
        (id,content,weather,location,diary_date,diary_year,diary_month,diary_day,diary_time,created_at,updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET content=excluded.content, weather=excluded.weather,
        location=excluded.location, diary_date=excluded.diary_date, diary_year=excluded.diary_year,
        diary_month=excluded.diary_month, diary_day=excluded.diary_day, diary_time=excluded.diary_time,
        updated_at=excluded.updated_at, sync_status='DIRTY', local_revision=local_revision+1,
        is_deleted=0 WHERE is_deleted=0 OR ?=1`,
      d.id,
      d.content,
      d.weather,
      d.location,
      d.diary_date,
      day.getFullYear(),
      day.getMonth() + 1,
      day.getDate(),
      d.diary_time,
      now,
      now,
      Number(remote),
    );
    if (!result.changes) throw new Error('Deleted entry');
    db.runSync('DELETE FROM local_diary_tags WHERE diary_id=?', d.id);
    indexTags(d.id, d.content);
    db.runSync('DELETE FROM local_media WHERE diary_id=?', d.id);
    for (const m of d.media)
      db.runSync(
        'INSERT INTO local_media(id,diary_id,local_path,oss_key,file_hash,upload_status,remote_id,file_iv) VALUES (?,?,?,?,?,?,?,?)',
        m.id,
        d.id,
        m.local_path,
        m.oss_key,
        m.file_hash,
        m.upload_status,
        m.remote_id ?? null,
        m.file_iv ?? null,
      );
  }

  const sync = syncStore(db, query, write, uuid);

  function markDeleted(id: string, expectedRevision?: number) {
    const result = db.runSync(
      `UPDATE local_diaries SET is_deleted=1, sync_status='DIRTY', local_revision=local_revision+1,
       updated_at=? WHERE id=? AND (? IS NULL OR local_revision=?)`,
      new Date().toISOString(),
      id,
      expectedRevision ?? null,
      expectedRevision ?? null,
    );
    if (expectedRevision !== undefined && !result.changes) throw new DeleteConflict(id);
    db.runSync('DELETE FROM local_diary_tags WHERE diary_id=?', id);
  }

  function saveChanges(changes: DiaryChange[]): number {
    let conflicts = 0;
    db.withTransactionSync(() => {
      for (const change of changes) {
        if ('removeId' in change) {
          markDeleted(change.removeId, change.expectedRevision);
          continue;
        }
        const { draft, expectedRevision } = change;
        const current =
          expectedRevision !== undefined || draft.media.length ? sync.get(draft.id) : undefined;
        if (expectedRevision !== undefined && current?.local_revision !== expectedRevision) {
          sync.fork(draft);
          conflicts++;
          continue;
        }
        if (!current?.media.length || !draft.media.length) {
          write(draft);
          continue;
        }
        // A photo upload can finish while editing without changing the diary revision.
        const saved = new Map(current.media.map((m) => [m.id, m]));
        const media = draft.media.map((m) => {
          const latest = saved.get(m.id);
          return m.upload_status === 'PENDING' &&
            latest?.upload_status === 'UPLOADED' &&
            latest.file_hash === m.file_hash
            ? { ...latest, local_path: m.local_path }
            : m;
        });
        write({ ...draft, media });
      }
    });
    return conflicts;
  }

  // This index is derived locally. Do not edit the diaries or queue a cloud upload.
  function rebuildTags() {
    db.withTransactionSync(() => {
      db.execSync('DELETE FROM local_diary_tags');
      let after = 0;
      for (;;) {
        const rows = db.getAllSync<{ rowid: number; id: string; content: string }>(
          `SELECT rowid,id,content FROM local_diaries WHERE rowid>? AND is_deleted=0
           AND (instr(content,'#') OR instr(content,'＃') OR instr(content,'﹟'))
           ORDER BY rowid LIMIT 100`,
          after,
        );
        for (const row of rows) {
          indexTags(row.id, row.content);
          after = row.rowid;
        }
        if (rows.length < 100) break;
      }
      sync.put('tag_index_version', '2');
    });
  }
  if (sync.pref('tag_index_version') !== '2') rebuildTags();
  return {
    sync,
    rebuildTags,
    tagCount: (id: string) =>
      db.getAllSync<{ n: number }>(
        'SELECT count(*) AS n FROM local_diary_tags WHERE diary_id=?',
        id,
      )[0]!.n,
    referenced: (path: string) =>
      !!db.getAllSync('SELECT 1 FROM local_media WHERE local_path=? LIMIT 1', path).length,
    saveChanges,
    save(d: Draft, expectedRevision?: number) {
      return saveChanges([{ draft: d, expectedRevision }]) > 0;
    },
    remove(id: string, expectedRevision?: number) {
      db.withTransactionSync(() => markDeleted(id, expectedRevision));
    },
    all: () => entries(),
    onThisDay: (month: number, day: number, year?: number) =>
      entries(
        'd.diary_month=? AND d.diary_day=?' + (year ? ' AND d.diary_year=?' : ''),
        month,
        day,
        ...(year ? [year] : []),
      ),
    months: () =>
      db.getAllSync<{ year: number; month: number; count: number }>(
        `SELECT diary_year year, diary_month month, count(*) count FROM local_diaries WHERE is_deleted=0
       GROUP BY diary_year,diary_month ORDER BY year DESC, month DESC`,
      ),
    days: (year: number, month: number) =>
      db
        .getAllSync<{
          day: number;
        }>(
          'SELECT DISTINCT diary_day day FROM local_diaries WHERE is_deleted=0 AND diary_year=? AND diary_month=? ORDER BY day',
          year,
          month,
        )
        .map((r) => r.day),
    tags: () =>
      db.getAllSync<{ name: string; count: number }>(
        `SELECT tag_name name, count(*) count FROM local_diary_tags t
       JOIN local_diaries d ON d.id=t.diary_id WHERE d.is_deleted=0
       GROUP BY tag_name ORDER BY count DESC, name`,
      ),
    byTag: (tag: string, year?: number) =>
      entries(
        'd.id IN (SELECT diary_id FROM local_diary_tags WHERE tag_name=?)' +
          (year ? ' AND d.diary_year=?' : ''),
        tag,
        ...(year ? [year] : []),
      ),
    search: (text: string) => entries('instr(lower(d.content),lower(?))>0', text.trim()),
    locked: () =>
      db.getAllSync("SELECT 1 FROM preferences WHERE name='lock' AND value='1'").length > 0,
    setLocked: (on: boolean) =>
      db.runSync("INSERT OR REPLACE INTO preferences VALUES ('lock',?)", on ? '1' : '0'),
  };
}
export type Dao = ReturnType<typeof createDao>;
