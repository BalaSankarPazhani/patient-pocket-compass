import { describe, expect, it } from "vitest";

import { practiceSearch, rangeKeyOf, rangeSearch } from "./practice-search";

describe("Practice's period in the address (spec 12 C-2)", () => {
  it("reads 7 and 90 as numbers (what the router parses from ?range=7), and old quoted strings", () => {
    expect(practiceSearch(7)).toEqual({ range: 7 });
    expect(practiceSearch(90)).toEqual({ range: 90 });
    expect(practiceSearch("7")).toEqual({ range: 7 });
    expect(practiceSearch(30)).toEqual({});
    expect(practiceSearch("abc")).toEqual({});
    expect(practiceSearch(undefined)).toEqual({});
  });

  it("round-trips with the buttons", () => {
    for (const key of ["7", "30", "90"] as const) {
      expect(rangeKeyOf(rangeSearch(key).range)).toBe(key);
    }
  });
});
