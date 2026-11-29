// The demo video's plan (spec 13 Part 4): the card words (exactly as the spec gives them), the
// cards' HTML in Phoenix's own look, and the timing arithmetic. Pure; tested beside this file.

export const FADE_S = 0.5;
/** Silence kept around a part's trimmed speech, so a crossfade only ever overlaps silence. */
export const PART_PAD_S = FADE_S + 0.25;

export const CARD_1A = "One doctor. One front desk. A paper register.";
export const CARD_1B = [
  "The queue is shouted across the room",
  "Follow-ups are forgotten",
  "No history across visits",
  "Prescription slips are easy to fake",
];
export const CARD_1C = "Phoenix — the clinic's day, on FHIR";
export const CARD_5 = [
  "Plain FHIR R4 on the challenge server — no other database",
  "The whole queue: one search · about 10 KB on the wire",
  "Finishing a visit: one transaction",
  "Every prescription: a signed Provenance, checkable at /verify",
  "Records from another hospital: a FHIR Consent, checked on every read",
  "The FHIR token never reaches the browser",
];
export const CARD_6_URL = "phoenix-clinic.lovable.app";
export const CARD_6_LINE =
  "Demo passwords on the sign-in page · Show me on every page · 7 demo ABHAs in Help";

/** The segments in order: parts are Bala's recordings over cards, clips are voiced takes. */
export const SEGMENTS = [
  { kind: "part", id: "part1" },
  { kind: "clip", id: "01-desk-day" },
  { kind: "clip", id: "03-doctor-fathima" },
  { kind: "clip", id: "04-finish-visit" },
  { kind: "clip", id: "05-checkout-print-verify" },
  { kind: "clip", id: "07b-consent-desk" },
  { kind: "clip", id: "07c-consent-doctor" },
  { kind: "clip", id: "06-practice" },
  { kind: "part", id: "part5" },
  { kind: "part", id: "part6" },
];

/** Where each segment starts in the joined video, each overlapping the one before by `fade`. */
export function xfadeOffsets(durations, fade = FADE_S) {
  const offsets = [];
  let t = 0;
  for (let i = 0; i < durations.length - 1; i++) {
    t += durations[i] - fade;
    offsets.push(Number(t.toFixed(3)));
  }
  return offsets;
}

/** The joined length: the sum less one fade per join. */
export const totalSeconds = (durations, fade = FADE_S) =>
  durations.reduce((a, b) => a + b, 0) - fade * Math.max(0, durations.length - 1);

/**
 * A part's speech span and its pauses from silencedetect's [{start, end}] silences: the speech
 * runs from the end of a leading silence to the start of a trailing one; `pauses` are the inner
 * silences as {start, end} relative to the speech start.
 */
export function speechSpan(silences, duration) {
  let from = 0;
  let to = duration;
  const inner = [];
  for (const s of silences) {
    if (s.start <= 0.1) from = s.end;
    else if (s.end >= duration - 0.1) to = s.start;
    else inner.push(s);
  }
  return {
    from,
    to,
    // A blip under 0.2 s between two silences is one pause (a click, a breath catch).
    pauses: inner
      .filter((p) => p.start > from && p.end < to)
      .map((p) => ({ start: p.start - from, end: p.end - from }))
      .reduce((out, p) => {
        const last = out[out.length - 1];
        if (last && p.start - last.end < 0.2) last.end = p.end;
        else out.push({ ...p });
        return out;
      }, []),
  };
}

/**
 * The moments (seconds into the trimmed speech) a card changes: just after the pauses named by
 * index (0 = the first inner pause), i.e. when the next sentence starts.
 */
export function cueTimes(pauses, indices) {
  return indices.map((i) => {
    const p = pauses[i];
    if (!p) throw new Error(`no pause ${i} (the part has ${pauses.length})`);
    return Number(p.end.toFixed(3));
  });
}

const esc = (s) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const MARK = (
  size,
  onMaroon,
) => `<svg viewBox="0 0 96 96" width="${size}" height="${size}" aria-hidden="true">
  ${onMaroon ? "" : '<rect width="96" height="96" rx="22" fill="#7A1F2B"/>'}
  <g fill="none" stroke="#FBF5EA" stroke-width="5" stroke-linecap="round">
    <path d="M48 14 C66 14 66 38 48 38 C30 38 30 14 48 14 Z"/>
    <path d="M82 48 C82 66 58 66 58 48 C58 30 82 30 82 48 Z"/>
    <path d="M48 82 C30 82 30 58 48 58 C66 58 66 82 48 82 Z"/>
    <path d="M14 48 C14 30 38 30 38 48 C38 66 14 66 14 48 Z"/>
  </g>
  <circle cx="48" cy="48" r="7" fill="#E9B44C"/>
</svg>`;

const STRIP = `<svg class="strip" aria-hidden="true"><defs>
  <pattern id="k" width="42" height="33" patternUnits="userSpaceOnUse">
    <rect x="9" y="4.5" width="24" height="24" rx="7.5" transform="rotate(45 21 16.5)" fill="none" stroke="#7a1f2b" stroke-opacity="0.55" stroke-width="2"/>
    <circle cx="21" cy="16.5" r="2.7" fill="#7a1f2b"/>
  </pattern></defs><rect width="100%" height="100%" fill="url(#k)"/></svg>`;

