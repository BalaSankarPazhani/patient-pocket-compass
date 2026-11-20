import { describe, expect, it } from "vitest";

import {
  groupLabs,
  type ConditionRow,
  type FhirResource,
  type MedicationRow,
  type TileKey,
  type TileReading,
  type VitalTile,
} from "./clinical";
import {
  MAX_REMINDERS,
  checkDuringVisit,
  frequencyText,
  reminderActions,
  reminderReasons,
  runRule,
  type Reminder,
  type ReminderId,
  type ReminderInput,
} from "./reminders";

const TODAY = "2026-11-22";

const problem = (id: string, name: string, code: string | null, onset = "2020-01-01") =>
  ({ id, name, code, onset, clinicalStatus: "active" }) satisfies ConditionRow;
const med = (id: string, name: string, dosage: string | null = null, status = "active") =>
  ({ id, name, status, dosage }) satisfies MedicationRow;
const lab = (code: string, value: number, unit: string, date: string): FhirResource => ({
  resourceType: "Observation",
  id: `${code}-${date}`,
  status: "final",
  code: { coding: [{ system: "http://loinc.org", code }] },
  effectiveDateTime: date,
  valueQuantity: { value, unit },
});
const reading = (date: string, ...values: number[]): TileReading => ({
  date,
  time: Date.parse(date),
  values,
  unit: "",
});
const tiles = (entries: Partial<Record<TileKey, [TileReading | null, TileReading | null]>>) =>
  Object.entries(entries).map(([key, [today, last]]) => ({ key, today, last }) as VitalTile);

const DIABETES = problem("c-dm", "Type 2 diabetes mellitus", "44054006", "2016-04-11");
const PREDIABETES = problem("c-pre", "Prediabetes", "714628002", "2021-03-09");
const HTN = problem("c-htn", "Essential hypertension", "59621000");
const CKD = problem("c-ckd", "Chronic kidney disease stage 3", "433144002");

function input(overrides: Partial<ReminderInput> = {}): ReminderInput {
  return {
    today: TODAY,
    birthDate: "1980-01-01",
    problems: [],
    medications: [],
    labs: [],
    tiles: [],
    smoking: null,
    tempUnit: "C",
    ...overrides,
  };
}

describe("R1 HbA1c due", () => {
  it("fires for prediabetes with no HbA1c in 12 months, citing the last one", () => {
    const r = runRule(
      "R1",
      input({
        problems: [PREDIABETES],
        labs: groupLabs([lab("4548-4", 6.2, "%", "2023-02-18")]),
      }),
    );
    expect(r?.title).toBe("HbA1c due");
    expect(r?.why).toBe("Prediabetes since Mar 2021; last HbA1c 6.2 % on 18 Feb 2023");
    expect(r?.sources.map((s) => s.kind)).toEqual(["condition", "lab"]);
  });

  it("fires for diabetes after 6 months, and when there is no HbA1c at all", () => {
    expect(
      runRule(
        "R1",
        input({ problems: [DIABETES], labs: groupLabs([lab("4548-4", 7.4, "%", "2026-04-15")]) }),
      ),
    ).not.toBeNull();
    expect(runRule("R1", input({ problems: [DIABETES] }))?.why).toBe(
      "Type 2 diabetes mellitus since Apr 2016; no HbA1c on record",
    );
  });

  it("doesn't fire with a recent HbA1c or without (pre)diabetes", () => {
    const labs = groupLabs([lab("4548-4", 8.6, "%", "2026-08-21")]);
    expect(runRule("R1", input({ problems: [DIABETES], labs }))).toBeNull();
    expect(
      runRule(
        "R1",
        input({ problems: [PREDIABETES], labs: groupLabs([lab("4548-4", 6, "%", "2026-01-10")]) }),
      ),
    ).toBeNull();
    expect(runRule("R1", input({ problems: [HTN] }))).toBeNull();
  });
});

