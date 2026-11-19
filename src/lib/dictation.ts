/** Level-1 dictation (spec 05 F): placing what was said into a note. */

/**
 * Inserts dictated text into `value` at the caret: a space is added before it when the text
 * before doesn't end in whitespace, and after it when the text after doesn't start with one.
 */
export function insertDictation(
  value: string,
  at: number,
  spoken: string,
): { value: string; caret: number } {
  const text = spoken.trim();
  if (!text) return { value, caret: at };
  const pos = Math.max(0, Math.min(at, value.length));
  const before = value.slice(0, pos);
  const after = value.slice(pos);
  const lead = before && !/\s$/.test(before) ? " " : "";
  const trail = after && !/^\s/.test(after) ? " " : "";
  const inserted = `${lead}${text}${trail}`;
  return { value: before + inserted + after, caret: pos + lead.length + text.length };
}
