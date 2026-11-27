import { describe, expect, it } from "vitest";

import * as app from "../../src/lib/mrn.ts";
import * as seed from "./mrn.mjs";

describe("the scripts' MRN rules are the app's (spec 12 A1)", () => {
  it("formats, steps, starts and writes the counter the same way", () => {
    expect(seed.MRN_LAST_URL).toBe(app.MRN_LAST_URL);
    expect(seed.MRN_COUNTER_IDENTIFIER).toEqual(app.MRN_COUNTER_IDENTIFIER);
    for (const n of [0, 1, 611, 898, 899, 900, 999, 1000, 9999]) {
      expect(seed.nextMrnNumber(n)).toBe(app.nextMrnNumber(n));
      expect(seed.formatMrn(n)).toBe(app.formatMrn(n));
    }
    const mrns = ["SWC-0110", "SWC-0563", "SWC-0901", "SWC-1002", "bad", null];
    expect(seed.counterStart(mrns)).toBe(app.counterStart(mrns));
    expect(seed.withCounterLast({ id: "c", meta: { versionId: "3" } }, 7)).toEqual(
      app.withCounterLast({ id: "c", meta: { versionId: "3" } }, 7),
    );
  });
});
