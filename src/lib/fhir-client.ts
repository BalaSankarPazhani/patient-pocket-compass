import { ABHA_SYSTEM } from "./abha";
import { otherHolder } from "./abha-unique";
import type { FhirObservation } from "./clinical";
import {
  MRN_SYSTEM,
  isSubsetted,
  patientSearchTerm,
  patientVersionId,
  type FhirPatient,
} from "./patient";
import {
  appointmentPatientRef,
  followUpEncounterId,
  isFollowUp,
  refId,
  type FhirAppointment,
  type FhirEncounter,
  type Reference,
} from "./visits";
import type { VisitRecord } from "./visit-record";
import type { ConsentChoice, DetailChange } from "./consent";
import type { SharedResponse, SharingStatus } from "./consent-server";
import type { NetworkProfile } from "./network";

/** Browser-side calls to the backend FHIR proxy. */
const PROXY = "/api/fhir";

/**
 * Where an <img> loads a stored image from: "Binary/<id>" → "/api/fhir/Binary/<id>" (the proxy
 * serves its raw bytes, spec 07 F3). Null for anything that isn't a plain Binary reference.
 */
export function binaryImageUrl(reference: string | null | undefined): string | null {
  const m = /^Binary\/([A-Za-z0-9\-.]{1,64})$/.exec(reference ?? "");
  return m ? `${PROXY}/Binary/${m[1]}` : null;
}
const PAGE_SIZE = 50;

export class FhirRequestError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "FhirRequestError";
  }
}

interface OperationOutcome {
  resourceType: "OperationOutcome";
  issue?: { severity?: string; diagnostics?: string; details?: { text?: string } }[];
}

/**
 * A server message as the clinic may see it (spec 09c F): no HAPI codes, no record references
 * ("Patient/123", with any _history) and no ids (UUIDs, which can include internal partition ids).
 */
export function clinicMessage(text: string): string {
  return text
    .replace(/\bHAPI-\d+:\s*/g, "")
    .replace(/\b[A-Z][A-Za-z]+\/[A-Za-z0-9\-.]{1,64}(\/_history\/[A-Za-z0-9\-.]+)?/g, "the record")
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(-\d+)?/gi, "…")
    .replace(/\s+/g, " ")
    .trim();
}

function outcomeMessage(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const outcome = body as Partial<OperationOutcome>;
  if (outcome.resourceType !== "OperationOutcome") return null;
  const messages = (outcome.issue ?? [])
    .map((i) => i.diagnostics || i.details?.text)
    .filter((m): m is string => Boolean(m))
    .map(clinicMessage);
  return messages.length ? messages.join(" ") : null;
}

function statusMessage(status: number): string {
  if (status === 401) return "Your session has ended. Sign in again.";
  if (status === 403) return "Your role can't do this.";
  if (status === 503) return "Sign-in is not configured on this server — ask the administrator.";
  if (status === 404) return "The FHIR server couldn't find that resource.";
  if (status === 400 || status === 422) return "The FHIR server rejected the request.";
  if (status === 409 || status === 412)
    return "The patient was changed by someone else. Reload and try again.";
  if (status >= 500) return "The FHIR server had a problem handling the request.";
  return `The request failed (HTTP ${status}).`;
}

/** The session ended (expired or signed out elsewhere): back to the login page, then here. */
function signInAgain(): void {
  if (typeof window === "undefined") return;
  const here = `${window.location.pathname}${window.location.search}`;
  window.location.assign(`/login?next=${encodeURIComponent(here)}`);
}

async function fhirFetch<T>(url: string, init: RequestInit = {}, allowEmpty = false): Promise<T> {
  return (await fhirRequest<T>(url, init, allowEmpty)).body;
}

/** fhirFetch plus the HTTP status (e.g. 201 created vs 200 matched on a conditional create). */
async function fhirRequest<T>(
  url: string,
  init: RequestInit = {},
  allowEmpty = false,
): Promise<{ body: T; status: number }> {
  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      headers: { Accept: "application/fhir+json", ...(init.headers ?? {}) },
    });
  } catch {
    throw new FhirRequestError(
      0,
      "Couldn't reach the server. Check your connection and try again.",
    );
  }

  const text = await response.text();
  let body: unknown = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
  }

  if (response.status === 401) signInAgain();
  if (!response.ok) {
    const detail = outcomeMessage(body);
    const base = statusMessage(response.status);
    throw new FhirRequestError(
      response.status,
      detail && detail !== base ? `${base} ${detail}` : base,
    );
  }
  if (body === null) {
    if (allowEmpty && !text) return { body: null as T, status: response.status };
    throw new FhirRequestError(
      response.status,
      "The FHIR server sent a response that isn't valid JSON.",
    );
  }
  return { body: body as T, status: response.status };
}

interface Bundle {
  resourceType: "Bundle";
  type?: string;
  total?: number;
  link?: { relation?: string; url?: string }[];
  entry?: {
    resource?: { resourceType?: string };
    search?: { mode?: string };
    response?: { status?: string };
  }[];
}

export interface PatientPage {
  patients: FhirPatient[];
  nextUrl: string | null;
  total: number | null;
}

/** Fields the patient list shows. id and meta always come back. Never save these results. */
/** The register's mobile column needs `telecom` (spec 12 A6). */
const LIST_ELEMENTS = "name,gender,birthDate,photo,identifier,telecom";

/** Swasthya Clinic's Organization, by its Phoenix identifier (seed-clinic.mjs). */
export const CLINIC_ORGANIZATION_IDENTIFIER =
  "https://phoenix-clinic.lovable.app/id|swasthya-clinic";

/**
 * The register: Swasthya's own patients only (spec 10 C3), by the clinic Organization's
 * identifier (a chained search, so the list needn't wait for the clinic's records to load:
 * measured the same time as `organization=Organization/<id>`). Patients of other facilities in
 * the network never appear here.
 */
function registerParams(): URLSearchParams {
  return new URLSearchParams({ "organization.identifier": CLINIC_ORGANIZATION_IDENTIFIER });
}

