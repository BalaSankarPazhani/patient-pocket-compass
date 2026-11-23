/**
 * The simulated health network (spec 10 A, D-045). The challenge's Synthea patients stand for
 * records held at another facility in India's health network (ABDM); src/data/network.json is
 * that network's index. Server-side only: the browser never gets the index, and finds a
 * patient's records only through `POST /api/network/discover` with the ABHA the patient gives.
 *
 * Pure helpers (tested beside this file) and `discover`, which reads the network patient's
 * minimal profile with the server's token.
 */
import { parseAbha } from "./abha";
import type { SessionRole } from "./session";
import { ID_SYSTEM } from "./visits";
import network from "@/data/network.json";

export interface NetworkPatient {
  id: string;
  abha: string;
  abhaNumber: string;
}

export const NETWORK_FACILITY: string = network.facility.name;

/** The curated sensitive codes a consent may leave out (spec 10 E1), as deny codes. */
export function sensitiveCodes(): { system: string; code: string; display: string }[] {
  return network.sensitive.map(({ system, code, display }) => ({ system, code, display }));
}
const PATIENTS: NetworkPatient[] = network.patients;
const IDS = new Set(PATIENTS.map((p) => p.id));

/** The FHIR ids of every network patient. */
export function networkPatientIds(): string[] {
  return PATIENTS.map((p) => p.id);
}

export function isNetworkPatient(id: string | null | undefined): boolean {
  return Boolean(id) && IDS.has(id!);
}

/** The network patient an ABHA address or number belongs to, or null. */
export function findNetworkPatient(abha: string): NetworkPatient | null {
  const parsed = parseAbha(abha);
  if (!parsed.ok) return null;
  return (
    PATIENTS.find((p) =>
      parsed.kind === "address" ? p.abha === parsed.value : p.abhaNumber === parsed.value,
    ) ?? null
  );
}

/** "Patient/<network id>" (optionally absolute or versioned) → the id; anything else → null. */
export function networkIdOfReference(reference: string): string | null {
  const m = /(?:^|\/)Patient\/([A-Za-z0-9\-.]{1,64})(?:\/_history\/[^/]+)?$/.exec(reference);
  return m && IDS.has(m[1]!) ? m[1]! : null;
}

/** Whether a text mentions any network patient id at all (a cheap first check). */
export function mentionsNetworkPatient(text: string): boolean {
  for (const id of IDS) if (text.includes(id)) return true;
  return false;
}

type Json = unknown;

/**
 * Whether a resource is a network patient's or points at one: the network Patient itself, or any
 * `reference` anywhere in it to a network Patient. A local Patient's own `link` (records of the
 * same person elsewhere, spec 10 E) is the one place such a reference is allowed: it says who the
 * patient is, not what the network holds.
 */
export function referencesNetworkPatient(resource: Json): boolean {
  if (!resource || typeof resource !== "object") return false;
  const r = resource as { resourceType?: unknown; id?: unknown };
  if (r.resourceType === "Patient" && typeof r.id === "string" && IDS.has(r.id)) return true;
  const skipTopLevel = r.resourceType === "Patient" ? "link" : null;
  const walk = (value: Json, top: boolean): boolean => {
    if (Array.isArray(value)) return value.some((v) => walk(v, false));
    if (!value || typeof value !== "object") return false;
    for (const [key, v] of Object.entries(value as Record<string, Json>)) {
      if (top && key === skipTopLevel) continue;
      if (key === "reference" && typeof v === "string" && networkIdOfReference(v)) return true;
      if (v && typeof v === "object" && walk(v, false)) return true;
    }
    return false;
  };
  return walk(resource, true);
}

// ---------------------------------------------------------------------------------------------
// The minimal profile discover shows (spec 10 A2)

export interface RecordCounts {
  visits: number;
  conditions: number;
  medicines: number;
  labs: number;
  immunizations: number;
  allergies: number;
}

