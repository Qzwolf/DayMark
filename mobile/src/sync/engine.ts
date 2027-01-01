import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { decrypt, decryptBytes, encrypt, encryptBytes } from '../crypto/index.ts';
import type { Dao, Entry, Media } from '../db/dao.ts';
import type { Incoming, Outgoing } from '../db/syncStore.ts';
import type { Client, Remote, Change } from './api.ts';
import { HttpError } from './api.ts';

export interface MediaIO {
  read(m: Media): Promise<Uint8Array>;
  store(bytes: Uint8Array): Promise<string>;
  discard(path: string): void;
}
type Attachment = { id: string; remoteId: string; iv: string; hash: string; ossKey: string };
type Payload = {
  v: 1;
  provisional: boolean;
  content: string;
  weather: string | null;
  location: string | null;
  diary_date: string;
  diary_time: string;
  created_at: string;
  media: Attachment[];
};
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const entryAAD = (id: string, deleted: boolean) => 'daymark:v1:entry:' + id + ':' + Number(deleted);
const fileAAD = (id: string, image: string) => 'daymark:v1:media:' + id + ':' + image;
const hash = (bytes: Uint8Array) => bytesToHex(sha256(bytes));
const nullable = (x: unknown) => x === null || typeof x === 'string';

export class IntegrityError extends Error {}
function check(ok: unknown): asserts ok {
  if (!ok) throw new IntegrityError('Invalid authenticated data');
}
function validate(data: Payload) {
  check(
    data?.v === 1 &&
      typeof data.provisional === 'boolean' &&
      typeof data.content === 'string' &&
      nullable(data.weather) &&
      nullable(data.location) &&
      typeof data.diary_date === 'string' &&
      typeof data.diary_time === 'string' &&
      Number.isFinite(Date.parse(data.created_at)) &&
      Array.isArray(data.media),
  );
  for (const m of data.media) {
    check(
      uuid.test(m.id) &&
        uuid.test(m.remoteId) &&
        typeof m.iv === 'string' &&
        typeof m.ossKey === 'string' &&
        /^[0-9a-f]{64}$/.test(m.hash),
    );
  }
}
async function verify<T>(fn: () => Promise<T>) {
  try {
    return await fn();
  } catch {
    throw new IntegrityError('Authentication failed');
  }
}

