// Splitting a recorded voice paragraph into its lines (spec 13 Part 1). Pure; tested beside this
// file. Bala's files have no spoken title and a long pause between lines: a pause of at least
// LINE_BREAK_S is a line break, and there must be exactly one fewer than the video has lines.
// No guessing: anything else stops the run.

/** A line break: measured on all nine files, breaks are 0.83–2.26 s, every other pause ≤ 0.52 s. */
export const LINE_BREAK_S = 0.7;

/**
 * `pauses` are { start, end } in seconds from ffmpeg's silencedetect; `count` is the video's
 * number of lines. Returns { ok: true, lines: [{ start, end }] } (each line's speech, in the
 * file's time) or { ok: false, reason, breaks }.
 */
export function splitLines({ pauses, duration, count, minBreak = LINE_BREAK_S }) {
  const edge = 0.05;
  const lead = pauses.find((p) => p.start <= edge);
  const tail = pauses.find((p) => p.end >= duration - edge);
  const speechStart = lead?.end ?? 0;
  const speechEnd = tail?.start ?? duration;
  const inner = pauses.filter((p) => p !== lead && p !== tail);
  const breaks = inner.filter((p) => p.end - p.start >= minBreak).sort((a, b) => a.start - b.start);
  const longEdge = [lead, tail].filter((p) => p && p.end - p.start >= minBreak);
  const found = breaks.map((p) => `${p.start.toFixed(2)}+${(p.end - p.start).toFixed(2)}`);
  if (breaks.length !== count - 1) {
    return {
      ok: false,
      reason: `${breaks.length} pauses of ≥ ${minBreak} s, but ${count} lines need ${count - 1}`,
      breaks: found,
    };
  }
  const lines = [];
  let from = speechStart;
  for (const b of breaks) {
    lines.push({ start: from, end: b.start });
    from = b.end;
  }
  lines.push({ start: from, end: speechEnd });
  return { ok: true, lines, breaks: found, edges: longEdge.length };
}

/** silencedetect's stderr → [{ start, end }] (a silence still open at the end runs to `duration`). */
export function parseSilences(stderr, duration) {
  const out = [];
  let start = null;
  for (const m of stderr.matchAll(/silence_(start|end): (-?[0-9.]+)/g)) {
    if (m[1] === "start") start = Math.max(0, Number(m[2]));
    else {
      out.push({ start: start ?? 0, end: Number(m[2]) });
      start = null;
    }
  }
  if (start !== null) out.push({ start, end: duration });
  return out;
}