export interface NetworkProfile {
  facility: string;
  /** Given-name initial + family name, e.g. "E. Nader". */
  name: string;
  birthYear: string | null;
  gender: string | null;
  counts: RecordCounts;
  /** Years of the first and the latest visit, e.g. "2008" and "2026". */
  from: string | null;
  to: string | null;
}

const COUNT_SEARCHES: [keyof RecordCounts, string][] = [
  ["visits", "Encounter?patient={id}&_summary=count"],
  ["conditions", "Condition?patient={id}&_summary=count"],
  ["medicines", "MedicationRequest?patient={id}&_summary=count"],
  ["labs", "Observation?patient={id}&category=laboratory&_summary=count"],
  ["immunizations", "Immunization?patient={id}&_summary=count"],
  ["allergies", "AllergyIntolerance?patient={id}&_summary=count"],
];

/** ONE batch: the Patient, six counts, and the first and latest visit. */
export function buildDiscoverBatch(id: string) {
  const ref = `Patient/${id}`;
  const urls = [
    `Patient/${id}?_elements=name,gender,birthDate`,
    ...COUNT_SEARCHES.map(([, url]) => url.replace("{id}", ref)),
    `Encounter?patient=${ref}&_sort=date&_count=1&_elements=period`,
    `Encounter?patient=${ref}&_sort=-date&_count=1&_elements=period`,
  ];
  return {
    resourceType: "Bundle" as const,
    type: "batch" as const,
    entry: urls.map((url) => ({ request: { method: "GET" as const, url } })),
  };
}

type Resource = { resourceType?: string; [key: string]: unknown };
type BatchResponse = {
  entry?: { resource?: Resource & { total?: number; entry?: { resource?: Resource }[] } }[];
};

/** "E. Nader" from a FHIR name: the first given name's initial and the family name. */
export function initialAndFamily(
  name: { given?: string[]; family?: string; text?: string } | undefined,
): string {
  const given = name?.given?.[0]?.trim();
  const family = name?.family?.trim();
  if (given && family) return `${given[0]!.toUpperCase()}. ${family}`;
  return family || given || name?.text?.trim() || "Unnamed";
}

const yearOf = (encounter: Resource | undefined) => {
  const start = (encounter?.["period"] as { start?: string } | undefined)?.start;
  return start && /^\d{4}/.test(start) ? start.slice(0, 4) : null;
};

/** The profile from the batch's answers (in buildDiscoverBatch's order). */
export function toProfile(response: BatchResponse): NetworkProfile | null {
  const parts = (response.entry ?? []).map((e) => e.resource);
  const patient = parts[0];
  if (patient?.resourceType !== "Patient") return null;
  const counts = Object.fromEntries(
    COUNT_SEARCHES.map(([key], i) => [key, parts[1 + i]?.total ?? 0]),
  ) as unknown as RecordCounts;
  const first = parts[7]?.entry?.[0]?.resource;
  const latest = parts[8]?.entry?.[0]?.resource;
  const birthDate = typeof patient["birthDate"] === "string" ? patient["birthDate"] : "";
  return {
    facility: NETWORK_FACILITY,
    name: initialAndFamily((patient["name"] as { given?: string[]; family?: string }[])?.[0]),
    birthYear: /^\d{4}/.test(birthDate) ? birthDate.slice(0, 4) : null,
    gender: typeof patient["gender"] === "string" ? patient["gender"] : null,
    counts,
    from: yearOf(first),
    to: yearOf(latest),
  };
}

