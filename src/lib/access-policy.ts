/**
 * What each signed-in role may do through the FHIR proxy (spec 08 B). Pure and table-tested
 * (access-policy.test.ts); src/lib/fhir-proxy.ts applies it to every request, every entry of a
 * transaction or batch, and (front desk) every response.
 *
 * An allow-list: the front desk may touch only the types and shapes below; the doctor may do
 * everything except the rules that hold for everyone (no DELETE, no _history, nobody writes
 * Provenance or AuditEvent).
 */
import { mentionsNetworkPatient, referencesNetworkPatient } from "./network";
import type { SessionRole } from "./session";

export type Verdict = { allow: true } | { allow: false; status: 400 | 403 | 405; reason: string };

const ALLOW: Verdict = { allow: true };
const deny = (status: 400 | 403 | 405, reason: string): Verdict => ({
  allow: false,
  status,
  reason,
});

/** Only the server's own endpoints write these (spec 08 E, D4). */
const NOBODY_WRITES = new Set(["Provenance", "AuditEvent"]);
/** Only POST /api/consent records a patient's consent (spec 10 E2). */
const CONSENT_TYPE = "Consent";

/** Spec 10 C1: the network's records reach Phoenix only through the patient's consent. */
export const NETWORK_REFUSAL =
  "Records from other facilities are shared only with the patient's consent";

/** The one chained search the front desk may use: the register's "Swasthya's patients". */
const DESK_CHAINED_PARAMS: Record<string, string> = { Patient: "organization.identifier" };

/** Front desk: read and write. */
const DESK_READ_WRITE = new Set(["Patient", "Appointment", "Encounter", "Invoice"]);
/** Front desk: read only. */
const DESK_READ_ONLY = new Set([
  "Organization",
  "Location",
  "Practitioner",
  "PractitionerRole",
  "Schedule",
  "Slot",
]);
/** Front desk: everything it may read (Observation: vital signs only; Binary: by id). */
const DESK_READABLE = new Set([...DESK_READ_WRITE, ...DESK_READ_ONLY, "Observation", "Binary"]);

/** What an `_include=Source:param` brings in, for the includes the front desk may use. */
const INCLUDE_TARGETS: Record<string, string> = {
  "Appointment:patient": "Patient",
  "Appointment:location": "Location",
  "Appointment:practitioner": "Practitioner",
  "Encounter:patient": "Patient",
  "Encounter:subject": "Patient",
  "Encounter:appointment": "Appointment",
  "Encounter:location": "Location",
  "Encounter:practitioner": "Practitioner",
  "Observation:encounter": "Encounter",
  "Observation:patient": "Patient",
  "Invoice:patient": "Patient",
  "Invoice:subject": "Patient",
  "PractitionerRole:practitioner": "Practitioner",
  "PractitionerRole:location": "Location",
  "PractitionerRole:organization": "Organization",
  "Patient:organization": "Organization",
  "Patient:general-practitioner": "Practitioner",
};

/** Search parameters the front desk may never send. */
const DESK_FORBIDDEN_PARAMS = new Set(["_filter", "_query", "_contained", "_containedType"]);

const TYPE = /^[A-Z][A-Za-z]{1,63}$/;
const ID = /^[A-Za-z0-9\-.]{1,64}$/;
const BINARY_PATH = /^Binary\/[A-Za-z0-9\-.]{1,64}$/;

const VITAL_SIGNS = "vital-signs";
const isVitalSignsToken = (v: string) =>
  v === VITAL_SIGNS ||
  v === `http://terminology.hl7.org/CodeSystem/observation-category|${VITAL_SIGNS}`;

type Resource = { resourceType?: unknown; [key: string]: unknown };

/** Whether an Observation is a vital sign (category vital-signs). */
export function isVitalSign(resource: Resource): boolean {
  const categories = resource["category"] as { coding?: { code?: string }[] }[] | undefined;
  return (categories ?? []).some((c) => (c.coding ?? []).some((x) => x.code === VITAL_SIGNS));
}

const typeLabel = (type: string) => `${type} records`;

export interface PolicyRequest {
  method: string;
  /** The sanitized path after /api/fhir/ ("" for the base). */
  path: string;
  params: URLSearchParams;
  /** The parsed JSON body of a POST or PUT. */
  body?: unknown;
}

