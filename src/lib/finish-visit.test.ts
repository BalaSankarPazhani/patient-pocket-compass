import { describe, expect, it } from "vitest";

import {
  COMMON_DIAGNOSES,
  FOLLOW_UP_OPTIONS,
  appendToPlan,
  buildFinishVisitTransaction,
  followUpWindow,
  checkFinishVisit,
  emptyMedicine,
  fromBase64,
  searchDiagnoses,
  toBase64,
  visitNoteText,
  type FinishVisitDraft,
  type MedicineDraft,
} from "./finish-visit";
import { dosageFromDefault, emptyDosage, type DosageDraft } from "./dosage";
import { findMedicine } from "./medicines";
import type { FhirEncounter } from "./visits";

/** A medicine row picked from the catalogue, optionally changed. */
function picked(name: string, dosage: Partial<DosageDraft> = {}): MedicineDraft {
  const m = findMedicine(name)!;
  return {
    drug: m.name,
    catalogueId: m.id,
    route: m.route,
    dosage: { ...dosageFromDefault(m.default, m.route), ...dosage },
  };
}

/** A free-text medicine row. */
const typed = (drug: string, dosage: Partial<DosageDraft> = {}): MedicineDraft => ({
  drug,
  catalogueId: null,
  route: null,
  dosage: { ...emptyDosage(), ...dosage },
});