describe("R2 HbA1c rising", () => {
  it("fires when each of the last three is higher than the one before", () => {
    const labs = groupLabs([
      lab("4548-4", 7.6, "%", "2025-11-12"),
      lab("4548-4", 8.1, "%", "2026-05-08"),
      lab("4548-4", 8.6, "%", "2026-08-21"),
    ]);
    expect(runRule("R2", input({ labs }))?.why).toBe("7.6 → 8.1 → 8.6 % (Nov 2025 – Aug 2026)");
  });

  it("doesn't fire for a fall, a plateau or fewer than three values", () => {
    const falling = groupLabs([
      lab("4548-4", 9.1, "%", "2025-01-01"),
      lab("4548-4", 8.1, "%", "2025-06-01"),
      lab("4548-4", 8.6, "%", "2026-01-01"),
    ]);
    expect(runRule("R2", input({ labs: falling }))).toBeNull();
    const two = groupLabs([
      lab("4548-4", 9.1, "%", "2025-10-08"),
      lab("4548-4", 7.4, "%", "2026-04-15"),
    ]);
    expect(runRule("R2", input({ labs: two }))).toBeNull();
  });
});

describe("R3 kidney function due", () => {
  it("fires with the newer of creatinine and eGFR when older than 12 months", () => {
    const labs = groupLabs([
      lab("2160-0", 1.3, "mg/dL", "2024-02-19"),
      lab("33914-3", 41, "mL/min/1.73m2", "2024-02-19"),
    ]);
    expect(runRule("R3", input({ problems: [CKD], labs }))?.why).toBe(
      "Last eGFR 41 on 19 Feb 2024",
    );
  });

  it("fires for hypertension with nothing on record", () => {
    expect(runRule("R3", input({ problems: [HTN] }))?.why).toBe(
      "No creatinine or eGFR on record (essential hypertension)",
    );
  });

  it("counts Synthea's creatinine code, and doesn't fire within 12 months", () => {
    const labs = groupLabs([lab("38483-4", 0.9, "mg/dL", "2026-05-08")]);
    expect(runRule("R3", input({ problems: [DIABETES], labs }))).toBeNull();
    expect(runRule("R3", input({ problems: [] }))).toBeNull();
  });
});

describe("R4 BP above target", () => {
  it("fires for hypertension with today's BP at or above 140/90", () => {
    const t = tiles({ bloodPressure: [reading(TODAY, 148, 92), reading("2026-05-16", 138, 86)] });
    expect(runRule("R4", input({ problems: [HTN], tiles: t }))?.why).toBe(
      "Today 148/92; last 138/86",
    );
    const diastolicOnly = tiles({ bloodPressure: [reading(TODAY, 132, 90), null] });
    expect(runRule("R4", input({ problems: [HTN], tiles: diastolicOnly }))?.why).toBe(
      "Today 132/90",
    );
  });

  it("doesn't fire below target, without hypertension or without today's BP", () => {
    expect(
      runRule(
        "R4",
        input({
          problems: [HTN],
          tiles: tiles({ bloodPressure: [reading(TODAY, 138, 80), null] }),
        }),
      ),
    ).toBeNull();
    expect(
      runRule("R4", input({ tiles: tiles({ bloodPressure: [reading(TODAY, 160, 100), null] }) })),
    ).toBeNull();
    expect(
      runRule(
        "R4",
        input({
          problems: [HTN],
          tiles: tiles({ bloodPressure: [null, reading("2026-01-01", 160, 100)] }),
        }),
      ),
    ).toBeNull();
  });
});

describe("R5 low oxygen saturation", () => {
  it("fires below 94 % today", () => {
    const t = tiles({ oxygenSaturation: [reading(TODAY, 91), reading("2026-06-18", 94)] });
    expect(runRule("R5", input({ tiles: t }))?.why).toBe("Today 91 %; 94 % on 18 Jun 2026");
  });
  it("doesn't fire at 94 %", () => {
    const t = tiles({ oxygenSaturation: [reading(TODAY, 94), null] });
    expect(runRule("R5", input({ tiles: t }))).toBeNull();
  });
});

