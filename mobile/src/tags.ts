// Match common Chinese and ASCII names directly. Keep other scripts supported.
function nameCharacter(char: string) {
  return /[A-Za-z0-9_\u3400-\u4dbf\u4e00-\u9fff]/.test(char) || /[\p{L}\p{N}\p{M}]/u.test(char);
}

// Keep the original UTF-16 offsets for rendering, even after an emoji or a full-width #.
export function inlineTags(content: string) {
  const marker = /[#＃﹟]\ufe0f?\u20e3?[ \t\u00a0\u3000\u200b\ufeff]*/g;
  const result: { start: number; end: number; name: string }[] = [];
  let match;
  while ((match = marker.exec(content)) !== null) {
    const from = marker.lastIndex;
    let end = from;
    while (end < content.length) {
      const char = String.fromCodePoint(content.codePointAt(end)!);
      if (!nameCharacter(char)) break;
      end += char.length;
    }
    if (end === from) continue;
    const name = content.slice(from, end);
    // A closing # may be followed by a space, but #美食#旅行 is two adjacent tags.
    if (/[#＃﹟]/.test(content.charAt(end)) && !nameCharacter(content.charAt(end + 1))) end++;
    result.push({ start: match.index, end, name });
    marker.lastIndex = end;
  }
  return result;
}

export function tagsOf(content: string) {
  return [...new Set(inlineTags(content).map((tag) => tag.name))];
}

export function tagName(input: string) {
  const raw = input.trim();
  const text = /^[#＃﹟]/.test(raw) ? raw : '#' + raw;
  const tag = inlineTags(text)[0];
  return tag?.start === 0 && tag.end === text.length ? tag.name : undefined;
}

export function appendTag(content: string, name: string) {
  if (tagsOf(content).includes(name)) return content;
  const separator = !content || /\s$/u.test(content) ? '' : ' ';
  return content + separator + '#' + name + ' ';
}