const draft = (overrides: Partial<FinishVisitDraft> = {}): FinishVisitDraft => ({
  complaint: "Fever for 3 days",
  findings: "",
  plan: "",
  diagnoses: [],
  stillActive: [],
  investigations: [],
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

describe("appending to Plan / advice", () => {
  it("adds a line, or starts the plan", () => {
    expect(appendToPlan("", "Stop smoking.")).toBe("Stop smoking.");
    expect(appendToPlan("Fluids, rest.\n\n", "Stop smoking.")).toBe("Fluids, rest.\nStop smoking.");
  });
});

describe("checking the panel", () => {
  it("accepts an almost empty panel and ignores empty medicine rows", () => {
    const { values, errors } = checkFinishVisit(draft());
    expect(errors).toEqual({});
    expect(values?.medicines).toEqual([]);
  });

  it("needs the drug and a complete dosage on a started row", () => {
    const { values, errors } = checkFinishVisit(
      draft({
        medicines: [
          typed("Paracetamol 650 mg", { days: "3" }),
          typed("", { amount: "1", pattern: ["1", "0", "1"], days: "0" }),
          typed("ORS", { amount: "1", how: "sos", days: "2.5" }),
          picked("Moxifloxacin 0.5% eye drops"),
        ],
      }),
    );
    expect(values).toBeNull();
    expect(errors).toEqual({
      "amount-0": "Enter the amount, e.g. 1 or 0.5.",
      "pattern-0": "Enter at least one dose, e.g. 1-0-1.",
      "drug-1": "Enter the medicine.",
      "days-1": "Days must be a whole number from 1 to 365.",
      "days-2": "Days must be a whole number from 1 to 365.",
      "site-3": "Choose the eye.",
    });
  });

  it("keeps medicines and trimmed diagnoses", () => {
    const { values } = checkFinishVisit(
      draft({
        diagnoses: [{ label: " Dengue fever ", code: "38362002", suspected: true }],
        medicines: [
          picked("Paracetamol 650 mg tablet"),
          typed(" ORS ", { amount: "1", how: "sos" }),
        ],
      }),
    );
    expect(values?.diagnoses).toEqual([
      { label: "Dengue fever", code: "38362002", suspected: true },
    ]);
    expect(values?.medicines.map((m) => m.drug)).toEqual(["Paracetamol 650 mg tablet", "ORS"]);
    expect(values?.medicines[0]?.dosage).toMatchObject({ amount: 1, pattern: [1, 0, 1], days: 3 });
    expect(values?.medicines[1]?.dosage).toMatchObject({ unit: "dose", how: "sos", route: null });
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
        picked("Paracetamol 650 mg tablet"),
        typed("ORS sachet", { amount: "1", how: "sos", food: null }),
      ],
    }),
  );
  const bundle = buildFinishVisitTransaction({
    values: values!,
    patient: { reference: "Patient/p1", display: "P. Shruthi" },
    encounter,
    doctor: { reference: "Practitioner/anu", display: "Dr. Anu Darshini" },
    now,
    uuid,
  });

  it("is one transaction: note, diagnoses, medicines, then the Encounter", () => {
    expect(bundle.type).toBe("transaction");
    expect(bundle.entry.map((e) => `${e.request.method} ${e.request.url}`)).toEqual([
      "POST DocumentReference",
      "POST Condition",
      "POST Condition",
      "POST MedicationRequest",
      "POST MedicationRequest",
      "PUT Encounter/enc1",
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
    // coding.display is SNOMED's preferred term ("Dengue"); the doctor's label stays the text.
    expect((dengue!.code as { coding: { display: string }[] }).coding[0]!.display).toBe("Dengue");
    expect(ache!.code).toEqual({ text: "Body ache" });
    expect(ache!.verificationStatus.coding[0]!.code).toBe("confirmed");
  });

  it("orders medicines with a structured dosage (catalogue and free text)", () => {
    const [para, ors] = bundle.entry
      .slice(3, 5)
      .map(
        (e) => e.resource as unknown as { dispenseRequest?: unknown; dosageInstruction: unknown[] },
      );
    expect(para).toMatchObject({
      status: "active",
      intent: "order",
      medicationCodeableConcept: { text: "Paracetamol 650 mg tablet" },
      requester: { reference: "Practitioner/anu" },
      encounter: { reference: "Encounter/enc1" },
      dosageInstruction: [
        {
          text: "1 tablet · 1-0-1 · after food · 3 days",
          patientInstruction: "Take 1 tablet in the morning and 1 at night, after food, for 3 days",
          timing: { repeat: { frequency: 2, when: ["PCM", "PCV"], boundsDuration: { value: 3 } } },
          route: { coding: [{ code: "26643006" }] },
          doseAndRate: [{ doseQuantity: { value: 1, unit: "tablet" } }],
        },
      ],
    });
    // The duration lives in the dosage now; no separate supply duration.
    expect(para!.dispenseRequest).toBeUndefined();
    expect(ors!.dosageInstruction).toEqual([
      {
        text: "1 dose · when needed (SOS)",
        patientInstruction: "Take 1 dose when needed",
        asNeededBoolean: true,
        doseAndRate: [{ doseQuantity: { value: 1, unit: "dose" } }],
      },
    ]);
  });

  it("orders investigations as ServiceRequests between diagnoses and medicines", () => {
    const { values: v } = checkFinishVisit(
      draft({
        investigations: [
          { key: "ns1", label: "Dengue NS1 antigen", reasons: ["Observation/t1"] },
          { key: "free:stool routine", label: " Stool routine ", reasons: [] },
        ],
        medicines: [picked("Paracetamol 650 mg tablet")],
      }),
    );
    const b = buildFinishVisitTransaction({
      values: v!,
      patient: { reference: "Patient/p1" },
      encounter,
      doctor: { reference: "Practitioner/anu" },
      now,
      uuid,
    });
    expect(b.entry.map((e) => `${e.request.method} ${e.request.url}`)).toEqual([
      "POST DocumentReference",
      "POST ServiceRequest",
      "POST ServiceRequest",
      "POST MedicationRequest",
      "PUT Encounter/enc1",
    ]);
    expect(b.entry[1]!.resource).toMatchObject({
      status: "active",
      intent: "order",
      code: { coding: [{ code: "75377-2" }], text: "Dengue NS1 antigen" },
      encounter: { reference: "Encounter/enc1" },
      requester: { reference: "Practitioner/anu" },
      authoredOn: "2026-11-22T10:45:00+05:30",
      reasonReference: [{ reference: "Observation/t1" }],
    });
    expect(b.entry[2]!.resource["code"]).toEqual({ text: "Stool routine" });
    // The note lists them, so Today's note shows them.
    const doc = b.entry[0]!.resource as unknown as {
      content: { attachment: { data: string } }[];
    };
    expect(fromBase64(doc.content[0]!.attachment.data)).toContain(
      "Investigations:\nDengue NS1 antigen; Stool routine",
    );
  });

  it("finishes the Encounter with If-Match; the Appointment waits for checkout", () => {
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
    expect(bundle.entry.some((e) => e.request.url.startsWith("Appointment/"))).toBe(false);
  });

  it("writes no note when nothing was written", () => {
    const empty = checkFinishVisit(draft({ complaint: "" })).values!;
    const b = buildFinishVisitTransaction({
      values: empty,
      patient: { reference: "Patient/p1" },
      encounter,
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
  const now = new Date("2026-11-22T05:15:00Z"); // 22 Nov, 10:45 IST
  const build = (followUp: FinishVisitDraft["followUp"], followUpFor = "") =>
    buildFinishVisitTransaction({
      values: checkFinishVisit(draft({ followUp, followUpFor })).values!,
      patient: { reference: "Patient/p1", display: "P. Shruthi" },
      encounter,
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

describe("dictated medicines (spec 07 G3)", () => {
  const dictated = {
    drug: "Amlodipine 5 mg tablet",
    catalogueId: "m059",
    route: "oral" as const,
    dosage: {
      amount: "1",
      unit: "tablet" as const,
      how: "pattern" as const,
      pattern: ["1", "0", "0"] as [string, string, string],
      everyHours: 6,
      food: null,
      site: null,
      duration: "days" as const,
      days: "30",
    },
  };

  it("refuses to finish while a dictated row is unconfirmed; confirmed, it saves", () => {
    const unconfirmed = checkFinishVisit(
      draft({ medicines: [{ ...dictated, dictated: { heard: "amlodipine…", unparsed: [] } }] }),
    );
    expect(unconfirmed.values).toBeNull();
    expect(unconfirmed.errors["dictated-0"]).toBe("Confirm or delete this dictated medicine.");
    const confirmed = checkFinishVisit(draft({ medicines: [dictated] }));
    expect(confirmed.errors).toEqual({});
    expect(confirmed.values?.medicines.map((m) => m.drug)).toEqual(["Amlodipine 5 mg tablet"]);
  });
});
