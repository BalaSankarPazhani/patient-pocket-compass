import { describe, expect, it } from "vitest";

import { bookFollowUp } from "./checkout";
import {
  base32,
  buildSignatureProvenance,
  buildSlipAuditEvent,
  clinicStamp,
  formatRxCode,
  initials,
  parseRxCode,
  provenanceHmac,
  reprintLabel,
  rxCode,
  signatureState,
  signatureTargets,
  slipCanonical,
  verifySentence,
} from "./rx-signature";
import { hmacSha256 } from "./session";
import type { VisitRecord } from "./visit-record";
import type { FhirAppointment } from "./visits";

const proposed: FhirAppointment = {
  resourceType: "Appointment",
  id: "fu1",
  meta: { versionId: "1" },
  status: "proposed",
  description: "Follow-up in about 1 week",
  requestedPeriod: [{ start: "2026-12-01", end: "2026-12-05" }],
  reasonCode: [{ text: "BP review" }],
  participant: [{ actor: { reference: "Patient/p1" }, status: "needs-action" }],
};

const record: VisitRecord = {
  encounter: {
    resourceType: "Encounter",
    id: "e1",
    status: "finished",
    period: { start: "2026-11-26T10:00:00+05:30" },
    subject: { reference: "Patient/p1" },
  },
  patient: { resourceType: "Patient", id: "p1", name: [{ text: "Fathima Beevi" }] },
  appointment: null,
  token: 7,
  noteText: null,
  note: { complaint: "", findings: "", plan: "Rest; review if breathless.", stillActive: [] },
  diagnoses: [
    { id: "c1", label: "Hypertension", suspected: false },
    { id: "c2", label: "Costochondritis", suspected: true },
  ],
  investigations: [{ id: "s1", label: "ECG" }],
  medicines: [
    {
      id: "m1",
      drug: "Paracetamol 650 mg tablet",
      dosage: "1 tablet · 1-0-1 after food",
      days: 5,
      instruction: "",
    },
    {
      id: "m2",
      drug: "Amlodipine 5 mg tablet",
      dosage: "1 tablet · 1-0-0",
      days: 30,
      instruction: "",
    },
  ],
  vitals: [],
  followUp: proposed,
};

describe("slipCanonical", () => {
  it("is the same for the same content: list order, whitespace and meta don't matter", () => {
    const shuffled: VisitRecord = {
      ...record,
      encounter: {
        ...record.encounter,
        meta: { versionId: "9", lastUpdated: "x" },
      } as VisitRecord["encounter"],
      diagnoses: [...record.diagnoses].reverse(),
      medicines: [...record.medicines].reverse().map((m) => ({ ...m, drug: `  ${m.drug}  ` })),
      note: { ...record.note!, plan: "Rest;   review if\nbreathless. " },
      vitals: [{ resourceType: "Observation", status: "final" }],
      token: 99,
    };
    expect(slipCanonical(shuffled)).toBe(slipCanonical(record));
  });

  it("doesn't change when the desk books the follow-up at checkout", () => {
    const booked = bookFollowUp(proposed, "2026-12-02", "10:15", {
      location: { reference: "Location/opd" },
    });
    expect(slipCanonical({ ...record, followUp: booked })).toBe(slipCanonical(record));
  });

  it("changes when a medicine, a diagnosis, the advice or the patient changes", () => {
    const base = slipCanonical(record);
    const m = record.medicines.map((x, i) => (i === 0 ? { ...x, days: 7 } : x));
    expect(slipCanonical({ ...record, medicines: m })).not.toBe(base);
    expect(slipCanonical({ ...record, diagnoses: record.diagnoses.slice(1) })).not.toBe(base);
    expect(slipCanonical({ ...record, note: { ...record.note!, plan: "Rest." } })).not.toBe(base);
    const other = { ...record.encounter, subject: { reference: "Patient/p2" } };
    expect(slipCanonical({ ...record, encounter: other })).not.toBe(base);
  });
});

