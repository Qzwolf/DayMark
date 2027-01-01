import { openDatabaseSync, type SQLiteDatabase } from 'expo-sqlite';
import { randomUUID } from 'expo-crypto';
import { createDao } from './dao';

// Apply the SQLCipher key here, before any schema access, in an encrypted native build.
export function openProfile(profile = 'offline', configure?: (db: SQLiteDatabase) => void) {
  if (!/^[a-z0-9_-]+$/i.test(profile)) throw new Error('Invalid profile');
  const db = openDatabaseSync('daymark-' + profile + '.db');
  configure?.(db);
  return createDao(db, randomUUID);
}
