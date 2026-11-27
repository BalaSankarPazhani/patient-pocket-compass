import { describe, expect, it } from "vitest";

import { credentialsLine } from "./clinic-settings";
import { slipMedicineLine } from "./visit-record";
import {
  buildDosageInstruction,
  plainDoseWords,
  withPlainPattern,
  checkDosage,
  dosageFromDefault,
  dosageText,
  emptyDosage,
  formatAmount,
  isDosageEmpty,
  parseHalf,
  patientInstruction,
  type Dosage,
  type DosageDraft,
} from "./dosage";
import { findMedicine } from "./medicines";

const UCUM = "http://unitsofmeasure.org";

const base: Dosage = {
  amount: 1,
  unit: "tablet",
  how: "pattern",
  pattern: [1, 0, 1],
  everyHours: null,
  food: "after",
  site: null,
  route: "oral",
  days: 5,
  continue: false,
};
const dose = (patch: Partial<Dosage>): Dosage => ({ ...base, ...patch });
const draft = (patch: Partial<DosageDraft>): DosageDraft => ({ ...emptyDosage(), ...patch });

/** The catalogue medicine's default, checked. */
function fromCatalogue(name: string, patch: Partial<DosageDraft> = {}) {
  const m = findMedicine(name)!;
  return checkDosage({ ...dosageFromDefault(m.default, m.route), ...patch }, m.route);
}

describe("half amounts", () => {
  it("reads whole and half numbers", () => {
    expect(parseHalf("")).toBeNull();
    expect(parseHalf("1")).toBe(1);
    expect(parseHalf("0.5")).toBe(0.5);
    expect(parseHalf(".5")).toBe(0.5);
    expect(parseHalf("1.5")).toBe(1.5);
    expect(parseHalf("½")).toBe(0.5);
    expect(parseHalf("1½")).toBe(1.5);
    expect(parseHalf("0.25")).toBeNaN();
    expect(parseHalf("one")).toBeNaN();
  });

  it("shows halves as ½", () => {
    expect(formatAmount(0.5)).toBe("½");
    expect(formatAmount(1.5)).toBe("1½");
    expect(formatAmount(2)).toBe("2");
  });
});

describe("the sentence and the patient's instruction", () => {
  it("pattern with food and days", () => {
    expect(dosageText(base)).toBe("1 tablet · 1-0-1 · after food · 5 days");
    expect(patientInstruction(base)).toBe(
      "Take 1 tablet in the morning and 1 at night, after food, for 5 days",
    );
  });

  it("half doses", () => {
    const d = dose({ pattern: [0.5, 0, 0.5], food: null, days: 1 });
    expect(dosageText(d)).toBe("1 tablet · ½-0-½ · 1 day");
    expect(patientInstruction(d)).toBe("Take ½ tablet in the morning and ½ at night, for 1 day");
    expect(dosageText(dose({ amount: 0.5, pattern: [1, 1, 1] }))).toBe(
      "½ tablet · 1-1-1 · after food · 5 days",
    );
    expect(patientInstruction(dose({ pattern: [1, 1, 0.5] }))).toBe(
      "Take 1 tablet in the morning, 1 in the afternoon and ½ at night, after food, for 5 days",
    );
  });

  it("an eye drop every 6 hours", () => {
    const d = dose({
      unit: "drop",
      how: "hours",
      pattern: null,
      everyHours: 6,
      food: null,
      site: "left-eye",
      route: "ophthalmic",
    });
    expect(dosageText(d)).toBe("1 drop · left eye · every 6 hours · 5 days");
    expect(patientInstruction(d)).toBe("Put 1 drop in the left eye every 6 hours, for 5 days");
    expect(patientInstruction({ ...d, site: "both-eyes", amount: 2 })).toBe(
      "Put 2 drops in both eyes every 6 hours, for 5 days",
    );
  });

  it("an SOS inhaler, long-term", () => {
    const d = dose({
      amount: 2,
      unit: "puff",
      how: "sos",
      pattern: null,
      food: null,
      route: "inhalation",
      days: null,
      continue: true,
    });
    expect(dosageText(d)).toBe("2 puffs · when needed (SOS) · continue");
    expect(patientInstruction(d)).toBe(
      "Inhale 2 puffs when needed, until the doctor tells you to stop",
    );
    expect(dosageText({ ...d, continue: false })).toBe("2 puffs · when needed (SOS)");
  });

  it("bedtime, weekly and once", () => {
    expect(
      dosageText(
        dose({ amount: 10, unit: "unit", how: "bedtime", pattern: null, food: null, days: 30 }),
      ),
    ).toBe("10 units · at bedtime · 30 days");
    const weekly = dose({ unit: "sachet", how: "weekly", pattern: null, days: 56 });
    expect(dosageText(weekly)).toBe("1 sachet · once a week · after food · 56 days");
    expect(patientInstruction(weekly)).toBe("Take 1 sachet once a week, after food, for 56 days");
    const once = dose({
      amount: 0.5,
      unit: "mL",
      how: "once",
      pattern: null,
      food: null,
      route: "intramuscular",
      days: null,
    });
    expect(dosageText(once)).toBe("½ mL · once");
    expect(patientInstruction(once)).toBe("Inject ½ mL once");
  });

  it("a free-text medicine's generic dose", () => {
    const d = dose({ unit: "dose", route: null, pattern: [1, 0, 0], food: "empty", days: null });
    expect(dosageText(d)).toBe("1 dose · 1-0-0 · on an empty stomach");
    expect(patientInstruction(d)).toBe("Take 1 dose in the morning, on an empty stomach");
  });
});

