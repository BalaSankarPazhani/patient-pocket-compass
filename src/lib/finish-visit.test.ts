import { describe, expect, it } from "vitest";

import {
  COMMON_DIAGNOSES,
  FOLLOW_UP_OPTIONS,
  buildFinishVisitTransaction,
  followUpWindow,
  checkFinishVisit,
  emptyMedicine,
  fromBase64,
  searchDiagnoses,
  toBase64,
  visitNoteText,
  type FinishVisitDraft,
} from "./finish-visit";
import type { FhirAppointment, FhirEncounter } from "./visits";

const draft = (overrides: Partial<FinishVisitDraft> = {}): FinishVisitDraft => ({
  complaint: "Fever for 3 days",
  findings: "",
  plan: "",
  diagnoses: [],
  stillActive: [],
  medicines: [emptyMedicine()],
  followUp: "none",
  followUpFor: "",
  ...overrides,
});

describe("diagnosis search", () => {
  it("has about thirty diagnoses with unique SNOMED codes", () => {
    expect(COMMON_DIAGNOSES.length).toBeGreaterThanOrEqual(28);
    expect(new Set(COMMON_DIAGNOSES.map((d) => d.code)).size).toBe(COMMON_DIAGNOSES.length);
  });

  it("matches labels and aliases by word start, label matches first", () => {
    expect(searchDiagnoses("deng").map((d) => d.label)).toEqual(["Dengue fever"]);
    expect(searchDiagnoses("urti")[0]?.label).toBe("Upper respiratory tract infection");
    const fever = searchDiagnoses("fev").map((d) => d.label);
    expect(fever[0]).toBe("Fever");
    expect(fever).toEqual(expect.arrayContaining(["Dengue fever", "Typhoid fever", "Viral fever"]));
    expect(searchDiagnoses("  ")).toEqual([]);
    expect(searchDiagnoses("zzz")).toEqual([]);
  });
});

describe("checking the panel", () => {
  it("accepts an almost empty panel and ignores empty medicine rows", () => {
    const { values, errors } = checkFinishVisit(draft());
    expect(errors).toEqual({});
    expect(values?.medicines).toEqual([]);
  });

  it("needs drug and dosage on a started row, and whole days from 1 to 365", () => {
    const { values, errors } = checkFinishVisit(
      draft({
        medicines: [
          { drug: "Paracetamol 650 mg", dosage: "", days: "3" },
          { drug: "", dosage: "1-0-1", days: "0" },
          { drug: "ORS", dosage: "after each loose stool", days: "2.5" },
        ],
      }),
    );
    expect(values).toBeNull();
    expect(errors).toEqual({
      "dosage-0": "Enter the dosage, e.g. 1-0-1.",
      "drug-1": "Enter the medicine.",
      "days-1": "Days must be a whole number from 1 to 365.",
      "days-2": "Days must be a whole number from 1 to 365.",
    });
  });

  it("keeps medicines and trimmed diagnoses", () => {
    const { values } = checkFinishVisit(
      draft({
        diagnoses: [{ label: " Dengue fever ", code: "38362002", suspected: true }],
        medicines: [{ drug: "Paracetamol 650 mg", dosage: "1-0-1", days: "3" }],
      }),
    );
    expect(values?.diagnoses).toEqual([
      { label: "Dengue fever", code: "38362002", suspected: true },
    ]);
    expect(values?.medicines).toEqual([{ drug: "Paracetamol 650 mg", dosage: "1-0-1", days: 3 }]);
  });
});

describe("the note", () => {
  it("writes only the sections filled in, plus the problems reviewed", () => {
    const { values } = checkFinishVisit(
      draft({
        plan: "Fluids, rest. Review in 2 days.",
        stillActive: ["Migraine", "Hypothyroidism"],
      }),
    );
    expect(visitNoteText(values!)).toBe(
      "Complaint:\nFever for 3 days\n\nPlan / advice:\nFluids, rest. Review in 2 days.\n\n" +
        "Reviewed, still active: Migraine; Hypothyroidism",
    );
  });

  it("round-trips UTF-8 through base64", () => {
    const text = "Temp 102.6 °F — SpO₂ 98 %, தலைவலி";
    expect(fromBase64(toBase64(text))).toBe(text);
  });
});