/**
 * One card as a full HTML page, 1920×1080: the maroon bar with the kolam mark, the kolam strip,
 * the cream ground and the app's fonts (as src/routes/__root.tsx loads them). `kind` is 1a, 1b,
 * 1c, 5 or 6; `shown` is how many of card 5's lines (or card 6's second line) are visible.
 */
export function cardHtml(kind, shown = Infinity) {
  let body;
  if (kind === "1a") body = `<h1 class="big">${esc(CARD_1A)}</h1>`;
  else if (kind === "1b")
    body = `<ul class="list">${CARD_1B.map((l) => `<li>${esc(l)}</li>`).join("")}</ul>`;
  else if (kind === "1c")
    body = `<div class="brand">${MARK(220, false)}<h1 class="big">${esc(CARD_1C)}</h1></div>`;
  else if (kind === "5")
    body = `<ul class="list fhir">${CARD_5.map(
      (l, i) => `<li style="visibility:${i < shown ? "visible" : "hidden"}">${esc(l)}</li>`,
    ).join("")}</ul>`;
  else if (kind === "6")
    body = `<div class="close"><h1 class="url">${esc(CARD_6_URL)}</h1><p class="line" style="visibility:${shown >= 1 ? "visible" : "hidden"}">${esc(CARD_6_LINE)}</p></div>`;
  else throw new Error(`unknown card ${kind}`);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=DM+Serif+Display&family=Mukta+Malar:wght@400;500;600;700&display=block">
<style>
  html, body { margin: 0; width: 1920px; height: 1080px; overflow: hidden; }
  body { background: #fbf5ea; color: #2a1a17; font-family: "Mukta Malar", system-ui, sans-serif; display: flex; flex-direction: column; }
  .bar { background: #7a1f2b; height: 120px; display: flex; align-items: center; padding: 0 96px; flex: none; }
  .strip { display: block; width: 100%; height: 33px; flex: none; }
  main { flex: 1; display: flex; align-items: center; justify-content: center; padding: 0 160px; }
  .big { font-family: "DM Serif Display", Georgia, serif; font-weight: 400; font-size: 104px; line-height: 1.15; text-align: center; margin: 0; }
  .brand { display: flex; flex-direction: column; align-items: center; gap: 56px; }
  .list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 34px; }
  .list li { font-family: "DM Serif Display", Georgia, serif; font-size: 72px; line-height: 1.15; padding-left: 76px; position: relative; }
  .list li::before { content: ""; position: absolute; left: 8px; top: 0.42em; width: 26px; height: 26px; border-radius: 8px; transform: rotate(45deg); border: 4px solid #7a1f2b; }
  .list.fhir { gap: 30px; }
  .list.fhir li { font-family: "Mukta Malar", system-ui, sans-serif; font-weight: 500; font-size: 50px; }
  .close { text-align: center; }
  .url { font-family: "DM Serif Display", Georgia, serif; font-weight: 400; font-size: 136px; color: #7a1f2b; margin: 0 0 64px; }
  .line { font-size: 40px; white-space: nowrap; font-weight: 500; margin: 0; color: #4a2a1e; }
</style></head><body>
<div class="bar">${MARK(72, true)}</div>${STRIP}
<main>${body}</main>
${STRIP}<div class="bar" style="height:56px"></div>
</body></html>`;
}

/**
 * When each sentence starts, in seconds into the trimmed speech (spec 13 Part 4, as Bala asked on
 * 29 Nov): its character position in `text`, spread over the speaking time (pauses taken out), is
 * the estimate; it snaps to the end of a pause (≥ 0.3 s) within `pauseWindow` of the estimate, else
 * to the end of a breath (≥ 0.2 s) within `breathWindow`, else stays proportional. Returns
 * [{ prefix, t, est, method }], the first sentence of the text at 0.
 */
export function alignSentences({
  text,
  starts,
  pauses,
  breaths = [],
  speech,
  pauseWindow = 1.0,
  breathWindow = 0.5,
}) {
  const segs = [];
  let t = 0;
  for (const p of pauses) {
    segs.push([t, p.start]);
    t = p.end;
  }
  segs.push([t, speech]);
  const speaking = segs.reduce((a, [s, e]) => a + e - s, 0);
  const at = (frac) => {
    let left = frac * speaking;
    for (const [s, e] of segs) {
      if (left <= e - s) return s + left;
      left -= e - s;
    }
    return speech;
  };
  const nearest = (list, est) => {
    let best = null;
    for (const p of list) {
      const d = est < p.start ? p.start - est : est > p.end ? est - p.end : 0;
      if (!best || d < best.d) best = { d, p };
    }
    return best;
  };
  return starts.map((prefix) => {
    const c = text.indexOf(prefix);
    if (c < 0) throw new Error(`not in the text: ${prefix}`);
    if (c === 0) return { prefix, t: 0, est: 0, method: "start" };
    const est = at(c / text.length);
    const pause = nearest(pauses, est);
    if (pause && pause.d <= pauseWindow) return { prefix, t: pause.p.end, est, method: "pause" };
    const breath = nearest(breaths, est);
    if (breath && breath.d <= breathWindow)
      return { prefix, t: breath.p.end, est, method: "breath" };
    return { prefix, t: est, est, method: "proportional" };
  });
}
