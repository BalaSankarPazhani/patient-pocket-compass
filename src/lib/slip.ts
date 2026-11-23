/**
 * The prescription slip as the server endpoint returns it (spec 08 D): GET /api/slip/<encounterId>
 * builds it with the server's token from the same batch the browser used to send
 * (fhir-client.ts buildVisitRecordBatch, shaped by visit-record.ts toVisitRecord) and returns only
 * what the slip, checkout and the counter show. Pure functions, tested beside this file.
 */
import type { FhirPatient } from "./patient";
import { toVisitRecord, type VisitRecord } from "./visit-record";

type AnyResource = { resourceType?: string; [key: string]: unknown };

/** What the front desk sees for any finished visit but the patient's latest (spec 08 D2). */
export const OLDER_SLIP_MESSAGE =
  "Older prescriptions are available from the doctor — book an appointment.";
export const UNFINISHED_SLIP_MESSAGE = "The doctor hasn't finished this visit yet.";

export const ENCOUNTER_ID = /^[A-Za-z0-9\-.]{1,64}$/;

/**
 * Each entry's resources of a batch-response, in request order. Throws when an entry failed
 * (the slip is all or nothing).
 */
export function batchResults(response: unknown): AnyResource[][] {
  const bundle = response as {
    resourceType?: string;
    entry?: {
      resource?: { entry?: { resource?: AnyResource }[] };
      response?: { status?: string };
    }[];
  } | null;
  if (bundle?.resourceType !== "Bundle") throw new Error("The FHIR server sent no Bundle.");
  return (bundle.entry ?? []).map((e, i) => {
    const status = Number.parseInt(e.response?.status ?? "200", 10);
    if (status >= 400) throw new Error(`Batch entry ${i + 1} failed (HTTP ${status}).`);
    return (e.resource?.entry ?? []).flatMap((x) => (x.resource ? [x.resource] : []));
  });
}

/** The patient as the slip shows them: name, age, sex and mobile. */
function slipPatient(patient: FhirPatient | null): FhirPatient | null {
  if (!patient) return null;
  return {
    resourceType: "Patient",
    ...(patient.id ? { id: patient.id } : {}),
    ...(patient.name ? { name: patient.name } : {}),
    ...(patient.gender ? { gender: patient.gender } : {}),
    ...(patient.birthDate ? { birthDate: patient.birthDate } : {}),
    ...(patient._birthDate ? { _birthDate: patient._birthDate } : {}),
    ...(patient.telecom ? { telecom: patient.telecom.filter((t) => t.system === "phone") } : {}),
  };
}

/**
 * The visit record cut to what the slip, the checkout summary and the counter show: the note's
 * plan only (never the complaint or findings), no Appointment (the token is kept), the Patient
 * and Encounter reduced to the slip's fields.
 */
export function toSlipRecord(record: VisitRecord): VisitRecord {
  const { encounter } = record;
  return {
    encounter: {
      resourceType: "Encounter",
      id: encounter.id,
      status: encounter.status,
      ...(encounter.period ? { period: encounter.period } : {}),
      ...(encounter.subject ? { subject: encounter.subject } : {}),
    },
    patient: slipPatient(record.patient),
    appointment: null,
    token: record.token,
    noteText: null,
    note: record.note
      ? { complaint: "", findings: "", plan: record.note.plan, stillActive: [] }
      : null,
    diagnoses: record.diagnoses,
    investigations: record.investigations,
    medicines: record.medicines,
    vitals: record.vitals,
    followUp: record.followUp,
  };
}

/** The slip from the batch response; null when the Encounter isn't there. */
export function slipFromBatch(response: unknown): VisitRecord | null {
  return toVisitRecord(batchResults(response));
}

/** "Patient/p1" → "p1"; null for anything else. */
export function patientIdOf(record: VisitRecord): string | null {
  const ref = record.encounter.subject?.reference ?? "";
  const m = /^Patient\/([A-Za-z0-9\-.]{1,64})$/.exec(ref);
  return m ? m[1]! : null;
}

/**
 * The newest finished Encounter of a patient, as one small search: the front desk may open the
 * slip of that visit only, whatever its date.
 */
export function latestFinishedSearch(patientId: string, elements = "id"): string {
  const params = new URLSearchParams({
    patient: patientId,
    status: "finished",
    _sort: "-date",
    _count: "1",
    _elements: elements,
  });
  return `Encounter?${params.toString()}`;
}

/** The fields the front desk's "Print latest prescription" needs from latestFinishedSearch. */
export const LATEST_PRESCRIPTION_ELEMENTS = "id,appointment,period";

export interface LatestPrescription {
  encounterId: string;
  /** When the visit finished (or started), for the button's label. */
  date: string | null;
}

/**
 * The visit behind the front desk's "Print latest prescription" (spec 10b): the patient's newest
 * finished Encounter — the only one /api/slip opens for the desk — if it is one of the clinic's
 * own. A Phoenix visit always comes from an Appointment; visits recorded elsewhere (Synthea
 * history) have none and no prescription here, so they show no button.
 */
export function latestPrescription(resources: AnyResource[]): LatestPrescription | null {
  const found = resources.find((r) => r.resourceType === "Encounter");
  const id = found?.["id"];
  const appointments = found?.["appointment"] as unknown[] | undefined;
  if (typeof id !== "string" || !appointments?.length) return null;
  const period = found?.["period"] as { start?: string; end?: string } | undefined;
  return { encounterId: id, date: period?.end ?? period?.start ?? null };
}

/** The id of the first Encounter in a search Bundle, or null. */
export function firstEncounterId(bundle: unknown): string | null {
  const entries = (bundle as { entry?: { resource?: AnyResource }[] } | null)?.entry ?? [];
  const found = entries.find((e) => e.resource?.resourceType === "Encounter")?.resource;
  return typeof found?.["id"] === "string" ? found["id"] : null;
}
