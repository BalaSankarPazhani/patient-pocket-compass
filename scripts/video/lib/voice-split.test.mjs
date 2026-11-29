import { describe, expect, it } from "vitest";

import { parseSilences, splitLines } from "./voice-split.mjs";

describe("splitting a voice paragraph into its lines (spec 13 Part 1)", () => {
  const pauses = [
    { start: 0, end: 0.12 }, // leading silence
    { start: 2.54, end: 4.45 }, // line break
    { start: 6.1, end: 6.49 }, // a comma: short
    { start: 9.96, end: 11.05 }, // line break
    { start: 13.0, end: 13.3 }, // trailing silence
  ];

  it("cuts at pauses of at least 0.7 s, between the lead-in and the tail silence", () => {
    const r = splitLines({ pauses, duration: 13.3, count: 3 });
    expect(r.ok).toBe(true);
    expect(r.lines).toEqual([
      { start: 0.12, end: 2.54 },
      { start: 4.45, end: 9.96 },
      { start: 11.05, end: 13.0 },
    ]);
  });

  it("stops when the count doesn't match, and says what it found", () => {
    const r = splitLines({ pauses, duration: 13.3, count: 4 });
    expect(r.ok).toBe(false);
    expect(r.reason).toBe("2 pauses of ≥ 0.7 s, but 4 lines need 3");
    expect(r.breaks).toEqual(["2.54+1.91", "9.96+1.09"]);
  });

  it("reads silencedetect's output, an open silence running to the end", () => {
    const stderr =
      "[silencedetect @ 0x1] silence_start: 2.54\n[silencedetect @ 0x1] silence_end: 4.45 | silence_duration: 1.91\n" +
      "[silencedetect @ 0x1] silence_start: 13.0\n";
    expect(parseSilences(stderr, 13.3)).toEqual([
      { start: 2.54, end: 4.45 },
      { start: 13.0, end: 13.3 },
    ]);
  });
});