export async function synchronize(dao: Dao, api: Client, key: string, files: MediaIO) {
  const db = dao.sync;
  let conflicts = 0;
  async function outgoing(d: Entry): Promise<(Outgoing & Change) | undefined> {
    const isDeleted = !!d.is_deleted;
    // The server requires an owned live diary before it can sign a PUT. A first
    // provisional revision reserves that ID but is never displayed on another device.
    const provisional =
      !isDeleted && d.base_version === 0 && d.media.some((m) => m.upload_status === 'PENDING');
    const media: Attachment[] = [];
    if (!isDeleted && !provisional) {
      for (const m of d.media) {
        if (m.upload_status === 'PENDING') {
          const bytes = await files.read(m);
          check(hash(bytes) === m.file_hash);
          const box = await encryptBytes(key, bytes, fileAAD(d.id, m.id));
          const result = await api.upload(d.id, box.iv, box.bytes);
          check(uuid.test(result.id) && result.ossKey);
          Object.assign(m, {
            remote_id: result.id,
            oss_key: result.ossKey,
            file_iv: box.iv,
            upload_status: 'UPLOADED',
          });
          if (!db.uploaded(d, m)) return;
        }
        check(m.remote_id && m.file_iv && m.oss_key);
        media.push({
          id: m.id,
          remoteId: m.remote_id,
          iv: m.file_iv,
          hash: m.file_hash,
          ossKey: m.oss_key,
        });
      }
    }
    const payload = isDeleted
      ? { v: 1, deleted: true }
      : {
          v: 1,
          provisional,
          content: d.content,
          weather: d.weather,
          location: d.location,
          diary_date: d.diary_date,
          diary_time: d.diary_time,
          created_at: d.created_at,
          media,
        };
    const box = await encrypt(
      key,
      new TextEncoder().encode(JSON.stringify(payload)),
      entryAAD(d.id, isDeleted),
    );
    if (db.get(d.id)?.local_revision !== d.local_revision) return;
    return {
      ...box,
      id: d.id,
      baseVersion: d.base_version,
      isDeleted,
      revision: d.local_revision,
      provisional,
    };
  }

  async function incoming(r: Remote, staged: string[]): Promise<Incoming | undefined> {
    check(
      uuid.test(r.id) &&
        typeof r.isDeleted === 'boolean' &&
        Number.isSafeInteger(r.syncVersion) &&
        r.syncVersion > 0,
    );
    const local = db.get(r.id);
    if (local && r.syncVersion <= local.base_version) return;
    const data = await verify(async () => {
      const bytes = await decrypt(key, r, entryAAD(r.id, r.isDeleted));
      return JSON.parse(new TextDecoder().decode(bytes));
    });
    if (r.isDeleted) {
      check(data?.v === 1 && data.deleted === true);
      return { ...r, provisional: false };
    }
    validate(data);
    if (data.provisional) return { ...r, provisional: true };
    const media: Media[] = [];
    for (const m of data.media as Attachment[]) {
      const old = local?.media.find((x) => x.id === m.id && x.file_hash === m.hash);
      let path = old?.local_path;
      if (old) {
        try {
          if (hash(await files.read(old)) !== m.hash) path = undefined;
        } catch {
          path = undefined;
        }
      }
      if (!path) {
        const encrypted = await api.download(m.remoteId);
        const bytes = await verify(() => decryptBytes(key, encrypted, m.iv, fileAAD(r.id, m.id)));
        check(hash(bytes) === m.hash);
        path = await files.store(bytes);
        staged.push(path);
      }
      media.push({
        id: m.id,
        remote_id: m.remoteId,
        file_hash: m.hash,
        file_iv: m.iv,
        local_path: path,
        oss_key: m.ossKey,
        upload_status: 'UPLOADED',
      });
    }
    const { content, weather, location, diary_date, diary_time } = data;
    return {
      ...r,
      provisional: false,
      createdAt: data.created_at,
      draft: { id: r.id, content, weather, location, diary_date, diary_time, media },
    };
  }

  async function pull() {
    for (;;) {
      const cursor = db.cursor();
      const page = await api.pull(cursor);
      check(
        Array.isArray(page.changes) &&
          typeof page.hasMore === 'boolean' &&
          typeof page.nextCursor === 'string' &&
          /^\d+(:[a-f0-9-]{36})?$/.test(page.nextCursor) &&
          (!page.hasMore || (page.changes.length && page.nextCursor !== cursor)),
      );
      const staged: string[] = [];
      try {
        const entries: Incoming[] = [];
        for (const r of page.changes) {
          const item = await incoming(r, staged);
          if (item) entries.push(item);
        }
        conflicts += db.applyPage(cursor, page.nextCursor, entries);
      } finally {
        // A failed page or a lost-ACK match must not leave unreferenced plaintext files.
        for (const path of staged) if (!dao.referenced(path)) files.discard(path);
      }
      if (!page.hasMore) return;
    }
  }

  if (db.hasAttempts()) await pull();
  do {
    const batch: (Change & Outgoing)[] = [];
    for (const d of db.dirty()) {
      try {
        const item = await outgoing(d);
        if (item) batch.push(item);
      } catch (error) {
        // Concurrent deletion can invalidate a media reservation. Reconcile first.
        if (error instanceof HttpError && error.status === 404) {
          await pull();
          if (db.get(d.id)?.local_revision !== d.local_revision) {
            // Pull may have superseded earlier entries in this batch, too.
            batch.length = 0;
            break;
          }
        }
        throw error;
      }
    }
    if (batch.length) {
      db.remember(batch);
      const response = await api.push(
        batch.map(({ id, iv, baseVersion, encryptedPayload, isDeleted }) => ({
          id,
          iv,
          baseVersion,
          encryptedPayload,
          isDeleted,
        })),
      );
      check(
        Number.isSafeInteger(response.newVersion) &&
          Array.isArray(response.conflicts) &&
          response.conflicts.every((id) => batch.some((b) => b.id === id)),
      );
      const rejected = new Set(response.conflicts);
      check(batch.every((b) => rejected.has(b.id) || response.newVersion > b.baseVersion));
      db.acknowledge(batch, response.newVersion, rejected);
      conflicts += rejected.size;
    }
    await pull();
  } while (db.pending());
  return { conflicts };
}