describe("filling the row from the catalogue", () => {
  it("copies the default dose", () => {
    expect(dosageFromDefault(findMedicine("Paracetamol 650 mg tablet")!.default, "oral")).toEqual({
      amount: "1",
      unit: "tablet",
      how: "pattern",
      pattern: ["1", "0", "1"],
      everyHours: 6,
      food: "after",
      site: null,
      duration: "days",
      days: "3",
    });
  });

  it("each kind of default", () => {
    expect(fromCatalogue("Paracetamol 250 mg/5 mL syrup").value).toMatchObject({
      amount: 5,
      unit: "mL",
      how: "hours",
      everyHours: 6,
      food: "after",
    });
    expect(fromCatalogue("Salbutamol 100 mcg inhaler").value).toMatchObject({
      how: "sos",
      continue: true,
      days: null,
      food: null,
    });
    expect(fromCatalogue("Insulin glargine 100 U/mL pen").value).toMatchObject({
      how: "bedtime",
      unit: "unit",
      amount: 10,
    });
    expect(fromCatalogue("Cholecalciferol 60,000 IU sachet").value?.how).toBe("weekly");
    expect(fromCatalogue("Tetanus toxoid 0.5 mL injection").value).toMatchObject({
      how: "once",
      amount: 0.5,
    });
  });

  it("needs the doctor to choose the eye or ear; the nose is the only nasal site", () => {
    expect(fromCatalogue("Moxifloxacin 0.5% eye drops").errors).toEqual({
      site: "Choose the eye.",
    });
    expect(fromCatalogue("Ciprofloxacin 0.3% ear drops").errors).toEqual({
      site: "Choose the ear.",
    });
    expect(fromCatalogue("Moxifloxacin 0.5% eye drops", { site: "left-eye" }).value?.site).toBe(
      "left-eye",
    );
    // An ear site on an eye drop doesn't count.
    expect(fromCatalogue("Moxifloxacin 0.5% eye drops", { site: "left-ear" }).errors.site).toBe(
      "Choose the eye.",
    );
    expect(fromCatalogue("Fluticasone 50 mcg nasal spray").value?.site).toBe("nose");
  });

  it("drops food for non-oral routes", () => {
    expect(
      checkDosage(draft({ amount: "1", pattern: ["1", "", ""], food: "after" }), "topical").value
        ?.food,
    ).toBeNull();
  });
});

describe("checking the row", () => {
  it("an empty row is empty", () => {
    expect(isDosageEmpty(emptyDosage())).toBe(true);
    expect(isDosageEmpty(draft({ days: "5" }))).toBe(false);
  });

  it("needs an amount and at least one dose in the pattern", () => {
    expect(checkDosage(emptyDosage(), "oral").errors).toEqual({
      amount: "Enter the amount, e.g. 1 or 0.5.",
      pattern: "Enter at least one dose, e.g. 1-0-1.",
    });
    expect(checkDosage(draft({ amount: "0.3", pattern: ["1", "x", ""] }), "oral").errors).toEqual({
      amount: "Use a whole or half amount, e.g. 1 or 0.5.",
      pattern: "Use whole or half amounts, e.g. 1-0-1 or 0.5-0-0.5.",
    });
    // A blank slot counts as 0; other kinds need no pattern.
    expect(
      checkDosage(draft({ amount: "1", pattern: ["1", "", ""] }), "oral").value?.pattern,
    ).toEqual([1, 0, 0]);
    expect(checkDosage(draft({ amount: "2", how: "sos" }), "oral").value?.pattern).toBeNull();
  });

  it("days are optional, whole and 1–365; Continue ignores them", () => {
    const ok = draft({ amount: "1", pattern: ["1", "0", "0"] });
    expect(checkDosage({ ...ok, days: "" }, "oral").value?.days).toBeNull();
    expect(checkDosage({ ...ok, days: "0" }, "oral").errors.days).toBeTruthy();
    expect(checkDosage({ ...ok, days: "2.5" }, "oral").errors.days).toBeTruthy();
    expect(checkDosage({ ...ok, days: "366" }, "oral").errors.days).toBeTruthy();
    expect(checkDosage({ ...ok, duration: "continue", days: "x" }, "oral").value).toMatchObject({
      continue: true,
      days: null,
    });
  });
});