/** Decides one request through the proxy. */
export function checkRequest(role: SessionRole, req: PolicyRequest): Verdict {
  const method = req.method.toUpperCase();
  const segments = req.path ? req.path.split("/") : [];
  if (segments.some((s) => s.startsWith("_history"))) {
    return deny(403, "Version history isn't available through Phoenix.");
  }
  const network = networkVerdict(req.path, req.params, method, req.body);
  if (!network.allow) return network;

  if (segments.length === 0) {
    if (method === "GET") {
      if (req.params.has("_getpages")) return ALLOW;
      return role === "doctor" ? ALLOW : deny(403, "The front desk can't search across types.");
    }
    if (method === "POST") return checkBundle(role, req.body);
    return deny(405, `${method} isn't allowed on the server base.`);
  }

  if (method === "DELETE") {
    return deny(405, "Deleting isn't allowed through Phoenix.");
  }
  return checkOne(role, method, segments, req.params, req.body, false);
}

/** One operation: a top-level request or one entry of a transaction/batch. */
function checkOne(
  role: SessionRole,
  method: string,
  segments: string[],
  params: URLSearchParams,
  body: unknown,
  inPatientTransaction: boolean,
): Verdict {
  const [type = "", id, ...rest] = segments;
  const writing = method === "POST" || method === "PUT" || method === "PATCH";
  const bodyType = (body as Resource | undefined)?.resourceType;

  if (writing && (type === "Basic" || bodyType === "Basic")) {
    return deny(403, "The clinic's counters are kept by its server.");
  }
  if (writing && (NOBODY_WRITES.has(type) || NOBODY_WRITES.has(String(bodyType)))) {
    return deny(403, "Signature and audit records are written only by the clinic's server.");
  }
  if (writing && (type === CONSENT_TYPE || bodyType === CONSENT_TYPE)) {
    return deny(403, "A patient's consent is recorded only by the clinic's server.");
  }
  if (
    writing &&
    body !== undefined &&
    bodyType !== undefined &&
    bodyType !== type &&
    TYPE.test(type)
  ) {
    return deny(400, `The body is a ${String(bodyType)}, not a ${type}.`);
  }
  if (segments.some((s) => s.startsWith("$"))) {
    return role === "doctor" && method === "GET"
      ? ALLOW
      : deny(403, "FHIR operations aren't available through Phoenix for this role.");
  }
  if (role === "doctor") return ALLOW;

  // ---- Front desk: an allow-list.
  if (!TYPE.test(type)) return deny(403, "The front desk can't use this address.");
  if (rest.length > 0 || (id !== undefined && !ID.test(id))) {
    return deny(403, "The front desk can't use this address.");
  }
  if (!DESK_READABLE.has(type)) {
    return deny(403, `The front desk can't access ${typeLabel(type)}.`);
  }

  if (method === "GET") {
    if (type === "Binary" && id === undefined) {
      return deny(403, "The front desk can read a stored image only by its id.");
    }
    if (id === undefined) {
      const paramVerdict = checkDeskSearch(type, params);
      if (!paramVerdict.allow) return paramVerdict;
      if (type === "Observation" && !requiresVitalSigns(params)) {
        return deny(403, "The front desk may search Observations only with category=vital-signs.");
      }
    }
    return ALLOW;
  }

  if (method === "POST" || method === "PUT") {
    if (method === "PUT" && id === undefined) {
      return deny(403, "The front desk updates a record only by its id.");
    }
    if (method === "POST" && id !== undefined) {
      return deny(403, "The front desk can't use this address.");
    }
    if (DESK_READ_WRITE.has(type)) return ALLOW;
    if (type === "Observation") {
      return body && isVitalSign(body as Resource)
        ? ALLOW
        : deny(403, "The front desk may record vital signs only.");
    }
    if (type === "Binary") {
      // Only a new image, beside its patient: never an existing Binary (the QR, a signature).
      return method === "POST" && inPatientTransaction
        ? ALLOW
        : deny(403, "The front desk saves an image only together with its patient.");
    }
    return deny(403, `The front desk can't change ${typeLabel(type)}.`);
  }

  return deny(405, `${method} isn't allowed through Phoenix.`);
}

/**
 * Spec 10 C1, both roles: no address, search parameter or written body may point at a network
 * patient (the network Patient itself included, F3 (a)); `_include`/`_revinclude` that reach one
 * are caught on the way back by filterResponse. A Patient body may keep its own `link`.
 */
function networkVerdict(
  path: string,
  params: URLSearchParams,
  method: string,
  body: unknown,
): Verdict {
  const refused = deny(403, NETWORK_REFUSAL);
  if (mentionsNetworkPatient(path)) return refused;
  for (const [key, value] of params) {
    if (mentionsNetworkPatient(key) || mentionsNetworkPatient(value)) return refused;
  }
  const writing = method === "POST" || method === "PUT" || method === "PATCH";
  if (writing && body !== undefined && (body as Resource)?.resourceType !== "Bundle") {
    if (referencesNetworkPatient(body)) return refused;
  }
  return ALLOW;
}

