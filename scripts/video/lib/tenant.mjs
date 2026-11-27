// Tenant helpers shared by prepare.mjs and cleanup.mjs (spec 11). Node built-ins only.
//
// Everything here deletes by exact id, never by name or prefix, and lists before it deletes.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { clinicRefs } from "../../lib/clinic.mjs";
import { MRN_SYSTEM } from "../../lib/demo-cast.mjs";
import { describe, resourceDate } from "../../lib/demo-day-clear.mjs";
import { fhir, searchAll } from "../../lib/fhir.mjs";

export const ABHA_SYSTEM = "https://phoenix-clinic.lovable.app/id/abha-demo";
export const OFFSET_MIN = 330; // Asia/Kolkata, no DST

const here = path.dirname(fileURLToPath(import.meta.url));
export const repoRoot = path.resolve(here, "..", "..", "..");
const CHUNK = 20;
const q = (s) => encodeURIComponent(s);
const pad = (n) => String(n).padStart(2, "0");

/** Today's date in clinic time (IST). */
export function clinicToday(now = new Date()) {
  const w = new Date(now.getTime() + OFFSET_MIN * 60_000);
  return `${w.getUTCFullYear()}-${pad(w.getUTCMonth() + 1)}-${pad(w.getUTCDate())}`;
}

/** Ids of the simulated network's patients (src/data/network.json): never deleted or changed. */
export async function networkIds() {
  const json = JSON.parse(await readFile(path.join(repoRoot, "src/data/network.json"), "utf8"));
  const ids = new Set();
  const walk = (v) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") {
      if (typeof v.id === "string") ids.add(v.id);
      Object.values(v).forEach(walk);
    }
  };
  walk(json);
  return ids;
}

/** Resources of `type` whose `param` points at any of `refs` (chunked, every page). */
export async function referencing(type, param, refs, headers = {}) {
  const out = [];
  for (let i = 0; i < refs.length; i += CHUNK) {
    const part = refs.slice(i, i + CHUNK).join(",");
    out.push(...(await searchAll(`${type}?${param}=${q(part)}&_count=200`, 20, headers)));
  }
  return out;
}

/** GET a resource by id, or null when it is gone (404/410). */
export async function readOrNull(type, id) {
  const { status, body } = await fhir("GET", `${type}/${id}`, { allowStatus: [404, 410] });
  return status === 200 ? body : null;
}

/**
 * The signature Provenances and AuditEvents that point at any of `resources` — what the app
 * writes at Finish visit (Provenance rx-…), when the slip opens (AuditEvent 110106) and in the
 * consent flow. seed-demo-day --clear doesn't delete these.
 */
