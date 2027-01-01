import type { Entry } from './db/dao';

export type Format = 'YYYY-MM-DD' | 'MM-DD';

export function markdown(entries: Entry[], format: Format) {
  const files = new Map<string, string>();
  let previous = '';
  for (const d of entries) {
    const name = (format === 'MM-DD' ? d.diary_date.slice(5) : d.diary_date) + '.md';
    let text = files.get(name) ?? '';
    if (previous !== d.diary_date) text += '# ' + d.diary_date + '\n\n';
    previous = d.diary_date;
    text += '## ' + d.diary_time + '\n\n';
    const context = [d.weather, d.location].filter(Boolean).join(' · ');
    if (context) text += '> ' + context + '\n\n';
    if (d.content) text += d.content + '\n\n';
    for (const m of d.media) text += '![照片](media/' + m.id + '.webp)\n\n';
    files.set(name, text);
  }
  return files;
}