/**
 * The patient list search (by name, MRN or mobile, spec 09c E, 10 C3), in a fixed order. HAPI
 * pages this search by `_offset`, running it again for every page, so without `_sort` pages
 * overlap and patients go missing (spec 09c D: 473 rows, 395 unique). Measured on the tenant:
 * `given,_id` pages cleanly; any sort with both `family` and `given` silently returns 44 of 473;
 * `family,_id` puts everyone without a family name last, in id order. The end of a mobile
 * number can't be searched on the server (see searchPatients).
 */
export function buildPatientSearchUrl(name: string): string {
  const params = registerParams();
  params.set("_count", String(PAGE_SIZE));
  params.set("_sort", "given,_id");
  // HAPI leaves Bundle.total out of a first page unless asked (measured: ~same time with it);
  // the subtitle, "50 of 474" and the end of paging need it.
  params.set("_total", "accurate");
  params.set("_elements", LIST_ELEMENTS);
  const term = patientSearchTerm(name);
  if (term?.by === "name") params.set("name", term.value);
  if (term?.by === "mrn") params.set("identifier", `${MRN_SYSTEM}|${term.value}`);
  if (term?.by === "mobile") params.set("phone", term.value);
  return `${PROXY}/Patient?${params.toString()}`;
}

/**
 * Every register patient's contact numbers, ids only otherwise: the one way to find "the last 4
 * digits" (HAPI matches a phone token only exactly; `_filter`, `:contains` on tokens and full
 * text search are off on this server). Measured: 462 patients, ~22 kB gzipped, ~0.4 s.
 */
export function buildRegisterPhonesUrl(): string {
  const params = registerParams();
  params.set("_elements", "telecom");
  params.set("_count", "1000"); // HAPI's largest page
  params.set("_sort", "_id");
  return `${PROXY}/Patient?${params.toString()}`;
}

/** The register's rows for these ids (a mobile-end search's matches), in the list's order. */
export function buildRegisterRowsUrl(ids: string[]): string {
  const params = registerParams();
  params.set("_id", ids.join(","));
  params.set("_count", String(ids.length));
  params.set("_sort", "given,_id");
  params.set("_total", "accurate");
  params.set("_elements", LIST_ELEMENTS);
  return `${PROXY}/Patient?${params.toString()}`;
}

/** The most rows a mobile-end search shows: more matches means "type more digits". */
export const MOBILE_END_MAX = PAGE_SIZE;

/** Ids of patients whose mobile ends with these digits. */
export function mobileEndMatches(
  patients: { id?: string; telecom?: { system?: string; use?: string; value?: string }[] }[],
  digits: string,
): string[] {
  return patients.flatMap((p) =>
    p.id &&
    (p.telecom ?? []).some(
      (t) => t.system === "phone" && (t.value ?? "").replace(/\D/g, "").endsWith(digits),
    )
      ? [p.id]
      : [],
  );
}

/** HAPI reuses a search's results for this long, so a list fetched right after a save may lag. */
const SEARCH_CACHE_MS = 60_000;
let patientSavedAt = Number.NEGATIVE_INFINITY;

/** A patient was created or changed here: the next first pages skip HAPI's search cache. */
export function notePatientSaved(now: number = Date.now()): void {
  patientSavedAt = now;
}

/**
 * One page of the patient list; `name` uses FHIR's partial (starts-with) name matching. Later
 * pages follow the server's `next` link as is. Only a first page within a minute of a save asks
 * HAPI not to answer from its search cache.
 */
export async function searchPatients(opts: {
  name: string;
  pageUrl?: string | undefined;
  now?: number;
}): Promise<PatientPage> {
  const term = opts.pageUrl ? null : patientSearchTerm(opts.name);
  if (term?.by === "mobile-end") return searchByMobileEnd(term.value);
  const url = opts.pageUrl ?? buildPatientSearchUrl(opts.name);
  const fresh = !opts.pageUrl && (opts.now ?? Date.now()) - patientSavedAt < SEARCH_CACHE_MS;
  const bundle = await fhirFetch<Bundle>(
    url,
    fresh ? { headers: { "Cache-Control": "no-cache" } } : {},
  );
  if (bundle.resourceType !== "Bundle") {
    throw new FhirRequestError(200, "The FHIR server returned an unexpected response.");
  }
  const patients = (bundle.entry ?? [])
    .map((e) => e.resource)
    .filter((r): r is FhirPatient => r?.resourceType === "Patient");
  const next = bundle.link?.find((l) => l.relation === "next")?.url ?? null;
  return {
    patients,
    nextUrl: next && next.startsWith(PROXY) ? next : null,
    total: typeof bundle.total === "number" ? bundle.total : null,
  };
}

/**
 * "The last 4+ digits" (spec 10 C3): the register's numbers, matched here, then the matching rows
 * — two requests, one page, no "Load more".
 */
async function searchByMobileEnd(digits: string): Promise<PatientPage> {
  const { resources } = await searchAll<FhirPatient>(buildRegisterPhonesUrl());
  const ids = mobileEndMatches(resources, digits).slice(0, MOBILE_END_MAX);
  if (ids.length === 0) return { patients: [], nextUrl: null, total: 0 };
  const bundle = await fhirFetch<Bundle>(buildRegisterRowsUrl(ids));
  const patients = (bundle.entry ?? [])
    .map((e) => e.resource)
    .filter((r): r is FhirPatient => r?.resourceType === "Patient");
  return { patients, nextUrl: null, total: patients.length };
}

// ---------------------------------------------------------------------------------------------
// Duplicate check while registering (spec 05 A)

/** Fields a possible-match row shows. Results are SUBSETTED and never saved. */
const MATCH_ELEMENTS = "name,gender,birthDate,photo,telecom";
const MATCH_PAGE_SIZE = 20;

/**
 * One duplicate-check search: `given` (HAPI matches the start of a given name, case-insensitive),
 * `phone` (+91… exactly) or `email` (exactly; Phoenix stores emails lower-cased).
 */
export function buildPatientMatchUrl(by: "given" | "phone" | "email", value: string): string {
  const params = new URLSearchParams({
    [by]: value,
    _count: String(MATCH_PAGE_SIZE),
    _elements: MATCH_ELEMENTS,
  });
  return `${PROXY}/Patient?${params.toString()}`;
}

