import { describe, expect, it } from "vitest";

import {
  VITALS_QUERY_CODES,
  extractVitalSeries,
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
    expect(url).toContain("/api/fhir/Observation?subject=Patient/abc&code=8867-4,8310-5");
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
      { id: "m2", name: "Simvastatin 20 MG Oral Tablet", status: "active" },
      { id: "m1", name: "Sodium fluoride gel", status: "completed" },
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
