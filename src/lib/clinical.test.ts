import { describe, expect, it } from "vitest";

import {
  VITALS_QUERY_CODES,
  agoText,
  axisTicks,
  groupLabs,
  toAllergyRows,
  toRecentVisitRows,
  toSmokingStatus,
  vitalTiles,
  vitalAxisDomain,
  vitalFlag,
  extractVitalSeries,
  hasAnyReading,
  formatFhirDate,
  groupConditionRows,
  historyRows,
  toConditionRows,
  toMedicationRows,
  type ConditionRow,
  type FhirObservation,
} from "./clinical";
import { buildConditionsUrl, buildMedicationsUrl, buildVitalsUrl } from "./fhir-client";

const loinc = (code: string) => ({ coding: [{ system: "http://loinc.org", code }] });
const qty = (value: number, unit: string) => ({ value, unit });

describe("vitals query", () => {
  it("requests every vital code the user listed", () => {
    for (const code of ["8867-4", "8310-5", "9279-1", "59408-5", "8302-2", "29463-7", "39156-5", "55284-4"]) {
      expect(VITALS_QUERY_CODES).toContain(code);
    }
  });

  it("builds the Observation search for the patient", () => {
    const url = buildVitalsUrl("abc", ["8867-4", "8310-5"]);
    expect(url).toContain(
      "/api/fhir/Observation?subject=Patient/abc&category=vital-signs&code=8867-4,8310-5",
    );
  });
});

describe("extractVitalSeries", () => {
  it("files readings under their LOINC code, oldest first", () => {
    const obs: FhirObservation[] = [
      { resourceType: "Observation", code: loinc("8867-4"), effectiveDateTime: "2024-02-01T10:00:00Z", valueQuantity: qty(80, "/min") },
      { resourceType: "Observation", code: loinc("8867-4"), effectiveDateTime: "2023-02-01T10:00:00Z", valueQuantity: qty(72, "/min") },
      { resourceType: "Observation", code: loinc("29463-7"), effectiveDateTime: "2023-05-01", valueQuantity: qty(70.5, "kg") },
    ];
    const s = extractVitalSeries(obs);
    expect(s.single.heartRate.map((r) => r.value)).toEqual([72, 80]);
    expect(s.single.weight[0]?.value).toBe(70.5);
    expect(s.single.temperature).toEqual([]);
  });

  it("reads systolic 8480-6 and diastolic 8462-4 from blood pressure components", () => {
    const obs: FhirObservation[] = [
      {
        resourceType: "Observation",
        code: loinc("55284-4"),
        effectiveDateTime: "2024-01-01T08:00:00Z",
        component: [
          { code: loinc("8480-6"), valueQuantity: qty(120, "mm[Hg]") },
          { code: loinc("8462-4"), valueQuantity: qty(80, "mm[Hg]") },
        ],
      },
    ];
    const bp = extractVitalSeries(obs).bloodPressure;
    expect(bp).toHaveLength(1);
    expect(bp[0]?.systolic).toBe(120);
    expect(bp[0]?.diastolic).toBe(80);
  });

  it("skips readings entered in error or without a value", () => {
    const obs: FhirObservation[] = [
      { resourceType: "Observation", status: "entered-in-error", code: loinc("8867-4"), effectiveDateTime: "2024-01-01", valueQuantity: qty(90, "/min") },
      { resourceType: "Observation", code: loinc("8867-4"), effectiveDateTime: "2024-01-02" },
    ];
    expect(extractVitalSeries(obs).single.heartRate).toEqual([]);
  });
});