describe("the finish-visit transaction", () => {
  const encounter: FhirEncounter & { id: string } = {
    resourceType: "Encounter",
    id: "enc1",
    meta: { versionId: "4" },
    status: "in-progress",
    statusHistory: [
      {
        status: "arrived",
        period: { start: "2026-11-22T10:00:00+05:30", end: "2026-11-22T10:10:00+05:30" },
      },
      { status: "in-progress", period: { start: "2026-11-22T10:30:00+05:30" } },
    ],
    subject: { reference: "Patient/p1" },
    period: { start: "2026-11-22T10:00:00+05:30" },
  };
  const appointment: FhirAppointment & { id: string } = {
    resourceType: "Appointment",
    id: "apt1",
    meta: { versionId: "2" },
    status: "arrived",
  };
  const now = new Date("2026-11-22T05:15:00Z"); // 10:45 IST
  let n = 0;
  const uuid = () => `u${++n}`;

  const { values } = checkFinishVisit(
    draft({
      findings: "Throat congested",
      diagnoses: [
        { label: "Dengue fever", code: "38362002", suspected: true },
        { label: "Body ache", code: null, suspected: false },
      ],
      medicines: [
        { drug: "Paracetamol 650 mg", dosage: "1-0-1", days: "3" },
        { drug: "ORS sachet", dosage: "after each loose stool", days: "" },
      ],
    }),
  );
  const bundle = buildFinishVisitTransaction({
    values: values!,
    patient: { reference: "Patient/p1", display: "P. Shruthi" },
    encounter,
    appointment,
    doctor: { reference: "Practitioner/anu", display: "Dr. Anu Darshini" },
    now,
    uuid,
  });

  it("is one transaction: note, diagnoses, medicines, then Encounter and Appointment", () => {
    expect(bundle.type).toBe("transaction");
    expect(bundle.entry.map((e) => `${e.request.method} ${e.request.url}`)).toEqual([
      "POST DocumentReference",
      "POST Condition",
      "POST Condition",
      "POST MedicationRequest",
      "POST MedicationRequest",
      "PUT Encounter/enc1",
      "PUT Appointment/apt1",
    ]);
  });

  it("writes the note as an Outpatient Note on the encounter, by Dr. Anu", () => {
    const doc = bundle.entry[0]!.resource as unknown as {
      content: { attachment: { contentType: string; data: string } }[];
    };
    expect(doc).toMatchObject({
      status: "current",
      type: { coding: [{ system: "http://loinc.org", code: "34108-1" }] },
      subject: { reference: "Patient/p1" },
      author: [{ reference: "Practitioner/anu" }],
      context: { encounter: [{ reference: "Encounter/enc1" }] },
      date: "2026-11-22T10:45:00+05:30",
    });
    expect(doc.content[0]!.attachment.contentType).toBe("text/plain");
    expect(fromBase64(doc.content[0]!.attachment.data)).toContain("Findings:\nThroat congested");
  });

  it("saves suspected diagnoses as provisional encounter diagnoses, free text without a code", () => {
    const [dengue, ache] = bundle.entry.slice(1, 3).map(
      (e) =>
        e.resource as unknown as {
          code?: unknown;
          verificationStatus: { coding: { code: string }[] };
        },
    );
    expect(dengue).toMatchObject({
      category: [{ coding: [{ code: "encounter-diagnosis" }] }],
      clinicalStatus: { coding: [{ code: "active" }] },
      verificationStatus: { coding: [{ code: "provisional" }] },
      code: {
        coding: [{ system: "http://snomed.info/sct", code: "38362002" }],
        text: "Dengue fever",
      },
      encounter: { reference: "Encounter/enc1" },
      recorder: { reference: "Practitioner/anu" },
      onsetDateTime: "2026-11-22",
    });
    expect(ache!.code).toEqual({ text: "Body ache" });
    expect(ache!.verificationStatus.coding[0]!.code).toBe("confirmed");
  });

  it("orders medicines with dosage text and the supply duration when days are given", () => {
    const [para, ors] = bundle.entry
      .slice(3, 5)
      .map((e) => e.resource as { dispenseRequest?: unknown });
    expect(para).toMatchObject({
      status: "active",
      intent: "order",
      medicationCodeableConcept: { text: "Paracetamol 650 mg" },
      requester: { reference: "Practitioner/anu" },
      encounter: { reference: "Encounter/enc1" },
      dosageInstruction: [{ text: "1-0-1" }],
      dispenseRequest: { expectedSupplyDuration: { value: 3, code: "d" } },
    });
    expect(ors!.dispenseRequest).toBeUndefined();
  });

  it("finishes the Encounter and fulfils the Appointment, each with If-Match", () => {
    const enc = bundle.entry[5]!;
    expect(enc.request.ifMatch).toBe('W/"4"');
    expect(enc.resource).toMatchObject({
      status: "finished",
      period: { end: "2026-11-22T10:45:00+05:30" },
    });
    expect((enc.resource as FhirEncounter).statusHistory?.map((h) => h.status)).toEqual([
      "arrived",
      "in-progress",
      "finished",
    ]);
    const apt = bundle.entry[6]!;
    expect(apt.request.ifMatch).toBe('W/"2"');
    expect(apt.resource["status"]).toBe("fulfilled");
  });

  it("writes no note when nothing was written, and skips an already fulfilled appointment", () => {
    const empty = checkFinishVisit(draft({ complaint: "" })).values!;
    const b = buildFinishVisitTransaction({
      values: empty,
      patient: { reference: "Patient/p1" },
      encounter,
      appointment: { ...appointment, status: "fulfilled" },
      doctor: { reference: "Practitioner/anu" },
      now,
      uuid,
    });
    expect(b.entry.map((e) => e.resource.resourceType)).toEqual(["Encounter"]);
  });
});

