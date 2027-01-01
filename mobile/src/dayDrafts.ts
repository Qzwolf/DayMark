import type { Dao, DiaryChange, Draft, Entry } from './db/dao.ts';
import { parseDate, timeKey } from './dates.ts';
import { appendTag, tagName } from './tags.ts';

export type DayRow = Draft & {
  original?: Entry;
  removed?: boolean;
  tagInput?: string;
};

// Snapshot the actual day, even if the user arrived via a filtered search or an anniversary.
export function loadDay(dao: Dao, day: string): DayRow[] {
  const date = parseDate(day);
  return dao
    .onThisDay(date.getMonth() + 1, date.getDate(), date.getFullYear())
    .map((original) => ({ ...original, original }));
}

export function insertRow(rows: DayRow[], day: string, id: string, now = new Date()): DayRow[] {
  const row: DayRow = {
    id,
    content: '',
    diary_date: day,
    diary_time: timeKey(now),
    weather: null,
    location: null,
    media: [],
  };
  // Insert after ties. Entries in the same minute keep their own IDs and creation order.
  const index = rows.findIndex((item) => item.diary_time > row.diary_time);
  return index < 0 ? [...rows, row] : [...rows.slice(0, index), row, ...rows.slice(index)];
}

export function dayChanges(rows: DayRow[]): {
  changes: DiaryChange[];
  problem?: { id: string; message: string };
} {
  const changes: DiaryChange[] = [];
  for (const { original, removed, tagInput, ...draft } of rows) {
    const { id, diary_time, media } = draft;
    if (removed) {
      if (original) changes.push({ removeId: id, expectedRevision: original.local_revision });
      continue;
    }
    if (tagInput?.trim()) {
      const name = tagName(tagInput);
      if (!name) {
        return {
          changes: [],
          problem: { id, message: `${diary_time} 的标签格式有误，请一次输入一个名称。` },
        };
      }
      draft.content = appendTag(draft.content, name);
    }
    if (!draft.content.trim() && !media.length) {
      if (!original) continue;
      return {
        changes: [],
        problem: { id, message: `${diary_time} 的记录是空的，请填写内容、添加照片或点删除。` },
      };
    }
    if (
      original &&
      original.content === draft.content &&
      original.diary_date === draft.diary_date &&
      original.media.length === media.length &&
      media.every((item, i) => item.id === original.media[i]?.id)
    )
      continue;
    changes.push({ draft, expectedRevision: original?.local_revision });
  }
  return { changes };
}
