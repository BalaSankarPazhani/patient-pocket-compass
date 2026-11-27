/**
 * Clinic MRNs (spec 12 A1, D-051). Every patient registered in the app gets the next `SWC-NNNN`,
 * assigned by the server when the patient is created. The last number given lives in one counter
 * resource (`Basic`, identifier `…/id|mrn-counter`), advanced with If-Match and retried on a
 * conflict, so two registrations in the same second get different numbers. Pure helpers here;
 * the allocation is in mrn-server.ts.
 */
import { MRN_SYSTEM } from "./patient";

export const MRN_COUNTER_IDENTIFIER = {
  system: "https://phoenix-clinic.lovable.app/id",
  value: "mrn-counter",
};
export const MRN_LAST_URL = "https://phoenix-clinic.lovable.app/StructureDefinition/mrn-last";

/** SWC-0900 … SWC-0999 belong to the story's local records (SWC-0901 Clarinda, SWC-0902 Ezekiel). */
const RESERVED = { from: 900, to: 999 };

/** "SWC-0612" for 612. */
export function formatMrn(n: number): string {
  return `SWC-${String(n).padStart(4, "0")}`;
}

/** 612 for "SWC-0612"; null for anything else. */
export function mrnNumber(mrn: string | null | undefined): number | null {
  const m = /^SWC-(\d{4,})$/.exec(mrn ?? "");
  return m ? Number(m[1]) : null;
}

/** The number after `last`, skipping the reserved story block. */
export function nextMrnNumber(last: number): number {
  const next = last + 1;
  return next >= RESERVED.from && next <= RESERVED.to ? RESERVED.to + 1 : next;
}

/** Where the counter starts: the highest MRN in use outside the reserved block (0 if none). */
export function counterStart(mrns: (string | null | undefined)[]): number {
  let max = 0;
  for (const mrn of mrns) {
    const n = mrnNumber(mrn);
    if (n !== null && (n < RESERVED.from || n > RESERVED.to) && n > max) max = n;
  }
  return max;
}

export interface MrnCounter {
  resourceType: "Basic";
  id?: string;
  meta?: { versionId?: string };
  identifier: { system: string; value: string }[];
  code: { text: string };
  extension: { url: string; valueInteger: number }[];
}

export function counterLast(counter: Pick<MrnCounter, "extension"> | null | undefined): number {
  const v = counter?.extension?.find((e) => e.url === MRN_LAST_URL)?.valueInteger;
  return typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : 0;
}

/** The counter resource holding `last`, keeping id and meta of `current`. */
export function withCounterLast(current: MrnCounter | null, last: number): MrnCounter {
  return {
    ...(current ?? {}),
    resourceType: "Basic",
    identifier: [MRN_COUNTER_IDENTIFIER],
    code: { text: "Last MRN given (Phoenix)" },
    extension: [{ url: MRN_LAST_URL, valueInteger: last }],
  };
}

type Identifier = { system?: string; value?: string };

/** The Patient with exactly this MRN (any MRN it carried is replaced). */
export function withMrn<T extends { identifier?: Identifier[] }>(patient: T, mrn: string): T {
  const others = (patient.identifier ?? []).filter((i) => i.system !== MRN_SYSTEM);
  return { ...patient, identifier: [{ system: MRN_SYSTEM, value: mrn }, ...others] };
}

/**
 * Where a request creates Patients: a `POST Patient`, or each `POST Patient` entry of a Bundle.
 * Returns the resources to stamp (the same objects, mutated by the caller through `set`).
 */
export function newPatientsIn(
  method: string,
  path: string,
  body: unknown,
): { resource: Record<string, unknown>; set: (next: Record<string, unknown>) => void }[] {
  const bare = path.replace(/^\/+|\/+$/g, "");
  const isPatient = (r: unknown): r is Record<string, unknown> =>
    Boolean(r) && (r as { resourceType?: unknown }).resourceType === "Patient";
  if (method === "POST" && bare === "Patient" && isPatient(body)) {
    const holder = { body };
    return [{ resource: body, set: (next) => Object.assign(holder.body, next) }];
  }
  if (method !== "POST" || bare !== "") return [];
  const entries = (body as { entry?: unknown } | null)?.entry;
  if (!Array.isArray(entries)) return [];
  return entries.flatMap(
    (e: { resource?: unknown; request?: { method?: unknown; url?: unknown } }) => {
      const m = String(e?.request?.method ?? "").toUpperCase();
      const url = String(e?.request?.url ?? "")
        .split("?")[0]!
        .replace(/^\/+|\/+$/g, "");
      if (m !== "POST" || url !== "Patient" || !isPatient(e.resource)) return [];
      return [{ resource: e.resource, set: (next) => (e.resource = next) }];
    },
  );
}