/**
 * Who already holds a demo ABHA (spec 12 0.3): one search on the ABHA identifier, any of the
 * given forms (an address and its number name the same person). Name and MRN only.
 */
export function buildAbhaHolderUrl(abhas: string[]): string {
  const params = new URLSearchParams({
    identifier: abhas.map((a) => `${ABHA_SYSTEM}|${a}`).join(","),
    _elements: "name,identifier",
    _count: "5",
  });
  return `${PROXY}/Patient?${params.toString()}`;
}

/** Another patient holding this ABHA, or null (one request). */
export async function findAbhaHolder(
  abha: string,
  selfId: string | null,
): Promise<(FhirPatient & { id: string }) | null> {
  const bundle = await fhirFetch<Bundle>(buildAbhaHolderUrl([abha]));
  const holders = (bundle.entry ?? [])
    .map((e) => e.resource as FhirPatient | undefined)
    .filter((r): r is FhirPatient => r?.resourceType === "Patient");
  return otherHolder(holders, selfId);
}

/**
 * The newest Encounters of a few patients, for each one's "last visit" date: 50 for the possible
 * matches; the register asks for a page's worth (spec 12 A6), so one patient with many visits
 * can't crowd the others out.
 */
export function buildLastVisitsUrl(patientIds: string[], count = 50): string {
  const params = new URLSearchParams({
    patient: patientIds.join(","),
    _sort: "-date",
    _count: String(count),
    _elements: "subject,period",
  });
  return `${PROXY}/Encounter?${params.toString()}`;
}

const writeHeaders = {
  "Content-Type": "application/fhir+json",
  Prefer: "return=representation",
};

export async function createPatient(resource: FhirPatient): Promise<FhirPatient | null> {
  const { id: _ignored, ...body } = resource;
  const saved = await fhirFetch<FhirPatient | null>(
    `${PROXY}/Patient`,
    { method: "POST", headers: writeHeaders, body: JSON.stringify(body) },
    true,
  );
  notePatientSaved();
  return saved;
}

/**
 * Saves a patient through a transaction (with their new photo's Binary, spec 07 E) and returns
 * the saved Patient from the response.
 */
export async function savePatientTransaction(bundle: {
  resourceType: "Bundle";
}): Promise<FhirPatient | null> {
  const response = await postTransaction(bundle);
  notePatientSaved();
  return (
    (response.entry ?? [])
      .map((e) => e.resource)
      .find((r): r is FhirPatient => r?.resourceType === "Patient") ?? null
  );
}

/**
 * True when a save failed because the server holds a newer version than the one edited.
 * HAPI answers a stale If-Match with 409 Conflict; the FHIR spec suggests 412.
 */
export function isVersionConflict(error: unknown): boolean {
  return error instanceof FhirRequestError && (error.status === 409 || error.status === 412);
}

/**
 * Saves a patient. `edited` is the server copy the form started from: its meta.versionId is
 * sent as If-Match so the server refuses the save if someone changed the patient meanwhile.
 * Refuses to save from a subsetted copy (e.g. a list result), which would erase fields.
 */
export async function updatePatient(
  id: string,
  resource: FhirPatient,
  edited: FhirPatient,
): Promise<FhirPatient | null> {
  if (isSubsetted(edited) || isSubsetted(resource)) {
    throw new Error("Refusing to save a partial (SUBSETTED) patient; load the full patient first.");
  }
  const headers: Record<string, string> = { ...writeHeaders };
  const versionId = patientVersionId(edited);
  if (versionId) headers["If-Match"] = `W/"${versionId}"`;
  const saved = await fhirFetch<FhirPatient | null>(
    `${PROXY}/Patient/${encodeURIComponent(id)}`,
    { method: "PUT", headers, body: JSON.stringify({ ...resource, id }) },
    true,
  );
  notePatientSaved();
  return saved;
}

export function getPatient(id: string): Promise<FhirPatient> {
  return fhirFetch<FhirPatient>(`${PROXY}/Patient/${encodeURIComponent(id)}`, {
    headers: { "Cache-Control": "no-cache" },
  });
}

const MAX_PAGES = 25;
const BULK_PAGE_SIZE = 200;

export interface FhirSearchResult<T> {
  resources: T[];
  /** True when more results exist than were fetched (page limit reached). */
  truncated: boolean;
}

/** Runs a search and follows "next" paging links so every matching resource is returned. */
export async function searchAll<T extends { resourceType?: string }>(
  url: string,
): Promise<FhirSearchResult<T>> {
  const resources: T[] = [];
  let next: string | null = url;
  let pages = 0;
  while (next && pages < MAX_PAGES) {
    const bundle: Bundle = await fhirFetch<Bundle>(next, {
      headers: { "Cache-Control": "no-cache" },
    });
    if (bundle.resourceType !== "Bundle") {
      throw new FhirRequestError(200, "The FHIR server returned an unexpected response.");
    }
    for (const e of bundle.entry ?? []) if (e.resource) resources.push(e.resource as T);
    const link = bundle.link?.find((l) => l.relation === "next")?.url ?? null;
    next = link && link.startsWith(PROXY) ? link : null;
    pages += 1;
  }
  return { resources, truncated: Boolean(next) };
}

/**
 * The patient's latest vital sign with this LOINC code (e.g. height, to prefill the form). The
 * category lets the front desk's proxy policy allow it (spec 08 B2).
 */
export function buildLatestObservationUrl(patientId: string, code: string): string {
  return `${PROXY}/Observation?subject=Patient/${encodeURIComponent(patientId)}&category=vital-signs&code=${code}&_sort=-date&_count=1`;
}

/** Every vital sign with these codes; `category=vital-signs` as for the latest one above. */
export function buildVitalsUrl(patientId: string, codes: string[]): string {
  return `${PROXY}/Observation?subject=Patient/${encodeURIComponent(patientId)}&category=vital-signs&code=${codes.join(",")}&_count=${BULK_PAGE_SIZE}`;
}

