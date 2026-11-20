import { describe, expect, it } from "vitest";

import {
  INVESTIGATIONS,
  buildServiceRequest,
  findInvestigation,
  freeKey,
  searchInvestigations,
} from "./investigations";

const labels = (q: string) => searchInvestigations(q).map((o) => o.label);

describe("the investigation list", () => {
  it("has the common OPD tests with unique keys", () => {
    expect(INVESTIGATIONS).toHaveLength(20);
    expect(new Set(INVESTIGATIONS.map((o) => o.key)).size).toBe(INVESTIGATIONS.length);
    // Labs are coded in LOINC, imaging and procedures in SNOMED CT.
    for (const o of INVESTIGATIONS) {
      if (!o.code) continue;
      expect(o.code.system).toBe(
        o.category === "laboratory" ? "http://loinc.org" : "http://snomed.info/sct",
      );
    }
  });

  it("searches labels and aliases by word start, label matches first", () => {
    expect(labels("hba")).toEqual(["HbA1c"]);
    expect(labels("ns1")).toEqual(["Dengue NS1 antigen"]);
    expect(labels("cxr")).toEqual(["Chest X-ray"]);
    expect(labels("dengue")).toEqual(["Dengue NS1 antigen", "Dengue IgM"]);
    expect(labels("sugar")).toEqual([
      "Random blood sugar (RBS)",
      "Fasting blood sugar (FBS)",
      "Post-meal blood sugar (PPBS)",
    ]);
    expect(labels("rft")).toEqual(["Serum creatinine", "eGFR", "Blood urea"]);
    expect(labels("  ")).toEqual([]);
    expect(labels("zzz")).toEqual([]);
  });

  it("free text has its own key", () => {
    expect(freeKey("  Stool  routine ")).toBe("free:stool routine");
    expect(findInvestigation(freeKey("x"))).toBeNull();
  });
});

describe("the ServiceRequest", () => {
  const base = {
    patient: { reference: "Patient/p1" },
    encounterId: "enc1",
    doctor: { reference: "Practitioner/anu", display: "Dr. Anu Darshini" },
    at: "2026-11-24T10:45:00+05:30",
  };

  it("a lab from a reminder: LOINC code, laboratory category, reasons", () => {
    expect(
      buildServiceRequest({
        ...base,
        entry: {
          key: "cbc",
          label: "CBC with platelets",
          reasons: ["Observation/t1"],
        },
      }),
    ).toEqual({
      resourceType: "ServiceRequest",
      status: "active",
      intent: "order",
      category: [
        {
          coding: [
            {
              system: "http://snomed.info/sct",
              code: "108252007",
              display: "Laboratory procedure",
            },
          ],
          text: "laboratory",
        },
      ],
      code: {
        coding: [
          {
            system: "http://loinc.org",
            code: "58410-2",
            display: "CBC panel - Blood by Automated count",
          },
        ],
        text: "CBC with platelets",
      },
      subject: { reference: "Patient/p1" },
      encounter: { reference: "Encounter/enc1" },
      authoredOn: "2026-11-24T10:45:00+05:30",
      requester: { reference: "Practitioner/anu", display: "Dr. Anu Darshini" },
      reasonReference: [{ reference: "Observation/t1" }],
    });
  });

  it("a procedure in SNOMED; a listed test with no code; free text with neither", () => {
    const fundus = buildServiceRequest({
      ...base,
      entry: { key: "fundus", label: "Fundus examination", reasons: [] },
    });
    expect(fundus["category"]).toEqual([
      {
        coding: [{ system: "http://snomed.info/sct", code: "71388002", display: "Procedure" }],
        text: "procedure",
      },
    ]);
    expect(fundus["code"]).toMatchObject({ coding: [{ code: "53524009" }] });
    expect(fundus["reasonReference"]).toBeUndefined();

    const malaria = buildServiceRequest({
      ...base,
      entry: { key: "malaria", label: "Malaria antigen / smear", reasons: [] },
    });
    expect(malaria["code"]).toEqual({ text: "Malaria antigen / smear" });
    expect(malaria["category"]).toBeDefined();

    const free = buildServiceRequest({
      ...base,
      entry: { key: freeKey("Stool routine"), label: "Stool routine", reasons: [] },
    });
    expect(free["code"]).toEqual({ text: "Stool routine" });
    expect(free["category"]).toBeUndefined();
  });
});
