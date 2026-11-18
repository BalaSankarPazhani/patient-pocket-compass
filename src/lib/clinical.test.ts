import { describe, expect, it } from "vitest";

import {
  VITALS_QUERY_CODES,
  extractVitalSeries,
  formatFhirDate,
  toConditionRows,
  toMedicationRows,
  type FhirObservation,
} from "./clinical";
import { buildVitalsUrl } from "./fhir-client";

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
    expect(rows[0]).toEqual({ id: "c1", name: "Gingivitis (disorder)", onset: "2022-09-22T09:00:09+05:30" });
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
});

describe("formatFhirDate", () => {
  it("keeps the recorded calendar date regardless of timezone", () => {
    expect(formatFhirDate("2017-08-24T01:13:46+05:30")).toBe("24 Aug 2017");
  });
});
