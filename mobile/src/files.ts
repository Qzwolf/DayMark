import { Directory, File, FileMode, Paths } from 'expo-file-system';
import { randomUUID } from 'expo-crypto';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { launchImageLibraryAsync } from 'expo-image-picker';
import * as Sharing from 'expo-sharing';
import { strToU8, Zip, ZipPassThrough } from 'fflate';
import type { Entry, Media } from './db/dao';
import { markdown, type Format } from './markdown';
import type { MediaIO } from './sync/engine';

const directory = new Directory(Paths.document, 'offline-media');
export const photo = (m: Media) => new File(directory, m.local_path);

export const mediaIO: MediaIO = {
  read: (m) => photo(m).bytes(),
  discard(path) {
    const file = new File(directory, path);
    if (file.exists) file.delete();
  },
  async store(bytes) {
    directory.create({ idempotent: true });
    const path = randomUUID() + '.webp';
    const file = new File(directory, path);
    file.create();
    try {
      await file.write(bytes);
    } catch (error) {
      if (file.exists) file.delete();
      throw error;
    }
    return path;
  },
};

export async function pickPhoto(): Promise<Media | undefined> {
  const result = await launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1 });
  const asset = result.assets?.[0];
  if (!asset) return;
  const ctx = ImageManipulator.manipulate(asset.uri);
  if (Math.max(asset.width, asset.height) > 1800)
    ctx.resize(asset.width > asset.height ? { width: 1800 } : { height: 1800 });
  const image = await ctx.renderAsync();
  const saved = await image.saveAsync({ format: SaveFormat.WEBP, compress: 0.8 });
  const temp = new File(saved.uri);
  const id = randomUUID();
  const local_path = id + '.webp';
  const file_hash = await temp.digest('SHA-256');
  directory.create({ idempotent: true });
  await temp.move(new File(directory, local_path));
  return { id, local_path, file_hash, oss_key: null, upload_status: 'PENDING' };
}

export function discard(files: Media[]) {
  for (const m of files) {
    const file = photo(m);
    try {
      if (file.exists) file.delete();
    } catch {
      /* Best-effort temporary image cleanup. */
    }
  }
}

export async function exportDiary(entries: Entry[], format: Format) {
  if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing unavailable');
  const file = new File(Paths.cache, 'DayMark-' + randomUUID() + '.zip');
  file.create();
  try {
    const handle = file.open(FileMode.WriteOnly);
    try {
      // Stream each attachment separately; a diary can contain years of photos.
      const zip = new Zip((error, chunk) => {
        if (error) throw error;
        handle.writeBytesSync(chunk);
      });
      function append(name: string, bytes: Uint8Array) {
        const item = new ZipPassThrough(name);
        zip.add(item);
        item.push(bytes, true);
      }
      for (const [name, text] of markdown(entries, format)) append(name, strToU8(text));
      for (const entry of entries) {
        for (const m of entry.media) append('media/' + m.id + '.webp', await photo(m).bytes());
      }
      zip.end();
    } finally {
      handle.close();
    }
    await Sharing.shareAsync(file.uri, { mimeType: 'application/zip', UTI: 'public.zip' });
  } finally {
    if (file.exists) file.delete();
  }
}