/** Every search parameter of a front-desk search. */
function checkDeskSearch(type: string, params: URLSearchParams): Verdict {
  for (const [key, value] of params) {
    if (key.startsWith("_has")) {
      return deny(403, "The front desk can't search by other records (_has).");
    }
    if (DESK_FORBIDDEN_PARAMS.has(key.split(":")[0]!)) {
      return deny(403, `The front desk can't use ${key.split(":")[0]}.`);
    }
    if (key.includes(".") && DESK_CHAINED_PARAMS[type] !== key) {
      return deny(403, "The front desk can't use chained search parameters.");
    }
    if (key.startsWith("_include") || key.startsWith("_revinclude")) {
      const [source = "", param = "", target] = value.split(":");
      if (value.includes("*") || !source || !param) {
        return deny(403, "The front desk can't use this include.");
      }
      const brought = key.startsWith("_revinclude")
        ? source
        : (target ?? INCLUDE_TARGETS[`${source}:${param}`]);
      if (!brought || !DESK_READABLE.has(brought) || brought === "Binary") {
        return deny(
          403,
          `The front desk can't include ${brought ? typeLabel(brought) : "these records"}.`,
        );
      }
    }
  }
  return ALLOW;
}

/** Whether an Observation search is limited to vital signs by one of its `category` params. */
function requiresVitalSigns(params: URLSearchParams): boolean {
  return params
    .getAll("category")
    .some((value) => value.split(",").every((v) => isVitalSignsToken(v.trim())));
}

interface BundleEntry {
  resource?: Resource;
  request?: { method?: string; url?: string };
}

/**
 * A transaction or batch posted to the base: every entry is checked as if it were its own
 * request, and the first one that fails refuses the whole Bundle (spec 08 B3). DELETE entries
 * only for `Binary/<id>` (replacing an image); the front desk saves an image only in a Bundle
 * that also saves a Patient (their photo).
 */
function checkBundle(role: SessionRole, body: unknown): Verdict {
  const bundle = body as { resourceType?: unknown; type?: unknown; entry?: unknown } | undefined;
  if (!bundle || bundle.resourceType !== "Bundle") {
    return deny(400, "Only a transaction or batch Bundle may be posted to the server base.");
  }
  if (bundle.type !== "transaction" && bundle.type !== "batch") {
    return deny(400, "Only a transaction or batch Bundle may be posted to the server base.");
  }
  const entries = (Array.isArray(bundle.entry) ? bundle.entry : []) as BundleEntry[];
  const parsed = entries.map((e) => {
    const method = String(e?.request?.method ?? "").toUpperCase();
    const url = String(e?.request?.url ?? "");
    const q = url.indexOf("?");
    const path = (q < 0 ? url : url.slice(0, q)).replace(/^\/+|\/+$/g, "");
    const params = new URLSearchParams(q < 0 ? "" : url.slice(q + 1));
    return { method, path, params, resource: e?.resource };
  });
  const savesPatient = parsed.some(
    (e) => (e.method === "POST" || e.method === "PUT") && e.resource?.resourceType === "Patient",
  );

  for (const [i, e] of parsed.entries()) {
    const label = `Entry ${i + 1} (${e.method || "?"} ${e.path.split("/")[0] || "?"})`;
    const segments = e.path ? e.path.split("/") : [];
    const network = networkVerdict(e.path, e.params, e.method, e.resource);
    let verdict: Verdict;
    if (!e.path || segments.some((s) => s === "" || s === "." || s === "..")) {
      verdict = deny(400, "has no valid address.");
    } else if (segments.some((s) => s.startsWith("_history"))) {
      verdict = deny(403, "Version history isn't available through Phoenix.");
    } else if (!network.allow) {
      verdict = network;
    } else if (e.method === "DELETE") {
      // The desk's delete is checked again by the proxy: it must be the current photo of the
      // Patient this Bundle updates (deskPhotoDeletes).
      verdict =
        BINARY_PATH.test(e.path) && [...e.params].length === 0
          ? role === "doctor" || updatedPatients(parsed).length > 0
            ? ALLOW
            : deny(403, "The front desk replaces an image only together with its patient.")
          : deny(403, "Only a stored image (Binary) may be deleted, inside a transaction.");
    } else if (e.method === "GET" || e.method === "POST" || e.method === "PUT") {
      verdict = checkOne(role, e.method, segments, e.params, e.resource, savesPatient);
    } else {
      verdict = deny(403, `${e.method || "This method"} isn't allowed in a Bundle.`);
    }
    if (!verdict.allow) {
      return deny(verdict.status, `${label}: ${verdict.reason}`);
    }
  }
  return ALLOW;
}

type ParsedEntry = { method: string; path: string };

