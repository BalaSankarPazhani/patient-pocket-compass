/**
 * One ABHA, one patient (spec 12 0.3, D-050). Pure and browser-safe: the patient form checks
 * before saving (one search), and the proxy checks every Patient write again on the server.
 */
import { ABHA_SYSTEM } from "./abha";
import { patientDisplayName, patientMrn, type FhirPatient } from "./patient";

/** An ABHA a request saves on a patient: `patientId` is null for a new patient. */
export interface AbhaClaim {
  abha: string;
  patientId: string | null;
}

type Resource = { resourceType?: unknown; identifier?: unknown } | null | undefined;

const PATIENT_PATH = /^Patient\/([A-Za-z0-9\-.]{1,64})$/;

function claimOf(resource: Resource, method: string, path: string): AbhaClaim | null {
  if (!resource || resource.resourceType !== "Patient") return null;
  if (method !== "POST" && method !== "PUT") return null;
  if (path !== "Patient" && !PATIENT_PATH.test(path)) return null;
  const ids = Array.isArray(resource.identifier) ? resource.identifier : [];
  const abha = (ids as { system?: unknown; value?: unknown }[]).find(
    (i) => i?.system === ABHA_SYSTEM && typeof i.value === "string" && i.value,
  )?.value as string | undefined;
  if (!abha) return null;
  const m = method === "PUT" ? PATIENT_PATH.exec(path) : null;
  return { abha, patientId: m ? m[1]! : null };
}

/** The ABHAs a proxied request saves: a Patient POST/PUT, or each Patient entry of a Bundle. */
export function abhaClaims(method: string, path: string, body: unknown): AbhaClaim[] {
  const bare = path.replace(/^\/+|\/+$/g, "");
  if (bare === "" && method === "POST") {
    const entries = (body as { entry?: unknown } | null)?.entry;
    if (!Array.isArray(entries)) return [];
    return entries.flatMap(
      (e: { resource?: Resource; request?: { method?: unknown; url?: unknown } }) => {
        const url = String(e?.request?.url ?? "")
          .split("?")[0]!
          .replace(/^\/+|\/+$/g, "");
        const claim = claimOf(e?.resource, String(e?.request?.method ?? "").toUpperCase(), url);
        return claim ? [claim] : [];
      },
    );
  }
  const claim = claimOf(body as Resource, method, bare);
  return claim ? [claim] : [];
}

/** Another patient already holding the ABHA (any of `holders` but `selfId`), or null. */
export function otherHolder<T extends { id?: string }>(
  holders: T[],
  selfId: string | null | undefined,
): (T & { id: string }) | null {
  return (holders.find((h) => h.id && h.id !== selfId) as (T & { id: string }) | undefined) ?? null;
}

/** "Already registered: Eliseo Nader · SWC-0612". */
export function alreadyRegisteredText(patient: FhirPatient): string {
  const mrn = patientMrn(patient);
  return `Already registered: ${patientDisplayName(patient)}${mrn ? ` · ${mrn}` : ""}`;
}

/** The form's refusal: the ABHA is already on `holder` (another patient). */
export class AbhaTakenError extends Error {
  constructor(public readonly holder: FhirPatient & { id: string }) {
    super(alreadyRegisteredText(holder));
    this.name = "AbhaTakenError";
  }
}
