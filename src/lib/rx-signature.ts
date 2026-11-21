/**
 * The doctor's prescription signature (spec 08 D4, E, G): what gets signed, the verification code,
 * the Provenance that records the signature, the AuditEvent that records each slip opening, and
 * the public verdict. Pure functions, tested beside this file; the server endpoints
 * (src/lib/slip-server.ts) do the FHIR reads and writes.
 *
 * The signature is HMAC-SHA-256 over the slip's clinical content with SIGNING_SECRET: only the
 * server can make one, any change to the content after signing stops it matching, and the
 * Provenance id carries a code anyone can check at /verify.
 */
import { followUpRequest } from "./checkout";
import { clinicDate, formatClinicTime, parseInstant } from "./clinic-time";
import { constantTimeEqual, type SessionRole } from "./session";
import { medicineLine, type VisitRecord } from "./visit-record";

/** Crockford base32: no I, L, O, U, so a code read aloud or retyped is hard to get wrong. */
const CROCKFORD = "0123456789abcdefghjkmnpqrstvwxyz";
/** 10 characters = 50 bits: not guessable. Extended by 2 on a (vanishingly rare) collision. */
export const RX_CODE_LENGTH = 10;
export const RX_CODE_MAX_LENGTH = 16;

export const SIGNATURE_TYPE = {
  system: "urn:iso-astm:E1762-95:2013",
  code: "1.2.840.10065.1.12.1.1",
  display: "Author's Signature",
} as const;
export const EXPORT_TYPE = {
  system: "http://dicom.nema.org/resources/ontology/DCM",
  code: "110106",
  display: "Export",
} as const;
export const RESTRICTED = {
  system: "http://terminology.hl7.org/CodeSystem/v3-Confidentiality",
  code: "R",
  display: "restricted",
} as const;

/** Where the slip says a code can be checked. */
export const VERIFY_HOST = "phoenix-clinic.lovable.app/verify";

const tidy = (text: string) => text.replace(/\s+/g, " ").trim();
const tidyList = (items: string[]) => items.map(tidy).filter(Boolean).sort();

/**
 * The text that is signed: patient, visit, date, diagnoses, medicines, investigations, advice
 * and the doctor's follow-up request. Built from the slip's own lines, so the same content always
 * gives the same text — whitespace, the order the server lists records in, and server-added
 * `meta` don't matter. The follow-up is the doctor's request ("in about 1 week, 1–5 Dec"), not
 * the slot the desk books later, so booking it at checkout doesn't void the signature.
 */
export function slipCanonical(record: VisitRecord): string {
  const patientRef =
    record.encounter.subject?.reference ??
    (record.patient?.id ? `Patient/${record.patient.id}` : "");
  const start = parseInstant(record.encounter.period?.start);
  const request = record.followUp ? followUpRequest(record.followUp) : null;
  return JSON.stringify({
    v: 1,
    patient: patientRef,
    encounter: `Encounter/${record.encounter.id}`,
    date: start ? clinicDate(start) : "",
    diagnoses: tidyList(
      record.diagnoses.map((d) => `${d.label}${d.suspected ? " (suspected)" : ""}`),
    ),
    medicines: tidyList(record.medicines.map((m) => `${m.drug} — ${medicineLine(m)}`)),
    investigations: tidyList(record.investigations.map((x) => x.label)),
    advice: tidy(record.note?.plan ?? ""),
    followUp: request
      ? tidy(`${request.when} ${request.start}/${request.end} ${request.reason}`)
      : "",
  });
}

/** Crockford base32 of the bytes (5 bits per character). */
export function base32(bytes: Uint8Array): string {
  let out = "";
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += CROCKFORD[(buffer >>> (bits - 5)) & 31];
      bits -= 5;
    }
    buffer &= (1 << bits) - 1;
  }
  if (bits > 0) out += CROCKFORD[(buffer << (5 - bits)) & 31];
  return out;
}

/** The code from the signature: its first `length` base32 characters (lower case, as in ids). */
export function rxCode(hmac: Uint8Array, length = RX_CODE_LENGTH): string {
  return base32(hmac).slice(0, length);
}

export const provenanceId = (code: string) => `rx-${code}`;

/** "RX-7K2M9-QXD5A" as printed: groups of five, upper case. */
export function formatRxCode(code: string): string {
  const groups = code.toUpperCase().match(/.{1,5}/g) ?? [];
  return ["RX", ...groups].join("-");
}

/**
 * A code as someone typed it ("RX-7K2M9-QXD5A", "rx7k2m9qxd5a", with spaces): the code, or null
 * when it can't be one. O reads as 0, I and L as 1 (Crockford).
 */
export function parseRxCode(input: unknown): string | null {
  if (typeof input !== "string" || input.length > 64) return null;
  let text = input.toLowerCase().replace(/[\s-]+/g, "");
  if (text.startsWith("rx")) text = text.slice(2);
  text = text.replace(/o/g, "0").replace(/[il]/g, "1");
  if (text.length < RX_CODE_LENGTH || text.length > RX_CODE_MAX_LENGTH) return null;
  return [...text].every((c) => CROCKFORD.includes(c)) ? text : null;
}

export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