interface ClinicalSearchOptions {
  /** Every record, not only active ones (the "Show history" view). */
  includeHistory?: boolean;
}

/** Active conditions only, unless history is requested. */
export function buildConditionsUrl(patientId: string, opts: ClinicalSearchOptions = {}): string {
  const status = opts.includeHistory ? "" : "&clinical-status=active";
  return `${PROXY}/Condition?patient=${encodeURIComponent(patientId)}${status}&_count=${BULK_PAGE_SIZE}`;
}

/**
 * Active medication requests only, unless history is requested. Includes referenced
 * Medication resources so their names can be shown.
 */
export function buildMedicationsUrl(patientId: string, opts: ClinicalSearchOptions = {}): string {
  const status = opts.includeHistory ? "" : "&status=active";
  return `${PROXY}/MedicationRequest?patient=${encodeURIComponent(patientId)}${status}&_include=MedicationRequest:medication&_count=${BULK_PAGE_SIZE}`;
}

/** The patient's lab results, newest first: one page of 100 (spec 04 C). */
export function buildLabsUrl(patientId: string): string {
  return `${PROXY}/Observation?patient=${encodeURIComponent(patientId)}&category=laboratory&_sort=-date&_count=100`;
}

/** Active allergies and intolerances. */
export function buildAllergiesUrl(patientId: string): string {
  return `${PROXY}/AllergyIntolerance?patient=${encodeURIComponent(patientId)}&clinical-status=active`;
}

/** The patient's five most recent Encounters, at any facility. */
export function buildRecentEncountersUrl(patientId: string): string {
  return `${PROXY}/Encounter?patient=${encodeURIComponent(patientId)}&_sort=-date&_count=5`;
}

/** LOINC 72166-2, tobacco smoking status. */
export const SMOKING_STATUS_LOINC = "72166-2";

/** The latest tobacco smoking status Observation. */
export function buildSmokingStatusUrl(patientId: string): string {
  return `${PROXY}/Observation?patient=${encodeURIComponent(patientId)}&code=${SMOKING_STATUS_LOINC}&_sort=-date&_count=1`;
}

/**
 * The patient's newest finished Encounter, with what "Print latest prescription" needs: the same
 * search /api/slip uses to decide which slip the front desk may open (latestFinishedSearch in
 * slip.ts; a test keeps the two equal).
 */
export function buildLatestPrescriptionUrl(patientId: string): string {
  const params = new URLSearchParams({
    patient: patientId,
    status: "finished",
    _sort: "-date",
    _count: "1",
    _elements: "id,appointment,period",
  });
  return `${PROXY}/Encounter?${params.toString()}`;
}

/** LOINC 34108-1, Outpatient Note: the type of the note saved when a visit is finished. */
export const OUTPATIENT_NOTE_LOINC = "34108-1";

/** The outpatient note(s) written on one Encounter. */
export function buildVisitNoteUrl(encounterId: string): string {
  return `${PROXY}/DocumentReference?encounter=${encodeURIComponent(encounterId)}&type=${OUTPATIENT_NOTE_LOINC}`;
}

// ---------------------------------------------------------------------------------------------
// Visits: Appointment + Encounter (Stage 2)

/** Patient fields the queue and appointments rows show; Appointments and Encounters stay whole. */
const DAY_PATIENT_ELEMENTS = "Patient.name,Patient.gender,Patient.birthDate,Patient.photo";
/**
 * Room for a busy day in ONE page. HAPI counts `_include`/`_revinclude` results against `_count`
 * and drops what doesn't fit, with no `next` link (measured 23 Nov). A visit brings up to ~12
 * entries (Appointment, Patient, Encounter, 8 vital signs, a follow-up), so 1000 holds ~80 visits;
 * a page that comes back full is completed by getDayVisits with plain searches.
 */
export const DAY_PAGE_SIZE = 1000;

/**
 * One request for a clinic day: its Appointments, their Patients (subsetted), the Encounters
 * that point at them and (`:iterate`) the Observations recorded on those Encounters — the vitals
 * the queue shows — and the follow-up Appointments the doctor requested on them (checkout).
 * `start`/`end` are the day's bounds as instants.
 */
export function buildDayVisitsUrl(start: string, end: string): string {
  const params = new URLSearchParams();
  params.append("date", `ge${start}`);
  params.append("date", `lt${end}`);
  params.append("_include", "Appointment:patient");
  params.append("_revinclude", "Encounter:appointment");
  params.append("_revinclude:iterate", "Observation:encounter");
  params.append("_revinclude:iterate", "Appointment:supporting-info");
  params.append("_elements", DAY_PATIENT_ELEMENTS);
  params.append("_count", String(DAY_PAGE_SIZE));
  return `${PROXY}/Appointment?${params.toString()}`;
}

export interface DayVisitsResult {
  appointments: FhirAppointment[];
  encounters: FhirEncounter[];
  patients: FhirPatient[];
  /** Observations (vitals) recorded on the day's Encounters. */
  observations: FhirObservation[];
  /** Follow-ups requested on the day's Encounters, found by the include (not on this day). */
  followUps: FhirAppointment[];
  /** True when the day has more appointments than one page holds. */
  truncated: boolean;
}

export async function getDayVisits(start: string, end: string): Promise<DayVisitsResult> {
  const bundle = await fhirFetch<Bundle>(buildDayVisitsUrl(start, end), {
    headers: { "Cache-Control": "no-cache" },
  });
  if (bundle.resourceType !== "Bundle") {
    throw new FhirRequestError(200, "The FHIR server returned an unexpected response.");
  }
  const result: DayVisitsResult = {
    appointments: [],
    encounters: [],
    patients: [],
    observations: [],
    followUps: [],
    truncated: Boolean(bundle.link?.some((l) => l.relation === "next")),
  };
  for (const e of bundle.entry ?? []) {
    const r = e.resource;
    if (r?.resourceType === "Appointment") {
      const appointment = r as FhirAppointment;
      // Included (not matched by date): a follow-up requested today, proposed or booked later.
      if (e.search?.mode === "include" && isFollowUp(appointment)) {
        result.followUps.push(appointment);
      } else result.appointments.push(appointment);
    } else if (r?.resourceType === "Encounter") result.encounters.push(r as FhirEncounter);
    else if (r?.resourceType === "Patient") result.patients.push(r as FhirPatient);
    else if (r?.resourceType === "Observation") result.observations.push(r as FhirObservation);
  }
  const gaps = dayIncludeGaps(result, bundle.entry?.length ?? 0);
  if (gaps.full) await refetchDayIncludes(result);
  else if (gaps.patientIds.length) result.patients.push(...(await getDayPatients(gaps.patientIds)));
  return result;
}