describe("the verification code", () => {
  it("is Crockford base32 of the HMAC, 10 characters by default", async () => {
    expect(base32(new Uint8Array([0xff]))).toBe("zw");
    expect(base32(new Uint8Array([0, 0, 0, 0, 0]))).toBe("00000000");
    const hmac = await hmacSha256("secret", slipCanonical(record));
    const code = rxCode(hmac);
    expect(code).toMatch(/^[0-9a-hjkmnp-tv-z]{10}$/);
    expect(rxCode(hmac, 12).startsWith(code)).toBe(true);
  });

  it("prints in groups of five and reads back however it is typed", () => {
    expect(formatRxCode("7k2m9qxd5a")).toBe("RX-7K2M9-QXD5A");
    for (const typed of [
      "RX-7K2M9-QXD5A",
      "rx7k2m9qxd5a",
      " rx 7k2m9 qxd5a ",
      "7K2M9QXD5A",
      "RX-7K2M9-QXD5A".replace("0", "O"),
    ]) {
      expect(parseRxCode(typed)).toBe("7k2m9qxd5a");
    }
    expect(parseRxCode("RX-0O1IL-00000")).toBe("00111" + "00000");
    for (const bad of ["", "RX-7K2M", "RX-7K2M9-QXD5U", "<script>", null, 42, "x".repeat(80)]) {
      expect(parseRxCode(bad)).toBeNull();
    }
  });
});

describe("the signature Provenance", () => {
  it("targets the visit's records and carries the HMAC as an Author's Signature", async () => {
    const hmac = await hmacSha256("secret", slipCanonical(record));
    const targets = signatureTargets(record, "d1");
    expect(targets).toEqual([
      "Encounter/e1",
      "Condition/c1",
      "Condition/c2",
      "MedicationRequest/m1",
      "MedicationRequest/m2",
      "DocumentReference/d1",
      "ServiceRequest/s1",
    ]);
    const p = buildSignatureProvenance({
      code: rxCode(hmac),
      hmac,
      targets,
      doctor: { reference: "Practitioner/anu", display: "Dr. Anu Darshini" },
      now: "2026-11-26T16:05:00+05:30",
    });
    expect(p.id).toBe(`rx-${rxCode(hmac)}`);
    expect(p.signature![0]).toMatchObject({
      type: [{ system: "urn:iso-astm:E1762-95:2013", code: "1.2.840.10065.1.12.1.1" }],
      when: "2026-11-26T16:05:00+05:30",
      who: { reference: "Practitioner/anu" },
      sigFormat: "text/plain",
    });
    expect(provenanceHmac(p)).toEqual(hmac);
    expect(signatureState(p, hmac)).toBe("signed");
    const changed = await hmacSha256("secret", slipCanonical({ ...record, diagnoses: [] }));
    expect(signatureState(p, changed)).toBe("changed");
    expect(signatureState(null, hmac)).toBe("unsigned");
    expect(signatureState({ resourceType: "Provenance" }, hmac)).toBe("unsigned");
  });
});

describe("slip openings (D4)", () => {
  it("records an Export with the visit and the role", () => {
    const e = buildSlipAuditEvent({
      encounterId: "e1",
      role: "frontdesk",
      agent: { reference: "PractitionerRole/r2", display: "Mr. Sheikh Rahman" },
      now: "2026-11-26T16:12:00+05:30",
    });
    expect(e).toMatchObject({
      resourceType: "AuditEvent",
      type: { system: "http://dicom.nema.org/resources/ontology/DCM", code: "110106" },
      action: "R",
      recorded: "2026-11-26T16:12:00+05:30",
      agent: [{ who: { reference: "PractitionerRole/r2" }, requestor: true }],
      entity: [{ what: { reference: "Encounter/e1" } }],
    });
    expect(e.source.observer).toBeDefined();
  });

  it("labels a reprint with its time and who", () => {
    expect(reprintLabel("2026-11-21T16:12:00+05:30", "frontdesk")).toBe(
      "Copy · reprinted 21 Nov 4:12 pm by front desk",
    );
    expect(clinicStamp("2026-11-21T10:35:00Z")).toBe("21 Nov 2026 4:05 pm");
  });
});

describe("the public answer (G)", () => {
  it("shows initials, the issue date, the doctor and a count — nothing clinical", () => {
    expect(initials({ text: "Fathima Beevi" })).toBe("F.B.");
    expect(initials({ given: ["R."], family: "Karthikeyan" })).toBe("R.K.");
    expect(initials(undefined)).toBe("—");
    const valid = verifySentence({
      result: "valid",
      issued: "21 Nov 2026",
      doctor: "Dr. Anu Darshini",
      clinic: "Swasthya Clinic",
      patient: "F.B.",
      medicines: 3,
    });
    expect(valid).toBe(
      "✓ Valid prescription · issued 21 Nov 2026 by Dr. Anu Darshini, Swasthya Clinic · patient F.B. · 3 medicines",
    );
    expect(verifySentence({ result: "changed" })).toBe(
      "✗ This prescription was changed after it was signed. Ask the clinic.",
    );
    expect(verifySentence({ result: "unknown" })).toBe("No prescription with this code.");
  });
});