describe("conditions", () => {
  it("shows condition name and onset date", () => {
    const rows = toConditionRows([
      { resourceType: "Condition", id: "c1", code: { coding: [{ display: "Gingivitis (disorder)" }] }, onsetDateTime: "2022-09-22T09:00:09+05:30" },
    ]);
    expect(rows[0]).toEqual({
      id: "c1",
      name: "Gingivitis (disorder)",
      code: null,
      onset: "2022-09-22T09:00:09+05:30",
      clinicalStatus: null,
    });
  });

  it("reads the clinical status code", () => {
    const rows = toConditionRows([
      {
        resourceType: "Condition",
        id: "c1",
        code: { text: "Acute bronchitis (disorder)" },
        clinicalStatus: {
          coding: [
            {
              system: "http://terminology.hl7.org/CodeSystem/condition-clinical",
              code: "resolved",
            },
          ],
        },
      },
    ]);
    expect(rows[0]?.clinicalStatus).toBe("resolved");
  });

  it("asks the server for active conditions only, unless history is requested", () => {
    expect(buildConditionsUrl("p1")).toContain(
      "/api/fhir/Condition?patient=p1&clinical-status=active",
    );
    expect(buildConditionsUrl("p1", { includeHistory: true })).not.toContain("clinical-status");
  });
});

describe("condition groups", () => {
  const row = (id: string, name: string, code: string | null = null): ConditionRow => ({
    id,
    name,
    code,
    onset: null,
    clinicalStatus: "active",
  });

  it("reads the SNOMED code from the condition", () => {
    const rows = toConditionRows([
      {
        resourceType: "Condition",
        id: "c1",
        code: {
          coding: [
            { system: "http://example.org/local", code: "X1" },
            {
              system: "http://snomed.info/sct",
              code: "714628002",
              display: "Prediabetes (finding)",
            },
          ],
        },
      },
    ]);
    expect(rows[0]?.code).toBe("714628002");
  });

  it("puts social and administrative codes under findings, keeping order", () => {
    const groups = groupConditionRows([
      row("a", "Anemia (disorder)", "271737000"),
      row("b", "Full-time employment (finding)", "160903007"),
      row("c", "Medication review due (situation)", "314529007"),
      row("d", "Stress (finding)", "73595000"),
    ]);
    expect(groups.problems.map((r) => r.id)).toEqual(["a"]);
    expect(groups.findings.map((r) => r.id)).toEqual(["b", "c", "d"]);
  });

  it("keeps clinical findings such as prediabetes and obesity under problems", () => {
    const groups = groupConditionRows([
      row("p", "Prediabetes (finding)", "714628002"),
      row("o", "Body mass index 30+ - obesity (finding)", "162864005"),
    ]);
    expect(groups.problems.map((r) => r.id)).toEqual(["p", "o"]);
    expect(groups.findings).toHaveLength(0);
  });

  it("files a condition without a code under problems", () => {
    const groups = groupConditionRows([row("x", "Full-time employment (finding)")]);
    expect(groups.problems).toHaveLength(1);
  });

  it("lists only records missing from the active list as history", () => {
    const active = [row("a", "A"), row("b", "B")];
    const all = [row("a", "A"), row("z", "Z"), row("b", "B"), row("y", "Y")];
    expect(historyRows(all, active).map((r) => r.id)).toEqual(["z", "y"]);
  });
});

describe("medications", () => {
  it("names medications from the code or from an included Medication resource", () => {
    const rows = toMedicationRows([
      { resourceType: "MedicationRequest", id: "m1", status: "completed", medicationReference: { reference: "Medication/x1" } },
      { resourceType: "MedicationRequest", id: "m2", status: "active", medicationCodeableConcept: { text: "Simvastatin 20 MG Oral Tablet" } },
      { resourceType: "Medication", id: "x1", code: { text: "Sodium fluoride gel" } },
    ]);
    expect(rows).toEqual([
      { id: "m2", name: "Simvastatin 20 MG Oral Tablet", status: "active", dosage: null },
      { id: "m1", name: "Sodium fluoride gel", status: "completed", dosage: null },
    ]);
  });

  it("asks the server for active requests only, unless history is requested", () => {
    const active = buildMedicationsUrl("p1");
    expect(active).toContain("status=active");
    expect(active).toContain("_include=MedicationRequest:medication");
    const all = buildMedicationsUrl("p1", { includeHistory: true });
    expect(all).not.toContain("status=");
    expect(all).toContain("_include=MedicationRequest:medication");
  });
});

