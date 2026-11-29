// Removing a demo day's scene (spec 13): what that day's demo seed created and everything reached
// from it, exactly as planClear (lib/demo-day-clear.mjs) plans it — the day's demo-tagged
// Appointments, their Encounters, vitals, notes, diagnoses, orders, medicines, Invoices and the
// follow-ups those visits booked — plus the signature Provenances and slip AuditEvents that point
// at them (the app writes those at Finish visit and when a slip opens). Refuses the whole day if
// it reaches anything of another day. Used by `seed-demo-day.mjs --clear` and the nightly job.
// Node built-ins only.
import { describe, planClear } from "./demo-day-clear.mjs";
import { fhir, searchAll } from "./fhir.mjs";

const CHUNK = 20;
const q = encodeURIComponent;
const fresh = { "cache-control": "no-cache" };

/** Resources of `type` whose `param` references any of `refs` (chunked searches). */
export async function referencing(type, param, refs, headers = {}) {
  const out = [];
  for (let i = 0; i < refs.length; i += CHUNK) {
    const part = refs.slice(i, i + CHUNK).join(",");
    out.push(...(await searchAll(`${type}?${param}=${q(part)}&_count=200`, 20, headers)));
  }
  return out;
}

/** The signature Provenances and AuditEvents that point at any of `resources`. */
export async function auditTrailFor(resources) {
  const refs = resources.map((r) => `${r.resourceType}/${r.id}`);
  if (!refs.length) return [];
  const [prov, audit] = await Promise.all([
    referencing("Provenance", "target", refs, fresh),
    referencing("AuditEvent", "entity", refs, fresh),
  ]);
  const seen = new Set();
  return [...prov, ...audit].filter((r) => {
    const key = `${r.resourceType}/${r.id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const countOf = (list) => {
  const out = {};
  for (const r of list) out[r.resourceType] = (out[r.resourceType] ?? 0) + 1;
  return out;
};

/**
 * Plans (and unless `dryRun`, deletes) a day's demo scene. Returns { ok, problems, deleted (count
 * per type), total, lines (describe() of each, for a dry run) }. The trail goes first (it points
 * at the visits), then planClear's order (children before what they reference).
 */
export async function removeDemoDay(date, { dryRun = false } = {}) {
  const { problems, order } = await planClear(date, searchAll);
  if (problems.length) return { ok: false, problems, deleted: {}, total: 0, lines: [] };
  const trail = await auditTrailFor(order);
  const all = [...trail, ...order];
  if (!dryRun) for (const r of all) await fhir("DELETE", `${r.resourceType}/${r.id}`);
  return {
    ok: true,
    problems: [],
    deleted: countOf(all),
    total: all.length,
    lines: all.map(describe),
  };
}