describe("R6 fever while on an NSAID", () => {
  const fever = tiles({ temperature: [reading(TODAY, 39.2), null] });
  it("fires for 38 °C or more with an active NSAID, in the device's unit", () => {
    const meds = [med("m1", "Naproxen 250 mg tablet", "when needed for migraine")];
    expect(runRule("R6", input({ tiles: fever, medications: meds }))?.why).toBe(
      "39.2 °C today; naproxen on the list — consider dengue season",
    );
    expect(runRule("R6", input({ tiles: fever, medications: meds, tempUnit: "F" }))?.why).toBe(
      "102.6 °F today; naproxen on the list — consider dengue season",
    );
  });

  it("doesn't count cardiac aspirin, a finished course, or a normal temperature", () => {
    expect(
      runRule("R6", input({ tiles: fever, medications: [med("a", "Aspirin 75 mg tablet")] })),
    ).toBeNull();
    expect(
      runRule("R6", input({ tiles: fever, medications: [med("a", "Aspirin 325 mg tablet")] })),
    ).not.toBeNull();
    expect(
      runRule(
        "R6",
        input({ tiles: fever, medications: [med("d", "Diclofenac 50 mg", null, "completed")] }),
      ),
    ).toBeNull();
    const normal = tiles({ temperature: [reading(TODAY, 37.9), null] });
    expect(
      runRule("R6", input({ tiles: normal, medications: [med("i", "Ibuprofen 400 mg")] })),
    ).toBeNull();
  });
});

describe("R7 hypoglycaemia risk", () => {
  const glimepiride = med("m-g", "Glimepiride 2 mg tablet", "1-0-1 before food");
  const labs = groupLabs([
    lab("4548-4", 6.4, "%", "2026-07-03"),
    lab("1558-6", 74, "mg/dL", "2026-07-03"),
  ]);
  it("fires at 65+ on a sulfonylurea with a low HbA1c or fasting glucose", () => {
    const r = runRule("R7", input({ birthDate: "1948-11-30", medications: [glimepiride], labs }));
    expect(r?.why).toBe(
      "77 y on glimepiride twice daily; HbA1c 6.4 % on 3 Jul 2026; fasting glucose 74 mg/dL on 3 Jul 2026",
    );
    expect(r?.sources.map((s) => s.kind)).toEqual(["medication", "lab", "lab"]);
  });

  it("doesn't fire under 65, without a sulfonylurea, or with high sugars", () => {
    expect(
      runRule("R7", input({ birthDate: "1978-01-20", medications: [glimepiride], labs })),
    ).toBeNull();
    expect(
      runRule(
        "R7",
        input({ birthDate: "1948-11-30", medications: [med("x", "Metformin 500 mg")], labs }),
      ),
    ).toBeNull();
    const high = groupLabs([lab("4548-4", 8.6, "%", "2026-08-21")]);
    expect(
      runRule("R7", input({ birthDate: "1948-11-30", medications: [glimepiride], labs: high })),
    ).toBeNull();
  });
});

describe("R8 smoker", () => {
  it("fires for a current smoker only", () => {
    expect(
      runRule(
        "R8",
        input({ smoking: { id: "s", text: "Current every day smoker", current: true } }),
      )?.why,
    ).toBe("Current every day smoker — offer cessation advice");
    expect(
      runRule("R8", input({ smoking: { id: "s", text: "Former smoker", current: false } })),
    ).toBeNull();
  });
});

describe("R9 foot and eye check", () => {
  it("is a quiet line for diabetes, and absent without diabetes", () => {
    const r = runRule("R9", input({ problems: [DIABETES] }));
    expect(r).toMatchObject({
      title: "Annual foot and eye check",
      why: "None on record",
      quiet: true,
    });
    expect(runRule("R9", input({ problems: [PREDIABETES] }))).toBeNull();
  });
});

describe("checkDuringVisit", () => {
  it("orders safety first and shows at most five", () => {
    const all = checkDuringVisit(
      input({
        birthDate: "1948-11-30",
        problems: [DIABETES, HTN],
        medications: [med("g", "Glimepiride 2 mg", "1-0-0"), med("n", "Naproxen 250 mg")],
        labs: groupLabs([
          lab("4548-4", 6.0, "%", "2024-01-01"),
          lab("4548-4", 6.2, "%", "2024-06-01"),
          lab("4548-4", 6.5, "%", "2025-01-01"),
        ]),
        tiles: tiles({
          oxygenSaturation: [reading(TODAY, 90), null],
          temperature: [reading(TODAY, 38.5), null],
          bloodPressure: [reading(TODAY, 150, 95), null],
        }),
        smoking: { id: "s", text: "Current every day smoker", current: true },
      }),
    );
    expect(all.map((r) => r.id)).toEqual(["R5", "R6", "R7", "R4", "R2"]);
    expect(all).toHaveLength(MAX_REMINDERS);
  });

  it("returns nothing for a healthy young adult", () => {
    expect(checkDuringVisit(input())).toEqual([]);
  });
});

