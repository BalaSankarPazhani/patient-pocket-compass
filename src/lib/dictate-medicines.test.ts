import { describe, expect, it } from "vitest";

import { dictateMedicines, parseMedicine, splitMedicines } from "./dictate-medicines";

/** The row in the words the doctor would check: drug · amount unit · how · food · site · days. */
function summary(phrase: string) {
  const { medicine: m, unparsed } = parseMedicine(phrase);
  const d = m.dosage;
  const how =
    d.how === "pattern"
      ? d.pattern.join("-")
      : d.how === "hours"
        ? `every ${d.everyHours} h`
        : d.how;
  return {
    drug: m.drug,
    catalogue: m.catalogueId !== null,
    dose: `${d.amount} ${d.unit}`,
    how,
    food: d.food,
    site: d.site,
    days: d.duration === "continue" ? "continue" : d.days,
    unparsed,
  };
}

describe("splitting an utterance (spec 07 G2)", () => {
  it("splits on next / next medicine / sentence ends", () => {
    expect(
      splitMedicines(
        "Amlodipine 5 mg, one zero zero, after food, thirty days. Next. Paracetamol 650 SOS for three days. Next medicine cetirizine at night",
      ),
    ).toEqual([
      "Amlodipine 5 mg, one zero zero, after food, thirty days",
      "Paracetamol 650 SOS for three days",
      "cetirizine at night",
    ]);
  });
});

describe("one medicine per phrase (spec 07 G2)", () => {
  it.each([
    // The spec's three examples.
    [
      "Amlodipine 5 mg, one zero zero, after food, thirty days",
      { drug: "Amlodipine 5 mg tablet", how: "1-0-0", food: "after", days: "30", dose: "1 tablet" },
    ],
    [
      "Paracetamol 650 SOS for three days",
      { drug: "Paracetamol 650 mg tablet", how: "sos", days: "3", food: "after" },
    ],
    [
      "Moxifloxacin eye drops one drop left eye four times a day five days",
      {
        drug: "Moxifloxacin 0.5% eye drops",
        how: "every 6 h",
        site: "left-eye",
        days: "5",
        dose: "1 drop",
        food: null,
      },
    ],
    // Each "how often" form.
    [
      "Metformin 500 one dash zero dash one after food",
      { drug: "Metformin 500 mg tablet", how: "1-0-1" },
    ],
    ["Metformin 500 1-0-1 for thirty days", { how: "1-0-1", days: "30" }],
    [
      "Pantoprazole 40 once a day before food fourteen days",
      { drug: "Pantoprazole 40 mg tablet", how: "1-0-0", food: "before", days: "14" },
    ],
    ["Telmisartan 40 daily", { drug: "Telmisartan 40 mg tablet", how: "1-0-0" }],
    [
      "Amoxicillin 500 capsule twice a day five days",
      { drug: "Amoxicillin 500 mg capsule", how: "1-0-1", dose: "1 capsule" },
    ],
    ["Amoxicillin 500 thrice a day", { how: "1-1-1" }],
    [
      "Ibuprofen 400 three times a day after food",
      { drug: "Ibuprofen 400 mg tablet", how: "1-1-1" },
    ],
    [
      "Cetirizine at night for five days",
      { drug: "Cetirizine 10 mg tablet", how: "bedtime", days: "5" },
    ],
    [
      "Atorvastatin 10 at bedtime, continue",
      { drug: "Atorvastatin 10 mg tablet", how: "bedtime", days: "continue" },
    ],
    ["Paracetamol 650 every eight hours for 3 days", { how: "every 8 h", days: "3" }],
    ["Paracetamol 650 when needed", { how: "sos", days: "3" }],
    [
      "Salbutamol inhaler two puffs as needed",
      { drug: "Salbutamol 100 mcg inhaler", how: "sos", dose: "2 puff", days: "continue" },
    ],
    ["Azithromycin 500 once", { drug: "Azithromycin 500 mg tablet", how: "once" }],
    // Durations.
    ["Pantoprazole 40 before breakfast for two weeks", { days: "14", food: "before" }],
    ["Levocetirizine for a week", { drug: "Levocetirizine 5 mg tablet", days: "7" }],
    ["Metformin 500 one zero one after food a month", { days: "30" }],
    ["Metformin 500 one zero one long term", { days: "continue" }],
    // Number words: half and one and a half; strength the Indian way.
    ["Amlodipine 5 half tablet one zero zero", { dose: "0.5 tablet", how: "1-0-0" }],
    [
      "Paracetamol six fifty one and a half tablet SOS",
      { drug: "Paracetamol 650 mg tablet", dose: "1.5 tablet", how: "sos" },
    ],
    [
      "Paracetamol 650 one zero one empty stomach",
      { drug: "Paracetamol 650 mg tablet", how: "1-0-1", food: "empty" },
    ],
    // Ear drops, both ears.
    [
      "Ciprofloxacin ear drops three drops both ears three times a day",
      { drug: "Ciprofloxacin 0.3% ear drops", site: "both-ears", dose: "3 drop", how: "1-1-1" },
    ],
  ] as const)("%s", (phrase, expected) => {
    expect(summary(phrase)).toMatchObject(expected);
  });

  it("uses the catalogue's default for anything not said (no duration, no food)", () => {
    expect(summary("Metformin 500")).toMatchObject({
      drug: "Metformin 500 mg tablet",
      dose: "1 tablet",
      how: "1-0-1",
      food: "after",
      days: "30",
      unparsed: [],
    });
  });

  it("keeps an unknown name as free text, with what it understood", () => {
    expect(summary("Zyloxin 10 mg twice a day for 5 days")).toMatchObject({
      drug: "Zyloxin 10 mg",
      catalogue: false,
      how: "1-0-1",
      days: "5",
      dose: " dose",
    });
  });

  it("shows the words it didn't understand", () => {
    expect(summary("Amlodipine 5 one zero zero with lukewarm water").unparsed).toEqual([
      "lukewarm",
      "water",
    ]);
    // An interval the row can't hold is reported, not invented.
    expect(summary("Paracetamol 650 every 5 hours").unparsed).toContain("every 5 hours");
  });

  it("forgives a near miss on a long name", () => {
    expect(summary("Amlodepine 5 one zero zero").drug).toBe("Amlodipine 5 mg tablet");
  });

  it("never puts a site on a medicine that has none", () => {
    expect(summary("Paracetamol 650 left eye").site).toBeNull();
  });
});

describe("two medicines in one utterance", () => {
  it("gives a row each, in order", () => {
    const rows = dictateMedicines(
      "Amlodipine 5 mg one zero zero thirty days next Paracetamol 650 SOS three days",
    );
    expect(rows.map((r) => r.medicine.drug)).toEqual([
      "Amlodipine 5 mg tablet",
      "Paracetamol 650 mg tablet",
    ]);
    expect(rows[1]!.heard).toBe("Paracetamol 650 SOS three days");
    expect(dictateMedicines("Next.")).toEqual([]);
  });
});