export async function auditTrailFor(resources) {
  const refs = resources.map((r) => `${r.resourceType}/${r.id}`);
  if (!refs.length) return [];
  const noCache = { "cache-control": "no-cache" };
  const [prov, audit] = await Promise.all([
    referencing("Provenance", "target", refs, noCache),
    referencing("AuditEvent", "entity", refs, noCache),
  ]);
  const seen = new Set();
  return [...prov, ...audit].filter((r) => {
    const key = `${r.resourceType}/${r.id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** The resources that reference `type/id` (HAPI `_revinclude=*`), excluding itself. */
export async function referencedBy(type, id) {
  const all = await searchAll(`${type}?_id=${q(id)}&_revinclude=*&_count=200`, 20, {
    "cache-control": "no-cache",
  });
  return all.filter((r) => !(r.resourceType === type && r.id === id));
}

/** The ABHA every recorder-made patient carries (flow 7a registers Eliseo Nader with it). */
export const RECORDER_ABHA = "eliseo.nader@sbx";

/**
 * Reasons a Patient may not be deleted: asked for by exact id, not in network.json, managed by
 * Swasthya Clinic, carrying the recorder's ABHA, and — since the app gives every patient it
 * registers an MRN (spec 12 A1) — carrying an MRN.
 */
export function patientRefusals(patient, network, organizationRef) {
  const problems = [];
  const key = `Patient/${patient.id}`;
  if (network.has(patient.id)) problems.push(`${key} is in src/data/network.json`);
  if (patient.managingOrganization?.reference !== organizationRef) {
    problems.push(`${key} is not managed by Swasthya Clinic`);
  }
  if (!patient.identifier?.some((i) => i.system === ABHA_SYSTEM && i.value === RECORDER_ABHA)) {
    problems.push(`${key} does not carry ABHA ${RECORDER_ABHA}`);
  }
  if (
    !patient.identifier?.some((i) => i.system === MRN_SYSTEM && /^SWC-\d{4,}$/.test(i.value ?? ""))
  ) {
    problems.push(`${key} has no MRN`);
  }
  return problems;
}

const DELETE_RANK = {
  AuditEvent: 0,
  Provenance: 1,
  Invoice: 2,
  Observation: 3,
  DocumentReference: 4,
  ServiceRequest: 5,
  Condition: 6,
  MedicationRequest: 7,
  Consent: 8,
  Encounter: 9,
  Appointment: 10,
  Patient: 11,
};

/** Referrers before what they point at; a derived Observation (BMI) before its sources. */
export function deleteOrder(resources) {
  return [...resources].sort(
    (a, b) =>
      (DELETE_RANK[a.resourceType] ?? 99) - (DELETE_RANK[b.resourceType] ?? 99) ||
      (b.derivedFrom ? 1 : 0) - (a.derivedFrom ? 1 : 0),
  );
}

/**
 * Everything one local patient brought onto the tenant, found by walking references outwards from
 * the Patient (and a Consent, when given): their Appointments, Encounters, what sits on those
 * Encounters, the Consent, and the Provenance/AuditEvents about any of them. Returns
 * { found, problems }: `found` in delete order; any problem means delete nothing.
 * `allowedDates` limits the Appointments to those clinic days.
 */
export async function planPatientRemoval({ patientId, consentId, allowedDates }) {
  const problems = [];
  const network = await networkIds();
  const found = new Map();
  const add = (r) => found.set(`${r.resourceType}/${r.id}`, r);

  const patient = patientId ? await readOrNull("Patient", patientId) : null;
  if (patient) {
    const { organization } = await clinicRefs();
    problems.push(...patientRefusals(patient, network, organization.reference));
    add(patient);
  }
  const consent = consentId ? await readOrNull("Consent", consentId) : null;
  if (consent) {
    const who = consent.patient?.reference?.split("/").pop();
    if (patientId && who !== patientId) {
      problems.push(`Consent/${consentId} is for Patient/${who}, not Patient/${patientId}`);
    }
    add(consent);
  }

  // Walk: anything referencing what we have, until nothing new turns up (bounded).
  const ALLOWED = new Set([
    "Appointment",
    "Encounter",
    "Observation",
    "Consent",
    "AuditEvent",
    "Provenance",
  ]);
  let frontier = [...found.values()];
  for (let depth = 0; frontier.length && depth < 4; depth++) {
    const next = [];
    for (const r of frontier) {
      if (r.resourceType === "AuditEvent" || r.resourceType === "Provenance") continue;
      for (const ref of await referencedBy(r.resourceType, r.id)) {
        const key = `${ref.resourceType}/${ref.id}`;
        if (found.has(key)) continue;
        if (ref.resourceType === "Patient" && network.has(ref.id)) continue; // a link, not ours
        if (!ALLOWED.has(ref.resourceType)) {
          problems.push(`${key} references ${r.resourceType}/${r.id}: not a type this removes`);
          continue;
        }
        add(ref);
        next.push(ref);
      }
    }
    frontier = next;
  }

  for (const r of found.values()) {
    if (r.resourceType === "Appointment" && allowedDates) {
      const day = r.start ? clinicToday(new Date(r.start)) : null;
      if (!allowedDates.includes(day)) {
        problems.push(`Appointment/${r.id} is dated ${day}, not ${allowedDates.join("/")}`);
      }
    }
    if (r.resourceType === "Patient" && r.id !== patientId) {
      problems.push(`Patient/${r.id} reached but not the patient being removed`);
    }
  }
  return { found: deleteOrder([...found.values()]), problems, patient, consent };
}

/** One line per resource for a listing (same format as seed-demo-day --dry-run). */
export function line(r) {
  if (r.resourceType === "Patient") {
    const n = r.name?.[0];
    const name = n?.text || [...(n?.given ?? []), n?.family ?? ""].join(" ").trim();
    const mrn = r.identifier?.find((i) => i.system === MRN_SYSTEM)?.value ?? "no MRN";
    return `${`Patient/${r.id}`.padEnd(56)} ${name} (${mrn})`;
  }
  if (r.resourceType === "Consent" || r.resourceType === "AuditEvent") {
    const what =
      r.resourceType === "Consent"
        ? r.status
        : (r.subtype?.[0]?.code ?? r.type?.code ?? "") + (r.outcomeDesc ? ` ${r.outcomeDesc}` : "");
    return `${`${r.resourceType}/${r.id}`.padEnd(56)} ${r.recorded ?? r.dateTime ?? resourceDate(r) ?? "-"} ${what}`;
  }
  return describe(r);
}

/**
 * Deletes in the given order, then re-reads each with no-cache until it reads gone (a 204 on a
 * DELETE isn't proof, scar-tissue 2026-11-21). Prints every action.
 */
export async function deleteAll(order, log = console.log) {
  for (const r of order) {
    await fhir("DELETE", `${r.resourceType}/${r.id}`);
    log(`  deleted ${r.resourceType}/${r.id}`);
  }
  for (let attempt = 0; attempt < 5; attempt++) {
    const left = [];
    for (const r of order) {
      const { status } = await fhir("GET", `${r.resourceType}/${r.id}`, {
        allowStatus: [404, 410],
        headers: { "cache-control": "no-cache" },
      });
      if (status === 200) left.push(r);
    }
    if (!left.length) return;
    for (const r of left)
      await fhir("DELETE", `${r.resourceType}/${r.id}`, { allowStatus: [404, 410] });
    await new Promise((res) => setTimeout(res, 2000));
  }
  throw new Error("some resources still read back after 5 delete passes");
}