export interface DayIncludeGaps {
  /** Patients the day's Appointments point at that the bundle left out. */
  patientIds: string[];
  /**
   * The page came back full, or an included Observation or follow-up points at an Encounter
   * that isn't there: HAPI may have dropped any of the includes, so fetch them all again.
   */
  full: boolean;
}

/** What HAPI may have left out of a day bundle (see DAY_PAGE_SIZE). Pure. */
export function dayIncludeGaps(day: DayVisitsResult, entryCount: number): DayIncludeGaps {
  const encounterIds = new Set(day.encounters.map((e) => e.id));
  const encounterMissing = [
    ...day.observations.map((o) => refId(o["encounter"] as Reference | undefined, "Encounter")),
    ...day.followUps.map(followUpEncounterId),
  ].some((id) => id !== null && !encounterIds.has(id));
  return {
    patientIds: missingPatientIds(day),
    full: entryCount >= DAY_PAGE_SIZE || encounterMissing,
  };
}

function missingPatientIds(day: DayVisitsResult): string[] {
  const have = new Set(day.patients.map((p) => p.id));
  const ids = day.appointments.flatMap((a) => {
    const id = refId(appointmentPatientRef(a), "Patient");
    return id && !have.has(id) ? [id] : [];
  });
  return [...new Set(ids)];
}

/** At most this many ids in one `_id=` / reference search, to keep URLs short. */
const IDS_PER_SEARCH = 100;

function chunks<T>(items: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += IDS_PER_SEARCH) {
    out.push(items.slice(i, i + IDS_PER_SEARCH));
  }
  return out;
}

/** Every resource of the searches, one per chunk of `values`, run in parallel. */
async function searchByChunks<T extends { resourceType?: string }>(
  values: string[],
  url: (chunk: string[]) => string,
): Promise<T[]> {
  if (!values.length) return [];
  const pages = await Promise.all(chunks(values).map((c) => searchAll<T>(url(c))));
  return pages.flatMap((p) => p.resources);
}

const DAY_PATIENT_FIELDS = DAY_PATIENT_ELEMENTS.replace(/Patient\./g, "");

function getDayPatients(ids: string[]): Promise<FhirPatient[]> {
  return searchByChunks<FhirPatient>(ids, (c) => buildPatientsByIdUrl(c, DAY_PATIENT_FIELDS));
}

/** The day's Encounters, by the Appointments they point at (no includes, so nothing dropped). */
export function buildDayEncountersUrl(appointmentIds: string[]): string {
  const params = new URLSearchParams();
  params.append("appointment", appointmentIds.join(","));
  params.append("_sort", "_id");
  params.append("_count", String(DAY_PAGE_SIZE));
  return `${PROXY}/Encounter?${params.toString()}`;
}

/** The vital signs recorded on these Encounters. */
export function buildDayVitalsUrl(encounterIds: string[]): string {
  const params = new URLSearchParams();
  params.append("encounter", encounterIds.join(","));
  params.append("category", "vital-signs");
  params.append("_sort", "_id");
  params.append("_count", String(DAY_PAGE_SIZE));
  return `${PROXY}/Observation?${params.toString()}`;
}

/** The follow-ups requested on these Encounters. */
export function buildDayFollowUpsUrl(encounterIds: string[]): string {
  const params = new URLSearchParams();
  params.append("supporting-info", encounterIds.map((id) => `Encounter/${id}`).join(","));
  params.append("_sort", "_id");
  params.append("_count", String(DAY_PAGE_SIZE));
  return `${PROXY}/Appointment?${params.toString()}`;
}

/**
 * Replaces a day's includes with plain searches when the one-request bundle may have lost some:
 * Encounters by appointment and missing Patients by id in parallel, then the vitals and
 * follow-ups of those Encounters in parallel. Two extra round trips, only on a full page.
 */
async function refetchDayIncludes(day: DayVisitsResult): Promise<void> {
  const appointmentIds = day.appointments.flatMap((a) => (a.id ? [a.id] : []));
  const [encounters, patients] = await Promise.all([
    searchByChunks<FhirEncounter>(appointmentIds, buildDayEncountersUrl),
    getDayPatients(missingPatientIds(day)),
  ]);
  const encounterIds = encounters.flatMap((e) => (e.id ? [e.id] : []));
  const [observations, followUps] = await Promise.all([
    searchByChunks<FhirObservation>(encounterIds, buildDayVitalsUrl),
    searchByChunks<FhirAppointment>(encounterIds, buildDayFollowUpsUrl),
  ]);
  const matched = new Set(appointmentIds);
  day.encounters = encounters.filter((e) => e.resourceType === "Encounter");
  day.patients.push(...patients.filter((p) => p.resourceType === "Patient"));
  day.observations = observations.filter((o) => o.resourceType === "Observation");
  day.followUps = followUps.filter(
    (a) => a.resourceType === "Appointment" && isFollowUp(a) && !(a.id && matched.has(a.id)),
  );
}

/**
 * The clinic's own resources in one request: the PractitionerRoles found by identifier (Dr. Anu's
 * and the front desk's) with their Practitioners, Location and Organization included.
 */
export function buildClinicUrl(identifierSystem: string, roleIdentifiers: string[]): string {
  const params = new URLSearchParams();
  params.append("identifier", roleIdentifiers.map((id) => `${identifierSystem}|${id}`).join(","));
  params.append("_include", "PractitionerRole:practitioner");
  params.append("_include", "PractitionerRole:location");
  params.append("_include", "PractitionerRole:organization");
  return `${PROXY}/PractitionerRole?${params.toString()}`;
}