describe("the FHIR Dosage", () => {
  it("pattern after food: PC codes, frequency, period, bounds and a tablet dose", () => {
    expect(buildDosageInstruction(base)).toEqual({
      text: "1 tablet · 1-0-1 · after food · 5 days",
      patientInstruction: "Take 1 tablet in the morning and 1 at night, after food, for 5 days",
      timing: {
        repeat: {
          frequency: 2,
          period: 1,
          periodUnit: "d",
          when: ["PCM", "PCV"],
          boundsDuration: { value: 5, unit: "d", system: UCUM, code: "d" },
        },
      },
      route: {
        coding: [{ system: "http://snomed.info/sct", code: "26643006", display: "Oral route" }],
        text: "Oral route",
      },
      doseAndRate: [{ doseQuantity: { value: 1, unit: "tablet" } }],
    });
  });

  it("before food, no food and empty stomach", () => {
    const when = (d: Dosage) => buildDosageInstruction(d).timing?.repeat["when"];
    expect(when(dose({ food: "before", pattern: [1, 1, 1] }))).toEqual(["ACM", "ACD", "ACV"]);
    expect(when(dose({ food: null, pattern: [1, 1, 1] }))).toEqual(["MORN", "AFT", "EVE"]);
    const empty = buildDosageInstruction(dose({ food: "empty", pattern: [1, 0, 0] }));
    expect(empty.timing?.repeat["when"]).toEqual(["ACM"]);
    expect(empty.additionalInstruction).toEqual([{ text: "On an empty stomach" }]);
  });

  it("every N hours, weekly, once and bedtime", () => {
    const repeat = (d: Partial<Dosage>) =>
      buildDosageInstruction(dose({ pattern: null, days: null, food: null, ...d })).timing?.repeat;
    expect(repeat({ how: "hours", everyHours: 8 })).toEqual({
      frequency: 1,
      period: 8,
      periodUnit: "h",
    });
    expect(repeat({ how: "weekly" })).toEqual({ frequency: 1, period: 1, periodUnit: "wk" });
    expect(repeat({ how: "once" })).toEqual({ count: 1 });
    expect(repeat({ how: "bedtime" })).toEqual({
      frequency: 1,
      period: 1,
      periodUnit: "d",
      when: ["HS"],
    });
  });

  it("food the timing can't carry becomes an additional instruction", () => {
    const d = buildDosageInstruction(dose({ how: "hours", everyHours: 6, pattern: null }));
    expect(d.additionalInstruction).toEqual([{ text: "After food" }]);
  });

  it("SOS: asNeeded, no timing unless there are days; Continue has no bounds", () => {
    const sos = buildDosageInstruction(
      dose({
        how: "sos",
        pattern: null,
        amount: 2,
        unit: "puff",
        route: "inhalation",
        food: null,
        days: null,
        continue: true,
      }),
    );
    expect(sos.asNeededBoolean).toBe(true);
    expect(sos.timing).toBeUndefined();
    expect(sos.doseAndRate).toEqual([{ doseQuantity: { value: 2, unit: "puffs" } }]);
    const withDays = buildDosageInstruction(dose({ how: "sos", pattern: null, days: 3 }));
    expect(withDays.timing?.repeat).toEqual({
      boundsDuration: { value: 3, unit: "d", system: UCUM, code: "d" },
    });
  });

  it("an eye drop: site and route in SNOMED, drops in UCUM", () => {
    const d = buildDosageInstruction(
      dose({
        unit: "drop",
        how: "hours",
        everyHours: 6,
        pattern: null,
        food: null,
        site: "right-eye",
        route: "ophthalmic",
      }),
    );
    expect(d.site).toEqual({
      coding: [
        {
          system: "http://snomed.info/sct",
          code: "1290032005",
          display: "Structure of right eye proper",
        },
      ],
      text: "Right eye",
    });
    expect(d.route?.coding[0]?.code).toBe("54485002");
    expect(d.doseAndRate).toEqual([
      { doseQuantity: { value: 1, unit: "drop", system: UCUM, code: "[drp]" } },
    ]);
  });

  it("mL and units have UCUM codes; the dose is amount × the pattern's number", () => {
    const ml = buildDosageInstruction(dose({ amount: 5, unit: "mL", pattern: [1, 1, 1] }));
    expect(ml.doseAndRate?.[0]?.doseQuantity).toEqual({
      value: 5,
      unit: "mL",
      system: UCUM,
      code: "mL",
    });
    const units = buildDosageInstruction(
      dose({ amount: 10, unit: "unit", how: "bedtime", pattern: null }),
    );
    expect(units.doseAndRate?.[0]?.doseQuantity).toEqual({
      value: 10,
      unit: "units",
      system: UCUM,
      code: "[iU]",
    });
    expect(
      buildDosageInstruction(dose({ amount: 3, unit: "drop", pattern: [1, 1, 1] })).doseAndRate?.[0]
        ?.doseQuantity.value,
    ).toBe(3);
  });

  it("a pattern with different numbers keeps its dose in the text only", () => {
    const d = buildDosageInstruction(dose({ pattern: [1, 0, 0.5] }));
    expect(d.doseAndRate).toBeUndefined();
    expect(d.text).toBe("1 tablet · 1-0-½ · after food · 5 days");
    expect(d.timing?.repeat["frequency"]).toBe(2);
  });

  it("a free-text medicine has no route", () => {
    expect(buildDosageInstruction(dose({ route: null, unit: "dose" })).route).toBeUndefined();
  });
});

