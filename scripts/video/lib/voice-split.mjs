// Splitting a recorded voice paragraph into its lines (spec 13 Part 1). Pure; tested beside this
// file. Input: the pauses ffmpeg's silencedetect found, the file's duration, and the video's lines
// (from flows.mjs). The file starts with its spoken title ("Zero one, the front desk's day"),
// sentence 0, which is dropped.

/** Titles that end in a full stop but don't end a sentence. */
const ABBREVIATIONS = /\b(Dr|Mr|Mrs|Ms|St|No|vs|e\.g|i\.e)\.$/;

/** The sentences of a line ("Mrs. Maragatham has arrived. One tap checks her in." → 2). */
export function sentencesOf(line) {
  const out = [];
  let current = "";
  for (const word of line.trim().split(/\s+/)) {
    current = current ? `${current} ${word}` : word;
    if (/[.?!]["”’)]?$/.test(word) && !ABBREVIATIONS.test(word)) {
      out.push(current);
      current = "";
    }
  }
  if (current) out.push(current);
  return out;
}

/** The longest title: under this, with its end pause found in the first TITLE_MAX_S seconds. */
export const TITLE_MAX_S = 4;
/** Strict rule: a pause at least this long ends a sentence. */
export const SENTENCE_PAUSE_S = 0.36;
/** Fallback rule: the chosen pauses must all be this much longer than any other. */
export const SEPARATION = 1.5;
/** Fallback rule: each line within this share of its expected length (by characters). */
export const SHARE_TOLERANCE = 0.35;

/**
 * Splits one file. `pauses` are { start, end } in seconds; `lines` the video's line texts.
 * Returns { ok: true, method, title: {start, end}, lines: [{ start, end }] } (speech spans, in the
 * file's time) or { ok: false, reason, details }.
 */
export function splitVoice({ pauses, duration, lines }) {
  const inner = pauses
    .filter((p) => p.start > 0.05 && p.end < duration - 0.05)
    .map((p) => ({ ...p, dur: p.end - p.start }));
  const speechStart = pauses.find((p) => p.start <= 0.05)?.end ?? 0;
  const speechEnd = pauses.find((p) => p.end >= duration - 0.05)?.start ?? duration;

  // The title ("Zero five, checkout, print and verify") ends at the last pause that starts within
  // its first TITLE_MAX_S seconds: its own commas pause too, sometimes longer than its end.
  const early = inner.filter((p) => p.start < TITLE_MAX_S);
  if (!early.length)
    return {
      ok: false,
      reason: `no pause in the first ${TITLE_MAX_S} s to end the title`,
      details: { pauses: inner },
    };
  const titleEnd = early[early.length - 1];
  const title = { start: speechStart, end: titleEnd.start };
  const rest = inner.filter((p) => p.start > titleEnd.start);

  const counts = lines.map((l) => sentencesOf(l).length);
  const sentences = counts.reduce((a, b) => a + b, 0);
  const need = sentences - 1; // pauses between the narration's sentences

  const toLines = (chosen) => {
    const cuts = [...chosen].sort((a, b) => a.start - b.start);
    const spans = [];
    let from = titleEnd.end;
    for (const c of cuts) {
      spans.push({ start: from, end: c.start });
      from = c.end;
    }
    spans.push({ start: from, end: speechEnd });
    // Group sentence spans into lines.
    const out = [];
    let k = 0;
    for (const n of counts) {
      out.push({ start: spans[k].start, end: spans[k + n - 1].end });
      k += n;
    }
    return out;
  };

  const strict = rest.filter((p) => p.dur >= SENTENCE_PAUSE_S);
  if (strict.length === need) {
    return {
      ok: true,
      method: `strict (pauses ≥ ${SENTENCE_PAUSE_S} s)`,
      title,
      lines: toLines(strict),
    };
  }

  // Fallback: the `need` longest pauses, only if they stand clearly apart and the lines fit.
  const byLength = [...rest].sort((a, b) => b.dur - a.dur);
  const chosen = byLength.slice(0, need);
  const unchosen = byLength.slice(need);
  const shortestChosen = Math.min(...chosen.map((p) => p.dur));
  const longestOther = unchosen.length ? Math.max(...unchosen.map((p) => p.dur)) : 0;
  const details = {
    sentences,
    strictFound: strict.length,
    need,
    shortestChosen: +shortestChosen.toFixed(3),
    longestOther: +longestOther.toFixed(3),
    pauses: rest.map((p) => `${p.start.toFixed(2)}+${p.dur.toFixed(2)}`),
  };
  if (chosen.length < need)
    return { ok: false, reason: `only ${rest.length} pauses for ${need} sentence breaks`, details };
  if (!(shortestChosen >= SEPARATION * longestOther)) {
    return {
      ok: false,
      reason: `the ${need} longest pauses don't stand apart (shortest chosen ${shortestChosen.toFixed(2)} s < ${SEPARATION} × longest other ${longestOther.toFixed(2)} s)`,
      details,
    };
  }
  const spans = toLines(chosen);
  const totalChars = lines.reduce((a, l) => a + l.length, 0);
  const totalTime = spans.reduce((a, s) => a + (s.end - s.start), 0);
  for (const [i, s] of spans.entries()) {
    const expected = (lines[i].length / totalChars) * totalTime;
    const actual = s.end - s.start;
    if (Math.abs(actual - expected) > SHARE_TOLERANCE * expected) {
      return {
        ok: false,
        reason: `line ${i + 1} is ${actual.toFixed(2)} s, expected about ${expected.toFixed(2)} s by its length`,
        details,
      };
    }
  }
  return { ok: true, method: "fallback (longest pauses, checked)", title, lines: spans };
}