describe("formatFhirDate", () => {
  it("keeps the recorded calendar date regardless of timezone", () => {
    expect(formatFhirDate("2017-08-24T01:13:46+05:30")).toBe("24 Aug 2017");
  });
});

describe("clinical ranges", () => {
  it("flags readings outside the adult normal band, inclusive at the edges", () => {
    expect(vitalFlag("systolic", 129, "mm[Hg]")).toBeNull();
    expect(vitalFlag("systolic", 130, "mm[Hg]")).toBe("H");
    expect(vitalFlag("diastolic", 80, "mm[Hg]")).toBe("H");
    expect(vitalFlag("diastolic", 59, "mm[Hg]")).toBe("L");
    expect(vitalFlag("heartRate", 101, "/min")).toBe("H");
    expect(vitalFlag("temperature", 37.5, "Cel")).toBeNull();
    expect(vitalFlag("temperature", 37.6, "Cel")).toBe("H");
    expect(vitalFlag("oxygenSaturation", 94, "%")).toBe("L");
    expect(vitalFlag("respiratoryRate", 21, "/min")).toBe("H");
  });

  it("uses the Asian BMI cut-offs", () => {
    expect(vitalFlag("bmi", 22.9, "kg/m2")).toBeNull();
    expect(vitalFlag("bmi", 23, "kg/m2")).toBe("H");
    expect(vitalFlag("bmi", 18.4, "kg/m2")).toBe("L");
  });

  it("never flags weight or height, missing values, or readings in another unit", () => {
    expect(vitalFlag("weight", 150, "kg")).toBeNull();
    expect(vitalFlag("height", 40, "cm")).toBeNull();
    expect(vitalFlag("heartRate", null)).toBeNull();
    expect(vitalFlag("temperature", 101, "[degF]")).toBeNull();
  });

  it("accepts common unit spellings", () => {
    expect(vitalFlag("systolic", 150, "mmHg")).toBe("H");
    expect(vitalFlag("heartRate", 120, "beats/min")).toBe("H");
  });

  it("keeps the fixed axis when every reading fits", () => {
    expect(vitalAxisDomain(["temperature"], [36.7, 36.8], "Cel")).toEqual([34, 41]);
    expect(vitalAxisDomain(["systolic", "diastolic"], [136, 84], "mm[Hg]")).toEqual([40, 200]);
    expect(vitalAxisDomain(["oxygenSaturation"], [98], "%")).toEqual([80, 100]);
  });

  it("widens the axis only as far as an outlying reading, to a whole step", () => {
    expect(vitalAxisDomain(["heartRate"], [38, 172], "/min")).toEqual([35, 175]);
    expect(vitalAxisDomain(["temperature"], [41.3], "Cel")).toEqual([34, 42]);
    expect(vitalAxisDomain(["oxygenSaturation"], [76, 99], "%")).toEqual([75, 100]);
  });

  it("centres weight and height on the latest reading ± 10", () => {
    expect(vitalAxisDomain(["weight"], [71, 72.4], "kg", 72.4)).toEqual([62, 83]);
    expect(vitalAxisDomain(["weight"], [50, 72], "kg", 72)).toEqual([50, 82]);
    expect(vitalAxisDomain(["height"], [154], "cm", 154)).toEqual([144, 164]);
  });

  it("falls back to an auto axis for an unexpected unit", () => {
    expect(vitalAxisDomain(["temperature"], [98.6], "[degF]")).toEqual(["auto", "auto"]);
  });
});

describe("axis ticks", () => {
  it("lands on round numbers inside the domain", () => {
    expect(axisTicks(34, 41)).toEqual([34, 36, 38, 40]);
    expect(axisTicks(6, 40)).toEqual([10, 15, 20, 25, 30, 35, 40]);
    expect(axisTicks(40, 160)).toEqual([40, 60, 80, 100, 120, 140, 160]);
    expect(axisTicks(80, 100)).toEqual([80, 85, 90, 95, 100]);
    expect(axisTicks(156, 176)).toEqual([160, 165, 170, 175]);
  });
});