describe("the slip's plain words (spec 12 A4)", () => {
  const base: Dosage = {
    amount: 1,
    unit: "tablet",
    how: "pattern",
    pattern: [1, 0, 1],
    everyHours: null,
    food: "after",
    site: null,
    route: "oral",
    days: 30,
    continue: false,
  };

  it("says every pattern in words, with its food", () => {
    const cases: [[number, number, number], string][] = [
      [[1, 0, 0], "morning"],
      [[0, 1, 0], "afternoon"],
      [[0, 0, 1], "night"],
      [[1, 1, 0], "morning and afternoon"],
      [[1, 0, 1], "morning and night"],
      [[0, 1, 1], "afternoon and night"],
      [[1, 1, 1], "morning, afternoon and night"],
      [[0.5, 0, 0.5], "morning and night"],
      [[2, 0, 1], "morning and night"],
      [[1.5, 0, 0], "morning"],
    ];
    for (const [pattern, words] of cases) {
      for (const food of ["after", "before", "empty", null] as const) {
        const sentence = dosageText({ ...base, pattern, food });
        const foodText = {
          after: "after food",
          before: "before food",
          empty: "on an empty stomach",
        };
        const plain = food ? `${words} · ${foodText[food]}` : words;
        const out = withPlainPattern(sentence);
        expect(out, sentence).toContain(`(${plain})`);
        // The food is said once, inside the explanation.
        if (food) expect(out.split(foodText[food]).length - 1).toBe(1);
      }
    }
    expect(withPlainPattern(dosageText(base))).toBe(
      "1 tablet · 1-0-1 (morning and night · after food) · 30 days",
    );
    expect(plainDoseWords("½-0-½", "after food")).toBe("morning and night · after food");
  });

  it("leaves the frequencies that are already words as they are", () => {
    const others: Partial<Dosage>[] = [
      { how: "hours", everyHours: 6, pattern: null },
      { how: "sos", pattern: null, food: null },
      { how: "bedtime", pattern: null, food: null },
      { how: "weekly", pattern: null },
      { how: "once", pattern: null, food: null },
      { how: "pattern", pattern: [1, 0, 1], continue: true, days: null },
    ];
    for (const o of others.slice(0, 5)) {
      const sentence = dosageText({ ...base, ...o });
      expect(withPlainPattern(sentence)).toBe(sentence);
    }
    expect(withPlainPattern(dosageText({ ...base, ...others[5] }))).toBe(
      "1 tablet · 1-0-1 (morning and night · after food) · continue",
    );
  });

  it("goes with medicineLine on the slip", () => {
    expect(slipMedicineLine({ dosage: "1 tablet · 1-0-1 · after food", days: 30 })).toBe(
      "1 tablet · 1-0-1 (morning and night · after food) · 30 days",
    );
    expect(credentialsLine({ qualifications: ["MBBS"], registration: "DEMO-0001" })).toBe(
      "MBBS · Reg. No. DEMO-0001",
    );
    expect(
      credentialsLine({ qualifications: ["MBBS", "MD (General Medicine)"], registration: "" }),
    ).toBe("MBBS, MD (General Medicine)");
  });
});
