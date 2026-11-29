import { describe, expect, it } from "vitest";

import { sentencesOf, splitVoice } from "./voice-split.mjs";

describe("splitting a voice paragraph into its lines (spec 13 Part 1)", () => {
  it("counts sentences, not titles' full stops", () => {
    expect(sentencesOf("Mrs. Maragatham has arrived. One tap checks her in.")).toHaveLength(2);
    expect(
      sentencesOf("Dr. Anu opens Fathima Beevi, here for her diabetes follow-up."),
    ).toHaveLength(1);
    expect(
      sentencesOf("A walk-in who's new to the clinic? Register him right from the booking screen."),
    ).toHaveLength(2);
  });

  // "Zero one, the front desk's day" | line 1 (1 sentence) | line 2 (2 sentences)
  const lines = [
    "Mr. Rahman at the front desk signs in.",
    "Mrs. Maragatham has arrived. One tap checks her in.",
  ];
  const base = [
    { start: 0, end: 0.1 }, // leading silence
    { start: 0.6, end: 1.06 }, // the title's comma (longer than its end: 03's case)
    { start: 2.2, end: 2.6 }, // end of the title
    { start: 5.2, end: 5.65 }, // sentence
    { start: 6.4, end: 6.55 }, // a comma
    { start: 7.4, end: 7.85 }, // sentence
    { start: 9.5, end: 9.8 }, // trailing silence
  ];

  it("drops the title at the last pause in its first 4 s, then splits strictly", () => {
    const r = splitVoice({ pauses: base, duration: 9.8, lines });
    expect(r.ok).toBe(true);
    expect(r.method).toMatch(/^strict/);
    expect(r.title).toEqual({ start: 0.1, end: 2.2 });
    expect(r.lines).toEqual([
      { start: 2.6, end: 5.2 },
      { start: 5.65, end: 9.5 },
    ]);
  });

  it("falls back to the longest pauses only when they stand clearly apart and the lines fit", () => {
    // The second sentence pause is 0.32 s: under the strict bar, so the fallback decides.
    const short = base.map((p) =>
      p.start === 7.4 ? { start: 7.4, end: 7.72 } : p.start === 6.4 ? { start: 6.4, end: 6.65 } : p,
    );
    const r = splitVoice({ pauses: short, duration: 9.8, lines });
    expect(r.ok).toBe(false); // 0.32 s is not 1.5 × the 0.25 s comma
    const clear = short.map((p) => (p.start === 6.4 ? { start: 6.4, end: 6.5 } : p)); // comma 0.10 s
    const ok = splitVoice({ pauses: clear, duration: 9.8, lines });
    expect(ok.ok).toBe(true);
    expect(ok.method).toMatch(/^fallback/);
  });

  it("stops when a dash pause is as long as a sentence pause (04, 07b)", () => {
    const dash = base.map((p) => (p.start === 6.4 ? { start: 6.4, end: 6.85 } : p));
    const r = splitVoice({ pauses: dash, duration: 9.8, lines });
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/don't stand apart/);
  });
});
