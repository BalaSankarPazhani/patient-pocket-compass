import { describe, expect, it } from "vitest";

import { buildLatestPrescriptionUrl } from "./fhir-client";
import {
  LATEST_PRESCRIPTION_ELEMENTS,
  batchResults,
  firstEncounterId,
  latestFinishedSearch,
  latestPrescription,
  patientIdOf,
  slipFromBatch,
  toSlipRecord,
} from "./slip";

const note =
  "Complaint:\nChest pain for 2 days\n\nFindings:\nTender\n\nPlan / advice:\nRest, review in a week";

/** A batch-response in buildVisitRecordBatch's order. */
function batchResponse(statuses: string[] = []) {
  const lists: Record<string, unknown>[][] = [
    [
      {
        resourceType: "Encounter",
        id: "e1",
        status: "finished",
        period: { start: "2026-11-26T10:00:00+05:30" },
        subject: { reference: "Patient/p1" },
        reasonCode: [{ text: "secret reason" }],
      },
      {
        resourceType: "Patient",
        id: "p1",
        name: [{ text: "Fathima Beevi" }],
        gender: "female",
        birthDate: "1971",
        address: [{ text: "12 Street" }],
        telecom: [
          { system: "phone", value: "+919800000001" },
          { system: "email", value: "f@example.com" },
        ],
      },
      {
        resourceType: "Appointment",
        id: "a1",
        status: "fulfilled",
        identifier: [{ system: "https://phoenix-clinic.lovable.app/token", value: "2026-11-26/7" }],
      },
    ],
    [
      {
        resourceType: "DocumentReference",
        id: "d1",
        status: "current",
        content: [{ attachment: { contentType: "text/plain; charset=utf-8", data: btoa(note) } }],
      },
    ],
    [{ resourceType: "Condition", id: "c1", code: { text: "Costochondritis" } }],
    [
      {
        resourceType: "MedicationRequest",
        id: "m1",
        status: "active",
        medicationCodeableConcept: { text: "Paracetamol 650 mg" },
        dosageInstruction: [{ text: "1-0-1 after food · 5 days" }],
      },
    ],
    [],
    [],
    [],
  ];
  return {
    resourceType: "Bundle",
    type: "batch-response",
    entry: lists.map((list, i) => ({
      resource: { resourceType: "Bundle", entry: list.map((resource) => ({ resource })) },
      response: { status: statuses[i] ?? "200 OK" },
    })),
  };
}

describe("the slip endpoint's record", () => {
  it("reads the batch in request order and refuses a failed entry", () => {
    expect(batchResults(batchResponse()).map((l) => l.length)).toEqual([3, 1, 1, 1, 0, 0, 0]);
    expect(() => batchResults(batchResponse(["200 OK", "403 Forbidden"]))).toThrow(/entry 2/);
    expect(() => batchResults({ resourceType: "OperationOutcome" })).toThrow();
  });

  it("keeps what the slip shows and nothing else", () => {
    const record = slipFromBatch(batchResponse())!;
    const slip = toSlipRecord(record);
    expect(slip.diagnoses.map((d) => d.label)).toEqual(["Costochondritis"]);
    expect(slip.medicines.map((m) => m.drug)).toEqual(["Paracetamol 650 mg"]);
    expect(slip.token).toBe(7);
    expect(slip.note).toEqual({
      complaint: "",
      findings: "",
      plan: "Rest, review in a week",
      stillActive: [],
    });
    // Never the complaint, findings or the whole note; no Appointment; no address or email.
    const text = JSON.stringify(slip);
    expect(text).not.toContain("Chest pain");
    expect(text).not.toContain("Tender");
    expect(text).not.toContain("secret reason");
    expect(text).not.toContain("12 Street");
    expect(text).not.toContain("f@example.com");
    expect(slip.noteText).toBeNull();
    expect(slip.appointment).toBeNull();
    expect(slip.patient).toEqual({
      resourceType: "Patient",
      id: "p1",
      name: [{ text: "Fathima Beevi" }],
      gender: "female",
      birthDate: "1971",
      telecom: [{ system: "phone", value: "+919800000001" }],
    });
    expect(slip.encounter).toEqual({
      resourceType: "Encounter",
      id: "e1",
      status: "finished",
      period: { start: "2026-11-26T10:00:00+05:30" },
      subject: { reference: "Patient/p1" },
    });
  });

  it("is null when the Encounter isn't there", () => {
    const empty = { resourceType: "Bundle", entry: [{ resource: { resourceType: "Bundle" } }] };
    expect(slipFromBatch(empty)).toBeNull();
  });
});

describe("the front desk's latest-visit rule", () => {
  it("finds the patient and searches their newest finished Encounter", () => {
    const record = slipFromBatch(batchResponse())!;
    expect(patientIdOf(record)).toBe("p1");
    expect(latestFinishedSearch("p1")).toBe(
      "Encounter?patient=p1&status=finished&_sort=-date&_count=1&_elements=id",
    );
    // The desk's patient page asks the same question, so its button opens an allowed slip.
    expect(buildLatestPrescriptionUrl("p1")).toBe(
      `/api/fhir/${latestFinishedSearch("p1", LATEST_PRESCRIPTION_ELEMENTS)}`,
    );
    expect(
      firstEncounterId({ entry: [{ resource: { resourceType: "Encounter", id: "e9" } }] }),
    ).toBe("e9");
    expect(firstEncounterId({ entry: [] })).toBeNull();
    expect(
      patientIdOf({
        ...record,
        encounter: { ...record.encounter, subject: { reference: "Group/g" } },
      }),
    ).toBeNull();
  });
});

describe("latestPrescription (spec 10b: the front desk's Print latest prescription)", () => {
  const encounter = (extra: Record<string, unknown>) => ({
    resourceType: "Encounter",
    id: "e7",
    ...extra,
  });

  it("is the newest finished visit when it is one of ours (it came from an Appointment)", () => {
    expect(
      latestPrescription([
        encounter({
          appointment: [{ reference: "Appointment/a1" }],
          period: { start: "2026-11-20T10:00:00+05:30", end: "2026-11-20T10:12:00+05:30" },
        }),
      ]),
    ).toEqual({ encounterId: "e7", date: "2026-11-20T10:12:00+05:30" });
  });

  it("is null for a visit recorded elsewhere, or no finished visit at all", () => {
    expect(latestPrescription([encounter({ period: { start: "2019-01-01" } })])).toBeNull();
    expect(latestPrescription([])).toBeNull();
  });
});