describe("frequencyText", () => {
  it("reads 1-0-1 style dosages", () => {
    expect(frequencyText("1-0-1 before food")).toBe("twice daily");
    expect(frequencyText("1-0-0")).toBe("once daily");
    expect(frequencyText("1-1-1")).toBe("three times daily");
    expect(frequencyText("when needed")).toBeNull();
    // Structured dosage text (spec 06 B).
    expect(frequencyText("1 tablet · 1-0-½ · after food · 30 days")).toBe("twice daily");
    expect(frequencyText("½ tablet · 1-0-0")).toBe("once daily");
    expect(frequencyText("5 mL · every 6 hours")).toBeNull();
    expect(frequencyText(null)).toBeNull();
  });
});

describe("actions in Finish visit", () => {
  const reminder = (id: ReminderId): Reminder => ({
    id,
    title: `Title ${id}`,
    why: `Why ${id}`,
    sources: [],
  });
  const buttons = (id: ReminderId) => reminderActions(reminder(id)).map((a) => a.button);

  it("offers the buttons of spec 06 D", () => {
    expect(buttons("R1")).toEqual(["+ Investigation: HbA1c"]);
    expect(buttons("R2")).toEqual(["+ Investigation: HbA1c"]);
    expect(buttons("R3")).toEqual(["+ Investigation: Creatinine", "+ Investigation: eGFR"]);
    expect(buttons("R4")).toEqual(["+ Note to plan"]);
    expect(buttons("R5")).toEqual(["+ Note to plan"]);
    expect(buttons("R6")).toEqual([
      "+ Investigation: Dengue NS1 antigen",
      "+ Investigation: CBC with platelets",
      "+ Advice: avoid NSAIDs, paracetamol only",
    ]);
    expect(buttons("R7")).toEqual(["+ Investigation: Fasting blood glucose", "+ Note to plan"]);
    expect(buttons("R8")).toEqual(["+ Advice: smoking cessation"]);
    expect(buttons("R9")).toEqual([
      "+ Investigation: Diabetic foot examination",
      "+ Investigation: Fundus examination",
    ]);
  });

  it("investigations name a test on the list; notes carry the title and why", () => {
    const all = (
      Object.keys({ R1: 1, R2: 1, R3: 1, R4: 1, R5: 1, R6: 1, R7: 1, R8: 1, R9: 1 }) as ReminderId[]
    ).flatMap((id) => reminderActions(reminder(id)));
    expect(all.filter((a) => a.kind === "investigation").map((a) => a.key)).toEqual([
      "hba1c",
      "hba1c",
      "creatinine",
      "egfr",
      "ns1",
      "cbc",
      "fbs",
      "foot-exam",
      "fundus",
    ]);
    expect(reminderActions(reminder("R4"))).toEqual([
      { kind: "plan", text: "Title R4: Why R4", button: "+ Note to plan" },
    ]);
  });

  it("never adds a diagnosis or a medicine", () => {
    for (const id of ["R1", "R2", "R3", "R4", "R5", "R6", "R7", "R8", "R9"] as ReminderId[]) {
      for (const a of reminderActions(reminder(id))) {
        expect(["investigation", "plan"]).toContain(a.kind);
      }
    }
  });

  it("cites the reminder's Conditions and Observations as reasons", () => {
    const fever = tiles({
      temperature: [{ ...reading(`${TODAY}T10:00:00+05:30`, 38.6), id: "temp1" }, null],
    });
    const r = runRule(
      "R6",
      input({ tiles: fever, medications: [med("m1", "Ibuprofen 400 mg tablet")] }),
    )!;
    expect(r.sources.map((s) => s.reference)).toEqual([
      "Observation/temp1",
      "MedicationRequest/m1",
    ]);
    // A MedicationRequest can't be a ServiceRequest's reasonReference.
    expect(reminderReasons(r)).toEqual(["Observation/temp1"]);

    const r1 = runRule(
      "R1",
      input({ problems: [DIABETES], labs: groupLabs([lab("4548-4", 8.1, "%", "2025-01-10")]) }),
    )!;
    expect(reminderReasons(r1)).toEqual(["Condition/c-dm", "Observation/4548-4-2025-01-10"]);
  });
});