export async function searchBundleResources(url: string): Promise<{ resourceType?: string }[]> {
  const bundle = await fhirFetch<Bundle>(url, { headers: { "Cache-Control": "no-cache" } });
  if (bundle.resourceType !== "Bundle") {
    throw new FhirRequestError(200, "The FHIR server returned an unexpected response.");
  }
  return (bundle.entry ?? []).flatMap((e) => (e.resource ? [e.resource] : []));
}

type VersionedResource = { resourceType: string; id?: string; meta?: { versionId?: string } };

/**
 * Creates a resource. With `ifNoneExist` (a search), an existing match is returned instead and
 * `created` is false.
 */
export async function createResource<T extends VersionedResource>(
  resource: T,
  ifNoneExist?: string,
): Promise<{ resource: T; created: boolean }> {
  const { id: _ignored, meta: _meta, ...body } = resource;
  const headers: Record<string, string> = { ...writeHeaders };
  if (ifNoneExist) headers["If-None-Exist"] = ifNoneExist;
  const { body: saved, status } = await fhirRequest<T | null>(
    `${PROXY}/${resource.resourceType}`,
    { method: "POST", headers, body: JSON.stringify(body) },
    true,
  );
  if (!saved?.id) {
    throw new FhirRequestError(status, "The FHIR server didn't return the saved record.");
  }
  return { resource: saved, created: status === 201 };
}

/**
 * Saves a resource read from the server. Its meta.versionId is sent as If-Match, so the server
 * refuses (409/412, see isVersionConflict) if someone changed it meanwhile.
 */
export async function updateResource<T extends VersionedResource>(resource: T): Promise<T> {
  if (!resource.id) throw new Error("Can't update a record that has no id.");
  const headers: Record<string, string> = { ...writeHeaders };
  const versionId = resource.meta?.versionId;
  if (versionId) headers["If-Match"] = `W/"${versionId}"`;
  const saved = await fhirFetch<T | null>(
    `${PROXY}/${resource.resourceType}/${encodeURIComponent(resource.id)}`,
    { method: "PUT", headers, body: JSON.stringify(resource) },
    true,
  );
  if (!saved) throw new FhirRequestError(200, "The FHIR server didn't return the saved record.");
  return saved;
}

export interface TransactionResponse {
  resourceType: "Bundle";
  type?: string;
  entry?: {
    resource?: { resourceType?: string; id?: string };
    response?: { status?: string; location?: string };
  }[];
}

/**
 * Posts a FHIR transaction Bundle to the server base. The server applies every entry or none;
 * with return=representation each response entry carries the saved resource.
 */
export async function postTransaction(bundle: {
  resourceType: "Bundle";
}): Promise<TransactionResponse> {
  const response = await fhirFetch<TransactionResponse>(PROXY, {
    method: "POST",
    headers: writeHeaders,
    body: JSON.stringify(bundle),
  });
  if (response.resourceType !== "Bundle") {
    throw new FhirRequestError(200, "The FHIR server returned an unexpected response.");
  }
  return response;
}

// ---------------------------------------------------------------------------------------------
// Checkout, follow-ups, settings and the prescription slip (spec 05)

const CALL_PATIENT_ELEMENTS = `${DAY_PATIENT_ELEMENTS},Patient.identifier,Patient.telecom`;

/**
 * Follow-ups the doctor asked for and the desk hasn't booked yet, with their Patients: MRN and
 * mobile too, for the desk's call list. Only the Patients are subsetted; the Appointments come
 * whole, since booking or recording a call PUTs them back.
 *
 * HAPI counts included resources against `_count` and drops the ones that don't fit, with no
 * `next` link (measured 23 Nov: 58 follow-ups + 42 of 47 patients = 100). Hence a page with room
 * for both; patients still missing are fetched by id (buildPatientsByIdUrl).
 */
export function buildFollowUpsToBookUrl(): string {
  const params = new URLSearchParams();
  params.append("status", "proposed");
  params.append("appointment-type", "FOLLOWUP");
  params.append("_include", "Appointment:patient");
  params.append("_elements", CALL_PATIENT_ELEMENTS);
  params.append("_count", "500");
  return `${PROXY}/Appointment?${params.toString()}`;
}

/** Patients by id, for any an include left out; by default with the call list's fields. */
export function buildPatientsByIdUrl(
  ids: string[],
  elements = CALL_PATIENT_ELEMENTS.replace(/Patient\./g, ""),
): string {
  const params = new URLSearchParams();
  params.append("_id", ids.join(","));
  params.append("_elements", elements);
  params.append("_count", String(ids.length));
  return `${PROXY}/Patient?${params.toString()}`;
}

/** The day's balanced Invoices, amounts only ("Collected today"). */
export function buildInvoicesUrl(start: string, end: string): string {
  const params = new URLSearchParams();
  params.append("date", `ge${start}`);
  params.append("date", `lt${end}`);
  params.append("status", "balanced");
  params.append("_elements", "status,totalGross");
  params.append("_count", "200");
  return `${PROXY}/Invoice?${params.toString()}`;
}

export interface BatchRequestBundle {
  resourceType: "Bundle";
  type: "batch";
  entry: { request: { method: "GET"; url: string } }[];
}

/**
 * Everything about one finished visit in ONE request (a FHIR `batch` of searches): the Encounter
 * with its Patient and Appointment, the visit note, today's diagnoses and medicines, the vitals
 * taken at the desk, the follow-up requested on it and the investigations ordered. Used by
 * checkout and the Rx slip.
 */
export function buildVisitRecordBatch(encounterId: string): BatchRequestBundle {
  const id = encodeURIComponent(encounterId);
  const urls = [
    `Encounter?_id=${id}&_include=Encounter:patient&_include=Encounter:appointment`,
    `DocumentReference?encounter=${id}&type=${OUTPATIENT_NOTE_LOINC}`,
    `Condition?encounter=${id}`,
    `MedicationRequest?encounter=${id}`,
    `Observation?encounter=${id}&category=vital-signs`,
    `Appointment?supporting-info=Encounter/${id}`,
    `ServiceRequest?encounter=${id}`,
  ];
  return {
    resourceType: "Bundle",
    type: "batch",
    entry: urls.map((url) => ({ request: { method: "GET", url } })),
  };
}