describe("labs", () => {
  const lab = (id: string, code: string, value: number, date: string, extra: object = {}) => ({
    resourceType: "Observation",
    id,
    status: "final",
    code: { coding: [{ system: "http://loinc.org", code }], text: `Test ${code}` },
    effectiveDateTime: date,
    valueQuantity: { value, unit: "u" },
    ...extra,
  });

  it("groups by LOINC, newest first, in the GP's order then alphabetically", () => {
    const rows = groupLabs([
      lab("a", "777-3", 188, "2024-10-14"),
      lab("b", "2093-3", 190, "2024-01-01", {
        code: { text: "Cholesterol [Mass/volume] in Serum" },
      }),
      lab("c", "4548-4", 7.6, "2025-11-12"),
      lab("d", "4548-4", 8.6, "2026-08-21"),
      lab("e", "38483-4", 0.9, "2025-01-01"),
      lab("f", "1742-6", 68, "2025-10-08"),
    ]);
    expect(rows.map((r) => r.name)).toEqual([
      "HbA1c",
      "Creatinine",
      "ALT",
      "Platelets",
      "Cholesterol in Serum",
    ]);
    expect(rows[0]!.values.map((v) => v.value)).toEqual([8.6, 7.6]);
    expect(rows[0]!.latest.date).toBe("2026-08-21");
  });

  it("flags from interpretation, else from the reference range; skips entered-in-error", () => {
    const rows = groupLabs([
      lab("a", "718-7", 9.2, "2025-09-15", {
        interpretation: [{ coding: [{ code: "L" }] }],
      }),
      lab("b", "2276-4", 400, "2025-09-15", {
        referenceRange: [{ low: { value: 15 }, high: { value: 150 } }],
      }),
      lab("c", "3016-3", 2.1, "2026-02-27", { status: "entered-in-error" }),
    ]);
    expect(rows.map((r) => [r.name, r.latest.flag])).toEqual([
      ["Haemoglobin", "L"],
      ["Ferritin", "H"],
    ]);
  });

  it("keeps coded and text results", () => {
    const rows = groupLabs([
      {
        resourceType: "Observation",
        id: "k",
        code: { coding: [{ code: "2514-8" }], text: "Ketones [Presence] in Urine" },
        effectiveDateTime: "2024-01-01",
        valueCodeableConcept: { text: "Negative" },
      },
    ]);
    expect(rows[0]).toMatchObject({
      name: "Ketones in Urine",
      latest: { value: null, text: "Negative" },
    });
  });

  it("says how long ago only past six months", () => {
    expect(agoText("2025-09-20", "2026-11-22")).toBe("14 months ago");
    expect(agoText("2026-05-23", "2026-11-22")).toBeNull();
    expect(agoText("2023-02-18", "2026-11-22")).toBe("3 years ago");
  });
});

describe("today vs last tiles", () => {
  it("splits each vital into today's latest and the latest before today", () => {
    const series = extractVitalSeries([
      {
        resourceType: "Observation",
        code: loinc("8867-4"),
        effectiveDateTime: "2026-08-21T10:00:00+05:30",
        valueQuantity: qty(82, "/min"),
      },
      {
        resourceType: "Observation",
        code: loinc("8867-4"),
        effectiveDateTime: "2026-11-22T10:00:00+05:30",
        valueQuantity: qty(84, "/min"),
      },
      {
        resourceType: "Observation",
        code: loinc("85354-9"),
        effectiveDateTime: "2026-05-08T10:00:00+05:30",
        component: [
          { code: loinc("8480-6"), valueQuantity: qty(136, "mm[Hg]") },
          { code: loinc("8462-4"), valueQuantity: qty(84, "mm[Hg]") },
        ],
      },
    ]);
    const tiles = vitalTiles(series, "2026-11-22", (t) =>
      new Date(t + 5.5 * 3600_000).toISOString().slice(0, 10),
    );
    expect(tiles.map((t) => t.key)).toEqual([
      "bloodPressure",
      "heartRate",
      "temperature",
      "respiratoryRate",
      "oxygenSaturation",
      "weight",
      "bmi",
      "height",
    ]);
    const hr = tiles.find((t) => t.key === "heartRate")!;
    expect(hr.today?.values).toEqual([84]);
    expect(hr.last?.values).toEqual([82]);
    const bp = tiles.find((t) => t.key === "bloodPressure")!;
    expect(bp.today).toBeNull();
    expect(bp.last?.values).toEqual([136, 84]);
  });
});

