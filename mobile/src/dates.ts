const pad = (n: number) => String(n).padStart(2, '0');
export const dateKey = (d: Date) =>
  [String(d.getFullYear()).padStart(4, '0'), pad(d.getMonth() + 1), pad(d.getDate())].join('-');
export const timeKey = (d: Date) => pad(d.getHours()) + ':' + pad(d.getMinutes());
export const parseDate = (key: string) => new Date(key + 'T12:00:00');
export function shift(key: string, days: number, months = 0) {
  const d = parseDate(key);
  if (months) d.setMonth(d.getMonth() + months, 1);
  d.setDate(d.getDate() + days);
  return dateKey(d);
}
export function ordinal(key: string) {
  const d = parseDate(key);
  const year = d.getFullYear();
  return 1 + (Date.UTC(year, d.getMonth(), d.getDate()) - Date.UTC(year, 0, 1)) / 86400000;
}
export function monthGrid(key: string) {
  const d = parseDate(key);
  d.setDate(1);
  const offset = (d.getDay() + 6) % 7;
  const first = dateKey(d);
  return Array.from({ length: 42 }, (_, i) => shift(first, i - offset));
}