/** Ids of the Patients a Bundle updates by id (`PUT Patient/<id>`). */
function updatedPatients(entries: ParsedEntry[]): string[] {
  return entries.flatMap((e) => {
    const m = /^Patient\/([A-Za-z0-9\-.]{1,64})$/.exec(e.path);
    return e.method === "PUT" && m ? [m[1]!] : [];
  });
}

/**
 * The images a front-desk Bundle deletes, with the Patients it updates: the proxy allows each
 * delete only if the stored copy of one of those Patients has that image as its photo — so the
 * desk can replace a patient's photo but never delete the payment QR or the doctor's signature.
 */
export function deskPhotoDeletes(body: unknown): { binaryIds: string[]; patientIds: string[] } {
  const entries = ((body as { entry?: unknown } | null)?.entry ?? []) as BundleEntry[];
  const parsed = (Array.isArray(entries) ? entries : []).map((e) => ({
    method: String(e?.request?.method ?? "").toUpperCase(),
    path: String(e?.request?.url ?? "").replace(/^\/+|\/+$/g, ""),
  }));
  return {
    binaryIds: parsed
      .filter((e) => e.method === "DELETE" && BINARY_PATH.test(e.path))
      .map((e) => e.path.slice("Binary/".length)),
    patientIds: updatedPatients(parsed),
  };
}

/** Whether a stored Patient's photo is this image ("Binary/<id>"). */
export function isPhotoOf(patient: unknown, binaryId: string): boolean {
  const photos = (patient as { photo?: { url?: string }[] } | null)?.photo ?? [];
  return photos.some((p) => p.url === `Binary/${binaryId}`);
}

/** Whether a resource is marked restricted (`meta.security` R): the doctor's signature image. */
export function isRestricted(resource: unknown): boolean {
  const security = (
    resource as { meta?: { security?: { system?: string; code?: string }[] } } | null
  )?.meta?.security;
  return (security ?? []).some(
    (s) => s.code === "R" && (!s.system || s.system.endsWith("/v3-Confidentiality")),
  );
}

/** Whether the front desk may receive this resource (defence in depth, spec 08 B2, F3). */
export function deskMayRead(resource: Resource): boolean {
  const type = String(resource.resourceType ?? "");
  if (!DESK_READABLE.has(type)) return false;
  if (type === "Observation") return isVitalSign(resource);
  if (isRestricted(resource)) return false;
  return true;
}

export type FilterResult =
  { forbidden: true; reason: string } | { forbidden: false; body: unknown };

const DESK_CANT_READ = "The front desk can't read this record.";

/** Why this role may not receive this resource, or null when it may. */
function unreadable(role: SessionRole, resource: Resource): string | null {
  if (referencesNetworkPatient(resource)) return NETWORK_REFUSAL;
  if (role !== "doctor" && !deskMayRead(resource)) return DESK_CANT_READ;
  return null;
}

/**
 * A response as this role may see it. Both roles: anything of a network patient's (spec 10 C1)
 * is dropped. The front desk also loses entries of types it can't read (and Observations that
 * aren't vital signs). Nested Bundles (batch responses) are filtered too, and `total` is lowered
 * by the dropped matches when present. A single resource the role can't read is forbidden.
 */
export function filterResponse(role: SessionRole, body: unknown): FilterResult {
  const resource = body as Resource | null;
  if (!resource || typeof resource !== "object") return { forbidden: false, body };
  if (resource.resourceType === "OperationOutcome") return { forbidden: false, body };
  if (resource.resourceType === "Bundle") {
    return { forbidden: false, body: filterBundle(role, resource) };
  }
  const reason = unreadable(role, resource);
  return reason ? { forbidden: true, reason } : { forbidden: false, body };
}

function filterBundle(role: SessionRole, bundle: Resource): Resource {
  const entries = Array.isArray(bundle["entry"])
    ? (bundle["entry"] as { resource?: Resource; search?: { mode?: string } }[])
    : null;
  if (!entries) return bundle;
  let droppedMatches = 0;
  let dropped = false;
  const kept: typeof entries = [];
  for (const entry of entries) {
    const r = entry?.resource;
    if (!r || r.resourceType === "OperationOutcome") {
      kept.push(entry);
    } else if (r.resourceType === "Bundle") {
      const inner = filterBundle(role, r);
      if (inner !== r) dropped = true;
      kept.push(inner === r ? entry : { ...entry, resource: inner });
    } else if (!unreadable(role, r)) {
      kept.push(entry);
    } else {
      dropped = true;
      if (entry.search?.mode !== "include") droppedMatches += 1;
    }
  }
  if (!dropped) return bundle;
  const out: Resource = { ...bundle, entry: kept };
  if (typeof bundle["total"] === "number") {
    out["total"] = Math.max(0, (bundle["total"] as number) - droppedMatches);
  }
  return out;
}