describe("allergies, smoking and recent visits", () => {
  it("lists allergies, high criticality first", () => {
    const rows = toAllergyRows([
      { resourceType: "AllergyIntolerance", id: "a", code: { text: "Peanut" } },
      {
        resourceType: "AllergyIntolerance",
        id: "b",
        code: { text: "Penicillin" },
        criticality: "high",
        reaction: [{ manifestation: [{ text: "Hives" }] }],
      },
    ]);
    expect(rows).toEqual([
      { id: "b", name: "Penicillin", critical: true, reactions: ["Hives"] },
      { id: "a", name: "Peanut", critical: false, reactions: [] },
    ]);
  });

  it("reads current smokers from the SNOMED code or the text", () => {
    const obs = (value: object) => [
      { resourceType: "Observation", id: "s", valueCodeableConcept: value },
    ];
    expect(toSmokingStatus(obs({ text: "Current every day smoker" }))?.current).toBe(true);
    expect(toSmokingStatus(obs({ text: "Former smoker" }))?.current).toBe(false);
    expect(
      toSmokingStatus(
        obs({
          coding: [{ code: "8517006", display: "Ex-smoker (finding)" }],
          text: "Ex-smoker (finding)",
        }),
      ),
    ).toEqual({ id: "s", text: "Ex-smoker", current: false });
    expect(
      toSmokingStatus(obs({ coding: [{ code: "449868002" }], text: "Smokes tobacco daily" }))
        ?.current,
    ).toBe(true);
    expect(toSmokingStatus([])).toBeNull();
  });

  it("shapes recent visits and marks our clinic's", () => {
    const rows = toRecentVisitRows(
      [
        {
          resourceType: "Encounter",
          id: "old",
          period: { start: "2025-02-06T15:33:43+05:30" },
          type: [{ text: "General examination of patient (procedure)" }],
          serviceProvider: { display: "VA Boston Healthcare System" },
          participant: [{ individual: { display: "Dr. Sal Lehner" } }],
        },
        {
          resourceType: "Encounter",
          id: "new",
          class: { code: "AMB", display: "ambulatory" },
          period: { start: "2026-08-21T10:00:00+05:30" },
          serviceProvider: { display: "Swasthya Clinic" },
          participant: [{ individual: { display: "Dr. Anu Darshini" } }],
        },
      ],
      "Swasthya Clinic",
    );
    expect(rows).toEqual([
      {
        id: "new",
        date: "2026-08-21T10:00:00+05:30",
        place: "Swasthya Clinic",
        ours: true,
        type: "Outpatient visit",
        practitioner: "Dr. Anu Darshini",
      },
      {
        id: "old",
        date: "2025-02-06T15:33:43+05:30",
        place: "VA Boston Healthcare System",
        ours: false,
        type: "General examination of patient",
        practitioner: "Dr. Sal Lehner",
      },
    ]);
  });
});

describe("the trend charts show only once there's a reading (spec 12 C1)", () => {
  it("no vital-sign Observations: nothing to chart", () => {
    expect(hasAnyReading(extractVitalSeries([]))).toBe(false);
  });
  it("one reading of anything: the charts show", () => {
    const pulse = {
      resourceType: "Observation",
      status: "final",
      category: [{ coding: [{ code: "vital-signs" }] }],
      code: { coding: [{ system: "http://loinc.org", code: "8867-4" }] },
      valueQuantity: { value: 84, unit: "/min" },
      effectiveDateTime: "2026-11-27T10:00:00+05:30",
    };
    expect(hasAnyReading(extractVitalSeries([pulse] as never))).toBe(true);
  });
});