/**
 * One finished visit as the slip shows it, from the server's slip endpoint (spec 08 D): the
 * browser never reads the visit's diagnoses or medicines through the proxy. Null when there's no
 * such visit; a refusal (e.g. the front desk opening an older slip) throws with its message.
 */
export async function getSlip(
  encounterId: string,
  opts: { print?: boolean } = {},
): Promise<VisitRecord | null> {
  let response: Response;
  try {
    const print = opts.print ? "?print=1" : "";
    response = await fetch(`/api/slip/${encodeURIComponent(encounterId)}${print}`, {
      headers: { accept: "application/json" },
    });
  } catch {
    throw new FhirRequestError(
      0,
      "Couldn't reach the server. Check your connection and try again.",
    );
  }
  if (response.status === 404) return null;
  if (response.status === 401) signInAgain();
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  if (!response.ok) {
    const error = (body as { error?: unknown } | null)?.error;
    throw new FhirRequestError(
      response.status,
      typeof error === "string" ? error : statusMessage(response.status),
    );
  }
  return body as VisitRecord;
}

/**
 * Signs a finished visit's prescription (spec 08 E): doctor only. Returns the verification code;
 * signing unchanged content again returns the same code.
 */
export async function signPrescription(
  encounterId: string,
): Promise<{ code: string; signedAt: string }> {
  let response: Response;
  try {
    response = await fetch(`/api/sign/${encodeURIComponent(encounterId)}`, {
      method: "POST",
      headers: { accept: "application/json" },
    });
  } catch {
    throw new FhirRequestError(
      0,
      "Couldn't reach the server. Check your connection and try again.",
    );
  }
  if (response.status === 401) signInAgain();
  const body = (await response.json().catch(() => null)) as {
    code?: string;
    signedAt?: string;
    error?: string;
  } | null;
  if (!response.ok || !body?.code) {
    throw new FhirRequestError(response.status, body?.error ?? statusMessage(response.status));
  }
  return { code: body.code, signedAt: body.signedAt ?? "" };
}

/**
 * Posts a FHIR batch to the server base and returns each entry's resources (each search's
 * matches and includes), in request order. A failed entry throws.
 */
export async function postBatch(
  bundle: BatchRequestBundle,
): Promise<{ resourceType?: string; [key: string]: unknown }[][]> {
  const response = await fhirFetch<Bundle>(PROXY, {
    method: "POST",
    headers: { "Content-Type": "application/fhir+json" },
    body: JSON.stringify(bundle),
  });
  if (response.resourceType !== "Bundle") {
    throw new FhirRequestError(200, "The FHIR server returned an unexpected response.");
  }
  return (response.entry ?? []).map((e) => {
    const status = Number.parseInt(e.response?.status ?? "200", 10);
    if (status >= 400) {
      throw new FhirRequestError(status, statusMessage(status));
    }
    const inner = e.resource as Bundle | undefined;
    return (inner?.entry ?? []).flatMap((x) =>
      x.resource ? [x.resource as { resourceType?: string; [key: string]: unknown }] : [],
    );
  });
}

// ---------------------------------------------------------------------------------------------
// The practice dashboard (spec 09 B): analytics read straight from the operational server

const PRACTICE_PAGE_SIZE = 1000; // HAPI's largest page

/**
 * A period's visits: the Encounters whose Appointment starts in [start, end). Anchored on the
 * Appointment's date through a chained search — never `Encounter?date`, which is period overlap
 * (an unfinished visit matches every later day) — and not `Appointment?…&_revinclude=Encounter`
 * either: when a search needs more than one page, HAPI sends the first page without its
 * revincluded resources, silently dropping up to a page of visits (measured, spec 09).
 */
export function buildPracticeVisitsUrl(start: string, end: string): string {
  const params = new URLSearchParams();
  params.append("appointment.date", `ge${start}`);
  params.append("appointment.date", `lt${end}`);
  params.append("_elements", "status,statusHistory,subject");
  params.append("_count", String(PRACTICE_PAGE_SIZE));
  return `${PROXY}/Encounter?${params.toString()}`;
}

/** Diagnoses recorded at visits in [start, end): the code and when, nothing else. */
export function buildPracticeDiagnosesUrl(start: string, end: string): string {
  const params = new URLSearchParams();
  params.append("category", "encounter-diagnosis");
  params.append("recorded-date", `ge${start}`);
  params.append("recorded-date", `lt${end}`);
  params.append("_elements", "code,recordedDate");
  params.append("_count", String(PRACTICE_PAGE_SIZE));
  return `${PROXY}/Condition?${params.toString()}`;
}

/**
 * Every follow-up the doctor asked for, with what became of it: the window, the status, the day
 * it was booked for and the patient (the participant's display is the name the overdue list
 * shows). Proposed follow-ups have no date, so this is not limited to a period.
 */
export function buildPracticeFollowUpsUrl(): string {
  const params = new URLSearchParams();
  params.append("appointment-type", "FOLLOWUP");
  params.append(
    "_elements",
    "status,start,requestedPeriod,reasonCode,participant,cancelationReason",
  );
  params.append("_count", String(PRACTICE_PAGE_SIZE));
  return `${PROXY}/Appointment?${params.toString()}`;
}

/** Patients with any Appointment before `before`: who counts as returning. Ids only. */
export function buildSeenBeforeUrl(before: string): string {
  const params = new URLSearchParams();
  params.append("_has:Appointment:patient:date", `lt${before}`);
  params.append("_elements", "id");
  params.append("_count", String(PRACTICE_PAGE_SIZE));
  return `${PROXY}/Patient?${params.toString()}`;
}

/**
 * Payments recorded in [start, end): balanced Invoices with their date, and the amount and
 * method only when the clinic records amounts (paid-flag mode asks for nothing about money).
 */
