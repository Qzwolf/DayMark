export const schema = `
CREATE TABLE IF NOT EXISTS local_diaries (
  id TEXT PRIMARY KEY NOT NULL,
  content TEXT NOT NULL,
  weather TEXT, location TEXT,
  diary_date TEXT NOT NULL,
  diary_year INTEGER NOT NULL, diary_month INTEGER NOT NULL, diary_day INTEGER NOT NULL,
  diary_time TEXT NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  is_deleted INTEGER NOT NULL DEFAULT 0 CHECK(is_deleted IN (0,1)),
  base_version INTEGER NOT NULL DEFAULT 0,
  sync_status TEXT NOT NULL DEFAULT 'DIRTY' CHECK(sync_status IN ('SYNCED','DIRTY')),
  CHECK(diary_date = printf('%04d-%02d-%02d',diary_year,diary_month,diary_day))
);
CREATE INDEX IF NOT EXISTS diary_timeline ON local_diaries(is_deleted, diary_date DESC, diary_time ASC);
CREATE INDEX IF NOT EXISTS diary_calendar ON local_diaries(is_deleted, diary_year DESC, diary_month DESC, diary_day);
CREATE INDEX IF NOT EXISTS diary_anniversary ON local_diaries(is_deleted, diary_month, diary_day);

CREATE TABLE IF NOT EXISTS local_diary_tags (
  diary_id TEXT NOT NULL REFERENCES local_diaries(id) ON DELETE CASCADE,
  tag_name TEXT NOT NULL,
  PRIMARY KEY(diary_id, tag_name)
);
CREATE INDEX IF NOT EXISTS tags_name ON local_diary_tags(tag_name);

CREATE TABLE IF NOT EXISTS local_media (
  id TEXT PRIMARY KEY NOT NULL,
  diary_id TEXT NOT NULL REFERENCES local_diaries(id) ON DELETE CASCADE,
  local_path TEXT NOT NULL,
  oss_key TEXT,
  file_hash TEXT NOT NULL,
  upload_status TEXT NOT NULL DEFAULT 'PENDING' CHECK(upload_status IN ('PENDING','UPLOADED'))
);
CREATE INDEX IF NOT EXISTS media_diary ON local_media(diary_id);
CREATE TABLE IF NOT EXISTS preferences (name TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);
PRAGMA user_version = 1;
`;

export const syncMigration = `
ALTER TABLE local_diaries ADD COLUMN local_revision INTEGER NOT NULL DEFAULT 1;
ALTER TABLE local_media ADD COLUMN remote_id TEXT;
ALTER TABLE local_media ADD COLUMN file_iv TEXT;
CREATE INDEX diary_dirty ON local_diaries(sync_status, id);
CREATE INDEX media_path ON local_media(local_path);
CREATE TABLE sync_attempts (
  diary_id TEXT PRIMARY KEY REFERENCES local_diaries(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL, iv TEXT NOT NULL, ciphertext TEXT NOT NULL, provisional INTEGER NOT NULL
);
PRAGMA user_version = 2;
`;
