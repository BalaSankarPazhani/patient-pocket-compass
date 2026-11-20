import { describe, expect, it } from "vitest";

import { MEDICINES, findMedicine, searchMedicines } from "./medicines";

const names = (query: string) => searchMedicines(query).map((m) => m.name);

describe("the medicine catalogue", () => {
  it("loads 110 medicines, each with a default dose", () => {
    expect(MEDICINES).toHaveLength(110);
    for (const m of MEDICINES) {
      expect(m.default.amount).toBeGreaterThan(0);
      expect(m.default.unit).toBeTruthy();
    }
  });
});

describe("searching medicines", () => {
  it("needs at least two characters", () => {
    expect(searchMedicines("")).toEqual([]);
    expect(searchMedicines("a")).toEqual([]);
    expect(searchMedicines(" a ")).toEqual([]);
  });

  it("matches the start of any word, ignoring case", () => {
    expect(names("amlo")[0]).toMatch(/^Amlodipine/);
    expect(names("AMLO")).toEqual(names("amlo"));
    expect(names("650")).toEqual(["Paracetamol 650 mg tablet"]);
    expect(names("moxi")).toEqual(["Moxifloxacin 0.5% eye drops"]);
  });

  it("does not match the middle of a word", () => {
    expect(names("lodipine")).toEqual([]);
  });

  it("puts names that start with the word first, then catalogue order", () => {
    const para = names("para");
    expect(para.slice(0, 3)).toEqual([
      "Paracetamol 500 mg tablet",
      "Paracetamol 650 mg tablet",
      "Paracetamol 250 mg/5 mL syrup",
    ]);
    // A combination with paracetamol second comes after.
    expect(para).toContain("Aceclofenac 100 mg + paracetamol 325 mg tablet");
    expect(para.indexOf("Aceclofenac 100 mg + paracetamol 325 mg tablet")).toBeGreaterThan(2);
  });

  it("needs every typed word to match", () => {
    expect(names("para 500")).toEqual(["Paracetamol 500 mg tablet"]);
    expect(names("eye drops").every((n) => /eye drops/.test(n))).toBe(true);
  });

  it("reads numbers with commas and decimals as written", () => {
    expect(names("60000")).toEqual(["Cholecalciferol 60,000 IU sachet"]);
    expect(names("0.5%").length).toBeGreaterThan(0);
  });

  it("returns at most eight", () => {
    expect(searchMedicines("tablet")).toHaveLength(8);
    expect(searchMedicines("tablet", 3)).toHaveLength(3);
  });

  it("finds a medicine by its exact name", () => {
    expect(findMedicine("paracetamol 650 mg TABLET")?.id).toBe("m002");
    expect(findMedicine("Paracetamol")).toBeNull();
  });
});