export function buildPracticeInvoicesUrl(start: string, end: string, amounts: boolean): string {
  const params = new URLSearchParams();
  params.append("date", `ge${start}`);
  params.append("date", `lt${end}`);
  params.append("status", "balanced");
  params.append("_elements", amounts ? "date,totalGross,note" : "date");
  params.append("_count", String(PRACTICE_PAGE_SIZE));
  return `${PROXY}/Invoice?${params.toString()}`;
}

/**
 * No-show rates for periods, as counts only: per period, the booked appointments whose day has
 * come (fulfilled, no-show or still at the clinic) and the no-shows. One batch, `_summary=count`.
 */
export function buildNoShowCountsBatch(
  periods: { start: string; end: string }[],
): BatchRequestBundle {
  const get = (extra: string, p: { start: string; end: string }) => {
    const params = new URLSearchParams();
    params.append("date", `ge${p.start}`);
    params.append("date", `lt${p.end}`);
    return {
      request: {
        method: "GET" as const,
        url: `Appointment?${params.toString()}&${extra}&_summary=count`,
      },
    };
  };
  return {
    resourceType: "Bundle",
    type: "batch",
    entry: periods.flatMap((p) => [
      get("appointment-type=ROUTINE,FOLLOWUP&status=fulfilled,noshow,arrived,checked-in", p),
      get("status=noshow", p),
    ]),
  };
}

/** Posts a batch of `_summary=count` searches; the totals in order. */
export async function postCountBatch(bundle: BatchRequestBundle): Promise<number[]> {
  const response = await fhirFetch<Bundle>(PROXY, {
    method: "POST",
    headers: { "Content-Type": "application/fhir+json" },
    body: JSON.stringify(bundle),
  });
  if (response.resourceType !== "Bundle") {
    throw new FhirRequestError(200, "The FHIR server returned an unexpected response.");
  }
  return (response.entry ?? []).map((e) => {
    const status = Number.parseInt(e.response?.status ?? "200", 10);
    if (status >= 400) throw new FhirRequestError(status, statusMessage(status));
    const total = (e.resource as Bundle | undefined)?.total;
    if (typeof total !== "number") {
      throw new FhirRequestError(200, "The FHIR server didn't send a count.");
    }
    return total;
  });
}

/**
 * Every page of a search, like searchAll, reporting the running count after each page (for
 * "Loading visits… 1,240" on long ranges).
 */
export async function searchPages<T extends { resourceType?: string }>(
  url: string,
  onPage?: (loaded: number) => void,
): Promise<FhirSearchResult<T>> {
  const resources: T[] = [];
  let next: string | null = url;
  let pages = 0;
  while (next && pages < MAX_PAGES) {
    const bundle: Bundle = await fhirFetch<Bundle>(next, {
      headers: { "Cache-Control": "no-cache" },
    });
    if (bundle.resourceType !== "Bundle") {
      throw new FhirRequestError(200, "The FHIR server returned an unexpected response.");
    }
    for (const e of bundle.entry ?? []) if (e.resource) resources.push(e.resource as T);
    const link = bundle.link?.find((l) => l.relation === "next")?.url ?? null;
    next = link && link.startsWith(PROXY) ? link : null;
    pages += 1;
    onPage?.(resources.length);
  }
  return { resources, truncated: Boolean(next) };
}

// ---------------------------------------------------------------------------------------------
// Records from other facilities (spec 10): the network and consent endpoints, not FHIR.

/** One JSON call to a Phoenix endpoint; errors as FhirRequestError with the server's message. */
async function appJson<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method,
      headers: {
        accept: "application/json",
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  } catch {
    throw new FhirRequestError(
      0,
      "Couldn't reach the server. Check your connection and try again.",
    );
  }
  if (response.status === 401) signInAgain();
  let json: unknown = null;
  try {
    json = await response.json();
  } catch {
    json = null;
  }
  if (!response.ok) {
    const error = (json as { error?: unknown } | null)?.error;
    throw new FhirRequestError(
      response.status,
      typeof error === "string" ? error : statusMessage(response.status),
    );
  }
  return json as T;
}

/** The network patient's minimal profile for this ABHA, or null when none (404). */
export async function discoverRecords(
  abha: string,
  patientId: string,
): Promise<NetworkProfile | null> {
  try {
    return (
      await appJson<{ profile: NetworkProfile }>("POST", "/api/network/discover", {
        abha,
        patientId,
      })
    ).profile;
  } catch (error) {
    if (error instanceof FhirRequestError && error.status === 404) return null;
    throw error;
  }
}

/** Starts the demo OTP: the code is for the patient view only, never the staff screen. */
export const startOtp = (patientId: string) =>
  appJson<{ challenge: string; code: string; expiresAt: string }>("POST", "/api/network/otp", {
    action: "start",
    patientId,
  });

/** The typed code → a proof the patient owns the ABHA (400 wrong, 410 expired, 429 too many). */
export const verifyOtp = (challenge: string, code: string) =>
  appJson<{ proof: string; changes?: DetailChange[] }>("POST", "/api/network/otp", {
    action: "verify",
    challenge,
    code,
  });

export const reportNotThisPerson = (patientId: string) =>
  appJson<{ ok: true }>("POST", "/api/network/not-this-person", { patientId });

/** Records the patient's consent (one transaction on the server). */
export const recordConsent = (input: {
  patientId: string;
  proof?: string;
  choice: ConsentChoice;
}) => appJson<{ consentId: string | null; until: string }>("POST", "/api/consent", input);

export const declineConsent = (patientId: string) =>
  appJson<{ declined: true }>("POST", "/api/consent", { patientId, declined: true });

export const getSharingStatus = (patientId: string) =>
  appJson<SharingStatus>("GET", `/api/consent?patient=${encodeURIComponent(patientId)}`);

/** The doctor's shared view; the server re-checks the consent and records the opening. */
export const getSharedRecords = (patientId: string) =>
  appJson<SharedResponse>("GET", `/api/shared/${encodeURIComponent(patientId)}`);

export const withdrawSharing = (consentId: string) =>
  appJson<{ withdrawn: true }>("POST", `/api/consent/${encodeURIComponent(consentId)}/withdraw`);
