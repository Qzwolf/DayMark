import type { Draft, Entry, Media, Store } from './dao';

type Attempt = { revision: number; iv: string; ciphertext: string; provisional: number };
export type Outgoing = {
  id: string;
  revision: number;
  encryptedPayload: string;
  iv: string;
  provisional: boolean;
};
export type Incoming = {
  id: string;
  syncVersion: number;
  iv: string;
  encryptedPayload: string;
  draft?: Draft;
  createdAt?: string;
  provisional: boolean;
  isDeleted: boolean;
};

export function syncStore(
  db: Store,
  query: (where: string, ...args: (string | number)[]) => Entry[],
  write: (draft: Draft, remote?: boolean) => void,
  uuid: () => string,
) {
  const get = (id: string) => query('d.id=?', id)[0];
  const pref = (name: string) =>
    db.getAllSync<{ value: string }>('SELECT value FROM preferences WHERE name=?', name)[0]?.value;
  const put = (name: string, value: string) =>
    db.runSync('INSERT OR REPLACE INTO preferences(name,value) VALUES (?,?)', name, value);
  const cursor = () => pref('last_sync_cursor') ?? '0';
  const attempt = (id: string) =>
    db.getAllSync<Attempt>('SELECT * FROM sync_attempts WHERE diary_id=?', id)[0];
  const forget = (id: string) => db.runSync('DELETE FROM sync_attempts WHERE diary_id=?', id);

  // New logical IDs allow the two entries to be edited independently. WebP files are immutable.
  function fork(d: Draft) {
    write({
      ...d,
      id: uuid(),
      content: '[同步冲突] ' + d.content,
      media: d.media.map((m) => ({
        ...m,
        id: uuid(),
        oss_key: null,
        remote_id: null,
        file_iv: null,
        upload_status: 'PENDING',
      })),
    });
  }
  function accepted(id: string, version: number, revision: number, provisional: boolean) {
    db.runSync(
      `UPDATE local_diaries SET base_version=?,
      sync_status=CASE WHEN local_revision=? AND ?=0 THEN 'SYNCED' ELSE 'DIRTY' END WHERE id=?`,
      version,
      revision,
      Number(provisional),
      id,
    );
    forget(id);
  }

  function applyPage(previous: string, next: string, changes: Incoming[]) {
    let conflicts = 0;
    db.withTransactionSync(() => {
      if (cursor() !== previous) throw new Error('Cursor changed');
      for (const row of changes) {
        const { id, syncVersion } = row;
        const local = get(id);
        if (local && local.base_version >= syncVersion) continue;
        const sent = attempt(id);
        // A committed POST may have lost its response. Only the exact sealed message is an ACK.
        if (sent && sent.iv === row.iv && sent.ciphertext === row.encryptedPayload) {
          accepted(id, syncVersion, sent.revision, !!sent.provisional);
          continue;
        }
        if (row.provisional) continue;
        if (local?.sync_status === 'DIRTY') {
          fork(local);
          conflicts++;
        }
        forget(id);
        if (row.isDeleted) {
          // A fresh device has no original to retain, so it can skip this tombstone.
          if (local) {
            db.runSync(
              `UPDATE local_diaries SET is_deleted=1,base_version=?,sync_status='SYNCED',
              local_revision=local_revision+1,updated_at=? WHERE id=?`,
              syncVersion,
              new Date().toISOString(),
              id,
            );
            db.runSync('DELETE FROM local_diary_tags WHERE diary_id=?', id);
          }
        } else {
          if (!row.draft || row.draft.id !== id) throw new Error('Invalid remote entry');
          write(row.draft, true);
          db.runSync(
            `UPDATE local_diaries SET base_version=?, sync_status='SYNCED',
            created_at=coalesce(?,created_at) WHERE id=?`,
            syncVersion,
            row.createdAt ?? null,
            id,
          );
        }
      }
      put('last_sync_cursor', next);
    });
    return conflicts;
  }

  return {
    get,
    fork,
    pref,
    put,
    cursor,
    applyPage,
    dirty: () =>
      query("d.id IN (SELECT id FROM local_diaries WHERE sync_status='DIRTY' ORDER BY id LIMIT 30)"),
    hasAttempts: () => !!db.getAllSync('SELECT 1 FROM sync_attempts LIMIT 1').length,
    pending: () =>
      !!db.getAllSync("SELECT 1 FROM local_diaries WHERE sync_status='DIRTY' LIMIT 1").length,
    uploaded(d: Entry, media: Media) {
      return (
        db.runSync(
          `UPDATE local_media SET remote_id=?,file_iv=?,oss_key=?,upload_status='UPLOADED'
        WHERE id=? AND diary_id=? AND file_hash=? AND EXISTS
        (SELECT 1 FROM local_diaries WHERE id=? AND local_revision=?)`,
          media.remote_id ?? null,
          media.file_iv ?? null,
          media.oss_key,
          media.id,
          d.id,
          media.file_hash,
          d.id,
          d.local_revision,
        ).changes === 1
      );
    },
    remember(batch: Outgoing[]) {
      db.withTransactionSync(() => {
        for (const b of batch)
          db.runSync(
            'INSERT OR REPLACE INTO sync_attempts(diary_id, revision, iv, ciphertext, provisional) VALUES(?,?,?,?,?)',
            b.id,
            b.revision,
            b.iv,
            b.encryptedPayload,
            Number(b.provisional),
          );
      });
    },
    acknowledge(batch: Outgoing[], version: number, conflicts: Set<string>) {
      db.withTransactionSync(() => {
        for (const b of batch) {
          if (conflicts.has(b.id)) {
            const local = get(b.id);
            if (!local) throw new Error('Missing local draft');
            fork(local);
            // Keep the original visible until the authoritative row arrives through pull.
            db.runSync(
              "UPDATE local_diaries SET sync_status='SYNCED',local_revision=local_revision+1 WHERE id=?",
              b.id,
            );
            forget(b.id);
          } else accepted(b.id, version, b.revision, b.provisional);
        }
      });
    },
  };
}