/** "14 visits, 6 conditions, 9 medicines, 32 lab results, 2008–2026" (zero counts left out). */
export function profileSummary(profile: NetworkProfile): string {
  const c = profile.counts;
  const part = (n: number, one: string, many: string) =>
    n > 0 ? `${n} ${n === 1 ? one : many}` : null;
  const items = [
    part(c.visits, "visit", "visits"),
    part(c.conditions, "condition", "conditions"),
    part(c.medicines, "medicine", "medicines"),
    part(c.labs, "lab result", "lab results"),
    part(c.immunizations, "immunization", "immunizations"),
    part(c.allergies, "allergy", "allergies"),
  ].filter(Boolean);
  const range =
    profile.from && profile.to
      ? profile.from === profile.to
        ? profile.from
        : `${profile.from}–${profile.to}`
      : null;
  return [...items, ...(range ? [range] : [])].join(", ") || "No records";
}

// ---------------------------------------------------------------------------------------------
// Audit (spec 10 A3, E2, F1, G1)

export const AUDIT_SUBTYPE_SYSTEM = "https://phoenix-clinic.lovable.app/audit";

export type NetworkAuditSubtype =
  | "discover"
  | "not-this-person"
  | "otp"
  | "consent"
  | "consent-declined"
  | "consent-withdrawn"
  | "shared-read";

const SUBTYPE_DISPLAY: Record<NetworkAuditSubtype, string> = {
  discover: "Looked for records at other facilities",
  "not-this-person": "Found records are not this patient's",
  otp: "Patient confirmed their ABHA (demo OTP)",
  consent: "Patient's consent to share recorded",
  "consent-declined": "Patient declined to share",
  "consent-withdrawn": "Sharing withdrawn",
  "shared-read": "Shared records opened for treatment",
};

/** The role's PractitionerRole, by its Phoenix identifier: no lookup needed to name it. */
export function roleAgent(role: SessionRole) {
  return role === "doctor"
    ? {
        identifier: { system: ID_SYSTEM, value: "anu-darshini-doctor" },
        display: "Dr. Anu Darshini",
      }
    : {
        identifier: { system: ID_SYSTEM, value: "sheikh-rahman-frontdesk" },
        display: "Mr. Sheikh Rahman",
      };
}

/**
 * One AuditEvent for the network and consent endpoints: a RESTful operation with Phoenix's
 * subtype, the role as the requesting agent, and what it was about. Never names an ABHA.
 */
export function buildNetworkAuditEvent(input: {
  subtype: NetworkAuditSubtype;
  role: SessionRole;
  now: string;
  /** "0" success, "4" minor failure (nothing found, refused). */
  outcome?: "0" | "4";
  outcomeDesc?: string;
  entities?: { reference: string }[];
  /** Put on the first entity as its name: the OTP challenge id, so its tries can be counted. */
  entityName?: string;
  purposeTreat?: boolean;
}) {
  return {
    resourceType: "AuditEvent" as const,
    type: {
      system: "http://terminology.hl7.org/CodeSystem/audit-event-type",
      code: "rest",
      display: "RESTful Operation",
    },
    subtype: [
      {
        system: AUDIT_SUBTYPE_SYSTEM,
        code: input.subtype,
        display: SUBTYPE_DISPLAY[input.subtype],
      },
    ],
    action: input.subtype === "shared-read" || input.subtype === "discover" ? "R" : "U",
    recorded: input.now,
    outcome: input.outcome ?? "0",
    ...(input.outcomeDesc ? { outcomeDesc: input.outcomeDesc } : {}),
    ...(input.purposeTreat
      ? {
          purposeOfEvent: [
            {
              coding: [
                {
                  system: "http://terminology.hl7.org/CodeSystem/v3-ActReason",
                  code: "TREAT",
                  display: "treatment",
                },
              ],
            },
          ],
        }
      : {}),
    agent: [
      {
        type: { text: input.role === "doctor" ? "Doctor" : "Front desk" },
        who: roleAgent(input.role),
        requestor: true,
      },
    ],
    source: { site: "Phoenix", observer: { display: "Phoenix" } },
    ...(input.entities?.length
      ? {
          entity: input.entities.map((what, i) => ({
            what,
            ...(i === 0 && input.entityName ? { name: input.entityName } : {}),
          })),
        }
      : {}),
  };
}
