import { describe, expect, it } from "vitest";

import { buildVisitRecordBatch } from "./fhir-client";
import { toBase64, visitNoteText } from "./finish-visit";
import { TOKEN_SYSTEM } from "./visits";
import { medicineLine, noteSections, slipVitals, toVisitRecord } from "./visit-record";

describe("the visit-record batch", () => {
  it("is one batch of seven GET searches for one Encounter", () => {
    const b = buildVisitRecordBatch("e1");
    expect(b.type).toBe("batch");
    expect(b.entry.map((e) => `${e.request.method} ${e.request.url}`)).toEqual([
      "GET Encounter?_id=e1&_include=Encounter:patient&_include=Encounter:appointment",
      "GET DocumentReference?encounter=e1&type=34108-1",
      "GET Condition?encounter=e1",
      "GET MedicationRequest?encounter=e1",
      "GET Observation?encounter=e1&category=vital-signs",
      "GET Appointment?supporting-info=Encounter/e1",
      "GET ServiceRequest?encounter=e1",
    ]);
  });
});

describe("noteSections", () => {
  it("splits the note written at Finish visit back into its sections", () => {
    const text = visitNoteText({
      complaint: "Fever for 3 days",
      findings: "Throat congested\nNo rash",
      plan: "Plenty of fluids.\n\nReview if fever persists.",
      diagnoses: [],
      stillActive: ["Essential hypertension", "Type 2 diabetes mellitus"],
      investigations: [{ key: "hba1c", label: "HbA1c", reasons: [] }],
      medicines: [],
    });
    expect(noteSections(text)).toEqual({
      complaint: "Fever for 3 days",
      findings: "Throat congested\nNo rash",
      // A blank line inside the plan splits it; the first paragraph is kept.
      plan: "Plenty of fluids.",
      stillActive: ["Essential hypertension", "Type 2 diabetes mellitus"],
    });
  });
});

