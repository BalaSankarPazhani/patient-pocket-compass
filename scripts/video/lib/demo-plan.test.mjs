import { describe, expect, it } from "vitest";

import {
  CARD_1A,
  CARD_1B,
  CARD_1C,
  CARD_5,
  CARD_6_LINE,
  CARD_6_URL,
  cardHtml,
  cueTimes,
  speechSpan,
  totalSeconds,
  xfadeOffsets,
} from "./demo-plan.mjs";

describe("the demo video's plan (spec 13 Part 4)", () => {
  it("joins segments with 0.5 s crossfades", () => {
    expect(xfadeOffsets([10, 20, 5])).toEqual([9.5, 29]);
    expect(totalSeconds([10, 20, 5])).toBe(34);
  });

  it("finds the speech between a leading and a trailing silence, and the pauses inside", () => {
    const span = speechSpan(
      [
        { start: 0, end: 1.9 },
        { start: 2.9, end: 3.8 },
        { start: 41.9, end: 43.55 },
      ],
      43.61,
    );
    expect(span.from).toBe(1.9);
    expect(span.to).toBe(41.9);
    expect(span.pauses).toHaveLength(1);
    expect(span.pauses[0].end).toBeCloseTo(1.9);
    expect(cueTimes(span.pauses, [0])).toEqual([1.9]);
    expect(() => cueTimes(span.pauses, [3])).toThrow(/no pause 3/);
  });

  it("puts the spec's words on the cards, exactly", () => {
    expect(cardHtml("1a")).toContain(CARD_1A);
    for (const l of CARD_1B) expect(cardHtml("1b")).toContain(l);
    expect(cardHtml("1c")).toContain(CARD_1C);
    expect(CARD_1C).toBe("Phoenix — the clinic's day, on FHIR");
    const two = cardHtml("5", 2);
    expect(two.match(/visibility:visible/g)).toHaveLength(2);
    expect(two).toContain(CARD_5[5]);
    expect(cardHtml("6", 0)).toContain(CARD_6_URL);
    expect(cardHtml("6", 0)).toMatch(/visibility:hidden">Demo passwords/);
    expect(CARD_6_LINE).toBe(
      "Demo passwords on the sign-in page · Show me on every page · 7 demo ABHAs in Help",
    );
  });
});