describe("follow-up (spec 05 B)", () => {
  const encounter: FhirEncounter & { id: string } = {
    resourceType: "Encounter",
    id: "enc9",
    meta: { versionId: "3" },
    status: "in-progress",
    subject: { reference: "Patient/p1" },
  };
  const appointment: FhirAppointment & { id: string } = {
    resourceType: "Appointment",
    id: "apt9",
    meta: { versionId: "2" },
    status: "arrived",
  };
  const now = new Date("2026-11-22T05:15:00Z"); // 22 Nov, 10:45 IST
  const build = (followUp: FinishVisitDraft["followUp"], followUpFor = "") =>
    buildFinishVisitTransaction({
      values: checkFinishVisit(draft({ followUp, followUpFor })).values!,
      patient: { reference: "Patient/p1", display: "P. Shruthi" },
      encounter,
      appointment,
      doctor: { reference: "Practitioner/anu", display: "Dr. Anu Darshini" },
      now,
    });

  it("offers None, 3 days, 1 week, 2 weeks, 1 month and 3 months", () => {
    expect(FOLLOW_UP_OPTIONS.map((o) => o.label)).toEqual([
      "3 days",
      "1 week",
      "2 weeks",
      "1 month",
      "3 months",
    ]);
  });

  it("requests a window of ±2 days around the period, ±1 for 3 days", () => {
    const opt = (key: string) => FOLLOW_UP_OPTIONS.find((o) => o.key === key)!;
    expect(followUpWindow(opt("2w"), "2026-11-22")).toEqual({
      start: "2026-12-04",
      end: "2026-12-08",
    });
    expect(followUpWindow(opt("3d"), "2026-11-22")).toEqual({
      start: "2026-11-24",
      end: "2026-11-26",
    });
    expect(followUpWindow(opt("1m"), "2026-11-22")).toEqual({
      start: "2026-12-20",
      end: "2026-12-24",
    });
  });

  it("None adds nothing", () => {
    expect(
      build("none").entry.some(
        (e) => e.resource.resourceType === "Appointment" && e.request.method === "POST",
      ),
    ).toBe(false);
  });

  it("adds a proposed Appointment to the same transaction, without start or token", () => {
    const bundle = build("2w", " BP review ");
    const posted = bundle.entry.filter(
      (e) => e.request.method === "POST" && e.resource.resourceType === "Appointment",
    );
    expect(posted).toHaveLength(1);
    const a = posted[0]!.resource as Record<string, unknown>;
    expect(a["status"]).toBe("proposed");
    expect(a["requestedPeriod"]).toEqual([{ start: "2026-12-04", end: "2026-12-08" }]);
    expect(a["reasonCode"]).toEqual([{ text: "BP review" }]);
    expect(a["description"]).toBe("Follow-up in about 2 weeks");
    expect(a["supportingInformation"]).toEqual([{ reference: "Encounter/enc9" }]);
    expect(a["participant"]).toEqual([
      {
        actor: { reference: "Patient/p1", display: "P. Shruthi" },
        required: "required",
        status: "needs-action",
      },
      {
        actor: { reference: "Practitioner/anu", display: "Dr. Anu Darshini" },
        required: "required",
        status: "needs-action",
      },
    ]);
    expect(a["start"]).toBeUndefined();
    expect(a["identifier"]).toBeUndefined();
    expect(JSON.stringify(a["appointmentType"])).toContain("FOLLOWUP");
  });

  it("defaults the reason to 'Follow-up' and limits the 'for' text", () => {
    const a = build("1w").entry.find(
      (e) => e.request.method === "POST" && e.resource.resourceType === "Appointment",
    )!.resource;
    expect(a["reasonCode"]).toEqual([{ text: "Follow-up" }]);
    const long = checkFinishVisit(draft({ followUp: "1w", followUpFor: "x".repeat(201) }));
    expect(long.errors["followUpFor"]).toBeDefined();
    // Ignored when the doctor chose None.
    expect(checkFinishVisit(draft({ followUpFor: "x".repeat(201) })).values).not.toBeNull();
  });
});
