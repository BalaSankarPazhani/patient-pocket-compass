import { describe, expect, it } from "vitest";

import {
  alignSentences,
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
    const blip = speechSpan(
      [
        { start: 5, end: 5.4 },
        { start: 5.55, end: 6 },
      ],
      10,
    );
    expect(blip.pauses).toEqual([{ start: 5, end: 6 }]);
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

describe("aligning sentences to a recording (spec 13 Part 4)", () => {
  const text = "One two. Three four five six. Seven.";
  const pauses = [{ start: 2.0, end: 2.5 }];
  it("snaps to a clear pause, else a near breath, else stays proportional", () => {
    const [first, second, third] = alignSentences({
      text,
      starts: ["One", "Three", "Seven"],
      pauses,
      breaths: [{ start: 7.5, end: 7.7 }],
      speech: 9,
    });
    expect(first).toMatchObject({ t: 0, method: "start" });
    expect(second).toMatchObject({ t: 2.5, method: "pause" });
    expect(third.method).toBe("breath");
    expect(third.t).toBe(7.7);
    const alone = alignSentences({ text, starts: ["Seven"], pauses, speech: 9 })[0];
    expect(alone.method).toBe("proportional");
    expect(alone.t).toBeCloseTo(2.5 + ((text.indexOf("Seven") / text.length) * 8.5 - 2.0), 5);
    expect(() => alignSentences({ text, starts: ["Nine"], pauses, speech: 9 })).toThrow(
      /not in the text/,
    );
  });
});
