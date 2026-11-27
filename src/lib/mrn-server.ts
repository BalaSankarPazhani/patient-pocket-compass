/**
 * Assigning MRNs on the server (spec 12 A1, D-051). The proxy calls `assignMrns` before it
 * forwards a request that creates Patients. Never import this from browser code.
 *
 * Unique under concurrency: the counter (`Basic`, see mrn.ts) is read, advanced by the number of
 * new patients and written back with If-Match on the version read; a concurrent writer makes that
 * PUT fail (HAPI: 409, the standard: 412), and this one reads again and retries. A number is never
 * handed out twice; one whose Patient then fails to save is simply skipped.
 */
import { FhirServerError, fhirServerJson, type FhirServerConfig } from "./fhir-server";
import {
  MRN_COUNTER_IDENTIFIER,
  counterLast,
  counterStart,
  formatMrn,
  newPatientsIn,
  nextMrnNumber,
  withCounterLast,
  withMrn,
  type MrnCounter,
} from "./mrn";
import { MRN_SYSTEM } from "./patient";

type Bundle<T> = { entry?: { resource?: T }[]; link?: { relation?: string; url?: string }[] };

const COUNTER_QUERY = `identifier=${encodeURIComponent(
  `${MRN_COUNTER_IDENTIFIER.system}|${MRN_COUNTER_IDENTIFIER.value}`,
)}`;
const MAX_ATTEMPTS = 10;

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function readCounter(config: FhirServerConfig): Promise<MrnCounter | null> {
  const bundle = await fhirServerJson<Bundle<MrnCounter>>(config, `Basic?${COUNTER_QUERY}`, {
    noCache: true,
  });
  return bundle.entry?.find((e) => e.resource?.resourceType === "Basic")?.resource ?? null;
}

/** A paging link (absolute, http or https) as a path relative to the base; null if elsewhere. */
export function relativeTo(baseUrl: string, link: string): string | null {
  const bare = (u: string) => u.replace(/^https?:\/\//, "").replace(/\/+$/, "");
  const base = bare(baseUrl);
  const target = bare(link);
  return target.startsWith(base) ? target.slice(base.length).replace(/^\/+/, "") : null;
}

/** Every MRN in use (to start the counter the first time), following next links. */
async function mrnsInUse(config: FhirServerConfig): Promise<string[]> {
  const out: string[] = [];
  let path: string | null =
    `Patient?identifier=${encodeURIComponent(`${MRN_SYSTEM}|`)}&_elements=identifier&_count=1000`;
  for (let page = 0; path && page < 20; page++) {
    const bundle: Bundle<{ identifier?: { system?: string; value?: string }[] }> =
      await fhirServerJson(config, path, { noCache: true });
    for (const e of bundle.entry ?? []) {
      for (const i of e.resource?.identifier ?? []) {
        if (i.system === MRN_SYSTEM && i.value) out.push(i.value);
      }
    }
    const next = bundle.link?.find((l) => l.relation === "next")?.url;
    path = next ? relativeTo(config.baseUrl, next) : null;
  }
  return out;
}

const isConflict = (e: unknown) =>
  e instanceof FhirServerError && (e.status === 409 || e.status === 412);

/** The counter, created the first time from the highest MRN in use (a conditional create). */
async function ensureCounter(config: FhirServerConfig): Promise<MrnCounter> {
  const found = await readCounter(config);
  if (found) return found;
  const start = counterStart(await mrnsInUse(config));
  try {
    await fhirServerJson(config, "Basic", {
      method: "POST",
      body: withCounterLast(null, start),
      ifNoneExist: COUNTER_QUERY,
    });
  } catch (error) {
    // Two first-ever registrations at once: HAPI refuses the second conditional create (409).
    if (!isConflict(error)) throw error;
  }
  const created = await readCounter(config);
  if (!created) throw new FhirServerError(502, "The MRN counter couldn't be created.");
  return created;
}

/** `count` new MRNs, in order, unique across concurrent callers. */
export async function allocateMrns(
  config: FhirServerConfig,
  count: number,
  sleep: (ms: number) => Promise<void> = defaultSleep,
): Promise<string[]> {
  if (count <= 0) return [];
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const counter = await ensureCounter(config);
    const numbers: number[] = [];
    let n = counterLast(counter);
    for (let i = 0; i < count; i++) numbers.push((n = nextMrnNumber(n)));
    try {
      await fhirServerJson(config, `Basic/${counter.id}`, {
        method: "PUT",
        body: withCounterLast(counter, n),
        ifMatch: `W/"${counter.meta?.versionId ?? ""}"`,
      });
      return numbers.map(formatMrn);
    } catch (error) {
      if (!isConflict(error) || attempt === MAX_ATTEMPTS) throw error;
      // Someone else took the next number: wait a little (more each time), read again.
      await sleep(Math.floor(Math.random() * 40 * attempt) + 10);
    }
  }
  throw new FhirServerError(503, "Couldn't assign an MRN. Try again.");
}

/**
 * Gives every Patient this request creates its MRN (replacing any the browser sent). Mutates and
 * returns `body`; the number of patients stamped is in `count`.
 */
export async function assignMrns(
  config: FhirServerConfig,
  method: string,
  path: string,
  body: unknown,
  sleep?: (ms: number) => Promise<void>,
): Promise<{ body: unknown; count: number }> {
  const targets = newPatientsIn(method, path, body);
  if (!targets.length) return { body, count: 0 };
  const mrns = await allocateMrns(config, targets.length, sleep);
  targets.forEach((t, i) => t.set(withMrn(t.resource, mrns[i]!)));
  return { body, count: targets.length };
}