export function fromBase64(text: string): Uint8Array | null {
  try {
    return Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

type Reference = { reference: string; display?: string };

export interface FhirProvenance {
  resourceType: "Provenance";
  id?: string;
  target: Reference[];
  recorded: string;
  agent: { type?: unknown; who: Reference }[];
  signature?: {
    type: { system: string; code: string; display: string }[];
    when: string;
    who: Reference;
    sigFormat?: string;
    data?: string;
  }[];
  meta?: unknown;
}

/** The Provenance that records the doctor's signature on one visit's prescription. */
export function buildSignatureProvenance(input: {
  code: string;
  hmac: Uint8Array;
  targets: string[];
  doctor: Reference;
  now: string;
}): FhirProvenance {
  return {
    resourceType: "Provenance",
    id: provenanceId(input.code),
    target: input.targets.map((reference) => ({ reference })),
    recorded: input.now,
    agent: [
      {
        type: {
          coding: [
            {
              system: "http://terminology.hl7.org/CodeSystem/provenance-participant-type",
              code: "author",
              display: "Author",
            },
          ],
        },
        who: input.doctor,
      },
    ],
    signature: [
      {
        type: [{ ...SIGNATURE_TYPE }],
        when: input.now,
        who: input.doctor,
        sigFormat: "text/plain",
        data: toBase64(input.hmac),
      },
    ],
  };
}

/** The HMAC a Provenance records, or null when it has none. */
export function provenanceHmac(provenance: unknown): Uint8Array | null {
  const sig = (provenance as FhirProvenance | null)?.signature?.find((s) =>
    s.type?.some((t) => t.code === SIGNATURE_TYPE.code),
  );
  return sig?.data ? fromBase64(sig.data) : null;
}

export type SignatureState = "signed" | "changed" | "unsigned";

/** Whether the latest signature still matches the content as it is now. */
export function signatureState(provenance: unknown, current: Uint8Array): SignatureState {
  if (!provenance) return "unsigned";
  const signed = provenanceHmac(provenance);
  if (!signed) return "unsigned";
  return constantTimeEqual(signed, current) ? "signed" : "changed";
}

/** What the Provenance points at: the Encounter and everything the slip shows from the visit. */
export function signatureTargets(record: VisitRecord, noteId: string | null): string[] {
  return [
    `Encounter/${record.encounter.id}`,
    ...record.diagnoses.map((d) => `Condition/${d.id}`),
    ...record.medicines.map((m) => `MedicationRequest/${m.id}`),
    ...(noteId ? [`DocumentReference/${noteId}`] : []),
    ...record.investigations.map((x) => `ServiceRequest/${x.id}`),
  ].filter((r) => !r.endsWith("/"));
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "21 Nov 2026 4:05 pm" (clinic time); with `year: false`, "21 Nov 4:05 pm". */
export function clinicStamp(iso: string, year = true): string {
  const d = parseInstant(iso);
  if (!d) return "";
  const [y, m, day] = clinicDate(d).split("-").map(Number) as [number, number, number];
  return `${day} ${MONTHS[m - 1]}${year ? ` ${y}` : ""} ${formatClinicTime(d)}`;
}

const ROLE_WORDS: Record<SessionRole, string> = { doctor: "the doctor", frontdesk: "front desk" };

/** "Copy · reprinted 21 Nov 4:12 pm by front desk". */
export function reprintLabel(at: string, role: SessionRole): string {
  return `Copy · reprinted ${clinicStamp(at, false)} by ${ROLE_WORDS[role]}`;
}

/**
 * One opening of the slip for printing (spec 08 D4): DICOM 110106 Export, action R, the visit as
 * the entity, the role (as its PractitionerRole) as the agent.
 */
export function buildSlipAuditEvent(input: {
  encounterId: string;
  role: SessionRole;
  agent: Reference;
  organization?: Reference | undefined;
  now: string;
}) {
  return {
    resourceType: "AuditEvent" as const,
    type: { ...EXPORT_TYPE },
    action: "R",
    recorded: input.now,
    outcome: "0",
    outcomeDesc: "Prescription slip opened for printing",
    agent: [
      {
        type: { text: input.role === "doctor" ? "Doctor" : "Front desk" },
        who: input.agent,
        requestor: true,
      },
    ],
    source: {
      site: "Phoenix",
      observer: input.organization ?? { display: "Phoenix" },
    },
    entity: [{ what: { reference: `Encounter/${input.encounterId}` } }],
  };
}

/** "F.B." from a name: the initials of the given and family names, never the name itself. */
export function initials(
  name: { text?: string; given?: string[]; family?: string } | undefined,
): string {
  const words =
    name?.given?.length || name?.family
      ? [...(name?.given ?? []), name?.family ?? ""]
      : (name?.text ?? "").split(/\s+/);
  const letters = words
    .flatMap((w) => w.split(/[\s.]+/))
    .filter((w) => /^\p{L}/u.test(w))
    .map((w) => w[0]!.toUpperCase());
  return letters.length ? `${letters.join(".")}.` : "—";
}

export type VerifyAnswer =
  | {
      result: "valid";
      issued: string;
      doctor: string;
      clinic: string;
      patient: string;
      medicines: number;
    }
  | { result: "changed" }
  | { result: "unknown" };

/** The public sentence for a verdict — nothing clinical: no medicine names, no diagnosis, no ids. */
export function verifySentence(answer: VerifyAnswer): string {
  if (answer.result === "unknown") return "No prescription with this code.";
  if (answer.result === "changed") {
    return "✗ This prescription was changed after it was signed. Ask the clinic.";
  }
  const meds = `${answer.medicines} medicine${answer.medicines === 1 ? "" : "s"}`;
  return `✓ Valid prescription · issued ${answer.issued} by ${answer.doctor}, ${answer.clinic} · patient ${answer.patient} · ${meds}`;
}
