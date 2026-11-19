import { isSubsetted, patientVersionId, type FhirPatient } from "./patient";

/** Browser-side calls to the backend FHIR proxy. */
const PROXY = "/api/fhir";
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

function outcomeMessage(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const outcome = body as Partial<OperationOutcome>;
  if (outcome.resourceType !== "OperationOutcome") return null;
  const messages = (outcome.issue ?? [])
    .map((i) => i.diagnostics || i.details?.text)
    .filter((m): m is string => Boolean(m));
  return messages.length ? messages.join(" ") : null;
}

function statusMessage(status: number): string {
  if (status === 401 || status === 403)
    return "The FHIR server rejected the access token. Check that FHIR_AUTH_TOKEN is valid.";
  if (status === 404) return "The FHIR server couldn't find that resource.";
  if (status === 400 || status === 422) return "The FHIR server rejected the request.";
  if (status === 409 || status === 412) return "The patient was changed by someone else. Reload and try again.";
  if (status >= 500) return "The FHIR server had a problem handling the request.";
  return `The request failed (HTTP ${status}).`;
}

async function fhirFetch<T>(url: string, init: RequestInit = {}, allowEmpty = false): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      headers: { Accept: "application/fhir+json", ...(init.headers ?? {}) },
    });
  } catch {
    throw new FhirRequestError(0, "Couldn't reach the server. Check your connection and try again.");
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

  if (!response.ok) {
    const detail = outcomeMessage(body);
    const base = statusMessage(response.status);
    throw new FhirRequestError(response.status, detail && detail !== base ? `${base} ${detail}` : base);
  }
  if (body === null) {
    if (allowEmpty && !text) return null as T;
    throw new FhirRequestError(response.status, "The FHIR server sent a response that isn't valid JSON.");
  }
  return body as T;
}

interface Bundle {
  resourceType: "Bundle";
  total?: number;
  link?: { relation?: string; url?: string }[];
  entry?: { resource?: { resourceType?: string } }[];
}

export interface PatientPage {
  patients: FhirPatient[];
  nextUrl: string | null;
  total: number | null;
}

/** Fields the patient list shows. id and meta always come back. Never save these results. */
const LIST_ELEMENTS = "name,gender,birthDate";

export function buildPatientSearchUrl(name: string): string {
  const params = new URLSearchParams({ _count: String(PAGE_SIZE), _elements: LIST_ELEMENTS });
  const term = name.trim();
  if (term) params.set("name", term);
  return `${PROXY}/Patient?${params.toString()}`;
}

/** Searches Patient resources; `name` uses FHIR's partial (starts-with) name matching. */
export async function searchPatients(opts: { name: string; pageUrl?: string | undefined }): Promise<PatientPage> {
  const url = opts.pageUrl ?? buildPatientSearchUrl(opts.name);
  const bundle = await fhirFetch<Bundle>(url, { headers: { "Cache-Control": "no-cache" } });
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

const writeHeaders = {
  "Content-Type": "application/fhir+json",
  Prefer: "return=representation",
};

export function createPatient(resource: FhirPatient): Promise<FhirPatient | null> {
  const { id: _ignored, ...body } = resource;
  return fhirFetch<FhirPatient | null>(
    `${PROXY}/Patient`,
    { method: "POST", headers: writeHeaders, body: JSON.stringify(body) },
    true,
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
  return fhirFetch<FhirPatient | null>(
    `${PROXY}/Patient/${encodeURIComponent(id)}`,
    { method: "PUT", headers, body: JSON.stringify({ ...resource, id }) },
    true,
  );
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
export async function searchAll<T extends { resourceType?: string }>(url: string): Promise<FhirSearchResult<T>> {
  const resources: T[] = [];
  let next: string | null = url;
  let pages = 0;
  while (next && pages < MAX_PAGES) {
    const bundle: Bundle = await fhirFetch<Bundle>(next, { headers: { "Cache-Control": "no-cache" } });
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

export function buildVitalsUrl(patientId: string, codes: string[]): string {
  return `${PROXY}/Observation?subject=Patient/${encodeURIComponent(patientId)}&code=${codes.join(",")}&_count=${BULK_PAGE_SIZE}`;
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