describe("toVisitRecord", () => {
  const note = {
    resourceType: "DocumentReference",
    status: "current",
    content: [
      {
        attachment: {
          contentType: "text/plain",
          data: toBase64("Complaint:\nCough\n\nPlan / advice:\nSteam inhalation"),
        },
      },
    ],
  };
  const results = [
    [
      { resourceType: "Encounter", id: "e1", status: "finished" },
      { resourceType: "Patient", id: "p1", name: [{ text: "P. Shruthi" }] },
      {
        resourceType: "Appointment",
        id: "a1",
        status: "arrived",
        identifier: [{ system: TOKEN_SYSTEM, value: "2026-11-22/7" }],
      },
    ],
    [note],
    [
      {
        resourceType: "Condition",
        id: "c1",
        code: { text: "Dengue fever" },
        verificationStatus: { coding: [{ code: "provisional" }] },
      },
      { resourceType: "Condition", id: "c2", status: "x", code: { text: "Body ache" } },
    ],
    [
      {
        resourceType: "MedicationRequest",
        id: "m2",
        authoredOn: "2026-11-22T10:45:00+05:30",
        medicationCodeableConcept: { text: "ORS sachet" },
        dosageInstruction: [{ text: "after each loose stool" }],
      },
      {
        resourceType: "MedicationRequest",
        id: "m1",
        authoredOn: "2026-11-22T10:44:00+05:30",
        medicationCodeableConcept: { text: "Paracetamol 650 mg" },
        dosageInstruction: [{ text: "1-0-1" }],
        dispenseRequest: { expectedSupplyDuration: { value: 3 } },
      },
    ],
    [
      { resourceType: "Observation", id: "o1", status: "final" },
      { resourceType: "Observation", id: "o2", status: "entered-in-error" },
    ],
    [
      {
        resourceType: "Appointment",
        id: "fu1",
        status: "proposed",
        appointmentType: { coding: [{ code: "FOLLOWUP" }] },
        supportingInformation: [{ reference: "Encounter/e1" }],
      },
    ],
    [
      {
        resourceType: "ServiceRequest",
        id: "s2",
        status: "active",
        authoredOn: "2026-11-22T10:45:00+05:30",
        code: { text: "Stool routine" },
      },
      {
        resourceType: "ServiceRequest",
        id: "s1",
        status: "active",
        authoredOn: "2026-11-22T10:44:00+05:30",
        code: { coding: [{ display: "Dengue virus NS1 Ag" }], text: "Dengue NS1 antigen" },
      },
      { resourceType: "ServiceRequest", id: "s3", status: "revoked", code: { text: "ECG" } },
    ],
  ];

  it("shapes the batch: patient, token, note, diagnoses, medicines, live vitals, follow-up", () => {
    const r = toVisitRecord(results)!;
    expect(r.encounter.id).toBe("e1");
    expect(r.patient?.id).toBe("p1");
    expect(r.token).toBe(7);
    expect(r.note?.plan).toBe("Steam inhalation");
    expect(r.diagnoses).toEqual([
      { id: "c1", label: "Dengue fever", suspected: true },
      { id: "c2", label: "Body ache", suspected: false },
    ]);
    expect(r.medicines.map((m) => m.drug)).toEqual(["Paracetamol 650 mg", "ORS sachet"]);
    expect(r.vitals.map((o) => o.id)).toEqual(["o1"]);
    expect(r.followUp?.id).toBe("fu1");
    expect(r.investigations).toEqual([
      { id: "s1", label: "Dengue NS1 antigen" },
      { id: "s2", label: "Stool routine" },
    ]);
  });

  it("reads a visit saved before investigations existed (six result lists)", () => {
    expect(toVisitRecord(results.slice(0, 6))?.investigations).toEqual([]);
  });

  it("is null without the Encounter", () => {
    expect(toVisitRecord([[], [], [], [], [], []])).toBeNull();
  });

  it("writes a medicine's dosage and days", () => {
    expect(medicineLine({ dosage: "1-0-1", days: 5 })).toBe("1-0-1 · 5 days");
    expect(medicineLine({ dosage: "1-0-0", days: 1 })).toBe("1-0-0 · 1 day");
    expect(medicineLine({ dosage: "", days: null })).toBe("");
    expect(medicineLine({ dosage: "", days: 3 })).toBe("3 days");
  });

  it("doesn't repeat the days when the dosage text already states a duration", () => {
    // R. Karthikeyan's 25 Nov demo medicines: text with days and expectedSupplyDuration both set.
    expect(medicineLine({ dosage: "1-0-0 · 30 days", days: 30 })).toBe("1-0-0 · 30 days");
    expect(medicineLine({ dosage: "SOS · 3 days", days: 3 })).toBe("SOS · 3 days");
    expect(medicineLine({ dosage: "1 tablet · ½-0-½ · 1 day", days: 1 })).toBe(
      "1 tablet · ½-0-½ · 1 day",
    );
    expect(medicineLine({ dosage: "1-0-1 for 2 weeks", days: 14 })).toBe("1-0-1 for 2 weeks");
    expect(medicineLine({ dosage: "1-0-0 x 5d", days: 5 })).toBe("1-0-0 x 5d");
    expect(medicineLine({ dosage: "1 tablet · 1-0-0 · continue", days: 30 })).toBe(
      "1 tablet · 1-0-0 · continue",
    );
    // A number that isn't a duration still gets the days.
    expect(medicineLine({ dosage: "1 tablet · 1-0-1 · after food", days: 5 })).toBe(
      "1 tablet · 1-0-1 · after food · 5 days",
    );
    expect(medicineLine({ dosage: "2 puffs · every 6 hours", days: 7 })).toBe(
      "2 puffs · every 6 hours · 7 days",
    );
  });
});

describe("slipVitals", () => {
  const LOINC = "http://loinc.org";
  const obs = (code: string, value: number, unit: string, extra = {}) => ({
    resourceType: "Observation" as const,
    status: "final",
    code: { coding: [{ system: LOINC, code }] },
    effectiveDateTime: "2026-11-22T10:00:00+05:30",
    valueQuantity: { value, unit },
    ...extra,
  });
  it("lists BP, pulse, temperature in °F, SpO₂ and weight; never RR, height or BMI", () => {
    const bp = {
      resourceType: "Observation" as const,
      status: "final",
      code: { coding: [{ system: LOINC, code: "85354-9" }] },
      effectiveDateTime: "2026-11-22T10:00:00+05:30",
      component: [
        { code: { coding: [{ code: "8480-6" }] }, valueQuantity: { value: 148 } },
        { code: { coding: [{ code: "8462-4" }] }, valueQuantity: { value: 92 } },
      ],
    };
    expect(
      slipVitals([
        bp,
        obs("8867-4", 88, "/min"),
        obs("8310-5", 37.3, "Cel"),
        obs("59408-5", 97, "%"),
        obs("29463-7", 61.5, "kg"),
        obs("8302-2", 158, "cm"),
        obs("9279-1", 18, "/min"),
      ]),
    ).toEqual(["BP 148/92 mmHg", "Pulse 88 /min", "Temp 99.1 °F", "SpO₂ 97 %", "Weight 61.5 kg"]);
  });
});
