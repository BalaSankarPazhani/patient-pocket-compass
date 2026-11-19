import { describe, expect, it } from "vitest";

import { insertDictation } from "./dictation";

describe("insertDictation", () => {
  it("appends at the end with a space, and puts the caret after the words", () => {
    expect(insertDictation("Fever for 3 days", 16, " with chills")).toEqual({
      value: "Fever for 3 days with chills",
      caret: 28,
    });
  });

  it("inserts at the caret, adding spaces only where needed", () => {
    expect(insertDictation("Cough cold", 5, "and")).toEqual({ value: "Cough and cold", caret: 9 });
    expect(insertDictation("Cough ", 6, "and cold")).toEqual({
      value: "Cough and cold",
      caret: 14,
    });
    expect(insertDictation("", 0, " Throat congested ")).toEqual({
      value: "Throat congested",
      caret: 16,
    });
  });

  it("ignores empty speech and clamps a caret past the end", () => {
    expect(insertDictation("abc", 2, "  ")).toEqual({ value: "abc", caret: 2 });
    expect(insertDictation("abc", 99, "d")).toEqual({ value: "abc d", caret: 5 });
  });
});
