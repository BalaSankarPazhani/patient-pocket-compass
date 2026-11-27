// MRN counter rules for scripts (spec 12 A1): the same as src/lib/mrn.ts, which the proxy uses;
// mrn-parity.test.mjs keeps the two identical. Node built-ins only.
import { fhir } from "./fhir.mjs";

export const MRN_SYSTEM = "https://phoenix-clinic.lovable.app/mrn";
export const MRN_COUNTER_IDENTIFIER = {
  system: "https://phoenix-clinic.lovable.app/id",
  value: "mrn-counter",
};
export const MRN_LAST_URL = "https://phoenix-clinic.lovable.app/StructureDefinition/mrn-last";
const RESERVED = { from: 900, to: 999 };

export const formatMrn = (n) => `SWC-${String(n).padStart(4, "0")}`;
export function mrnNumber(mrn) {
  const m = /^SWC-(\d{4,})$/.exec(mrn ?? "");
  return m ? Number(m[1]) : null;
}
export function nextMrnNumber(last) {
  const next = last + 1;
  return next >= RESERVED.from && next <= RESERVED.to ? RESERVED.to + 1 : next;
}
export function counterStart(mrns) {
  let max = 0;
  for (const mrn of mrns) {
    const n = mrnNumber(mrn);
    if (n !== null && (n < RESERVED.from || n > RESERVED.to) && n > max) max = n;
  }
  return max;
}
export function counterLast(counter) {
  const v = counter?.extension?.find((e) => e.url === MRN_LAST_URL)?.valueInteger;
  return typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : 0;
}
export function withCounterLast(current, last) {
  return {
    ...(current ?? {}),
    resourceType: "Basic",
    identifier: [MRN_COUNTER_IDENTIFIER],
    code: { text: "Last MRN given (Phoenix)" },
    extension: [{ url: MRN_LAST_URL, valueInteger: last }],
  };
}

const COUNTER_QUERY = `identifier=${encodeURIComponent(
  `${MRN_COUNTER_IDENTIFIER.system}|${MRN_COUNTER_IDENTIFIER.value}`,
)}`;

export async function readCounter() {
  const { body } = await fhir("GET", `Basic?${COUNTER_QUERY}`, {
    headers: { "cache-control": "no-cache" },
  });
  return body?.entry?.find((e) => e.resource?.resourceType === "Basic")?.resource ?? null;
}

/**
 * `count` new MRNs from the counter (created from `inUse` the first time), If-Match with retry —
 * the same protocol as src/lib/mrn-server.ts, so scripts and the app never hand out a number twice.
 */
export async function allocateMrns(count, inUse) {
  for (let attempt = 1; attempt <= 10; attempt++) {
    let counter = await readCounter();
    if (!counter) {
      await fhir("POST", "Basic", {
        body: withCounterLast(null, counterStart(inUse)),
        headers: { "if-none-exist": COUNTER_QUERY },
        allowStatus: [409, 412], // another first-ever allocation created it at the same moment
      });
      counter = await readCounter();
    }
    let n = counterLast(counter);
    const numbers = [];
    for (let i = 0; i < count; i++) numbers.push((n = nextMrnNumber(n)));
    const { status } = await fhir("PUT", `Basic/${counter.id}`, {
      body: withCounterLast(counter, n),
      headers: { "if-match": `W/"${counter.meta?.versionId ?? ""}"` },
      allowStatus: [409, 412],
    });
    if (status < 300) return numbers.map(formatMrn);
    await new Promise((r) => setTimeout(r, Math.random() * 40 * attempt + 10));
  }
  throw new Error("couldn't advance the MRN counter");
}
