// Topping closed clinic days up to a history-like volume (spec 12 C-1), shared by
// `seed-demo-history.mjs --fill-to <date>` (once, for the gap after the history) and the nightly
// job (each day it closes). Deterministic per date (planFill), idempotent (a day at its target
// gets nothing), tagged demo-history like the rest of the history. Node built-ins only.
import { clinicRefs } from "./clinic.mjs";
import { displayName } from "./demo-cast.mjs";
import {
  CHRONIC_CODES,
  HISTORY_TAG,
  addDays,
  commitUnits,
  historyEntries,
  planFill,
  sessionsByWeekday,
  weekdayOf,
} from "./demo-history.mjs";
import { nameDealer } from "./demo-names.mjs";
import { ID_SYSTEM, TOKEN_SYSTEM, fhir, searchAll } from "./fhir.mjs";
import { MRN_SYSTEM, allocateMrns } from "./mrn.mjs";

const DEFAULT_FEE = 250;
/**
 * The first day after the original 60-day history (which ends Fri 20 Nov): only from here on are
 * days topped up. The history's own days are never touched.
 */
export const FILL_FROM = "2026-11-21";
const CLINIC = "https://phoenix-clinic.lovable.app/id|swasthya-clinic";
const q = encodeURIComponent;
const fresh = { "cache-control": "no-cache" };
const clinicDay = (iso) =>
  new Date(new Date(iso).getTime() + 330 * 60_000).toISOString().slice(0, 10);

/** Clinic days from `from` to `to` (inclusive) that the fill may top up. */
export function fillDates(from, to) {
  const out = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

/**
 * Tops the closed days in `dates` (all before `today`) up to a history-like volume. A Sunday
 * counts only if the clinic opened that day (it has visits): Sundays opened with spec 12.
 * Returns { perDay, newPatients, written }; with `dryRun`, writes nothing (and allocates no MRN).
 */
export async function fillHistory({
  dates,
  today,
  dryRun = false,
  log = console.log,
  call = fhir,
}) {
  const closed = dates.filter((d) => d < today).sort();
  if (!closed.length) return { perDay: [], newPatients: 0, written: 0 };
  const first = closed[0];
  const end = addDays(closed[closed.length - 1], 1);

  const clinic = await clinicRefs();
  const role = await call(
    "GET",
    `PractitionerRole?identifier=${q(`${ID_SYSTEM}|sheikh-rahman-frontdesk`)}&_include=PractitionerRole:practitioner`,
  );
  const desk = role.body?.entry?.find((e) => e.resource.resourceType === "Practitioner")?.resource;
  if (!desk) throw new Error("front desk Practitioner missing: run seed-clinic.mjs first");
  const frontDesk = { reference: `Practitioner/${desk.id}`, display: "Mr. Sheikh Rahman" };
  const location = (await call("GET", clinic.location.reference)).body;
  const org = (await call("GET", clinic.organization.reference)).body;
  const fee =
    org.extension?.find((e) => e.url.endsWith("/default-fee"))?.valueMoney?.value ?? DEFAULT_FEE;
  const sessions = sessionsByWeekday(location.hoursOfOperation);

  // What the days already have: every visit counts toward the target; tokens continue after them.
  const appts = await searchAll(
    `Appointment?date=ge${q(`${first}T00:00:00+05:30`)}&date=lt${q(`${end}T00:00:00+05:30`)}` +
      `&_elements=status,start,identifier,meta,participant&_count=1000`,
    20,
    fresh,
  );
  const already = {};
  const tokenOffset = {};
  const busyOn = {};
  for (const a of appts) {
    if (!a.start) continue;
    const d = clinicDay(a.start);
    if (["fulfilled", "noshow", "arrived", "checked-in"].includes(a.status))
      already[d] = (already[d] ?? 0) + 1;
    // Nobody visits twice in a day: whoever already has a visit that day is left out of the top-up.
    for (const p of a.participant ?? []) {
      const id = p.actor?.reference?.match(/^Patient\/(.+)$/)?.[1];
      if (id) (busyOn[d] ??= new Set()).add(`e-${id}`);
    }
    const m = /^(\d{4}-\d{2}-\d{2})\/(\d+)$/.exec(
      a.identifier?.find((i) => i.system === TOKEN_SYSTEM)?.value ?? "",
    );
    if (m) tokenOffset[m[1]] = Math.max(tokenOffset[m[1]] ?? 0, Number(m[2]));
  }
  // From FILL_FROM on, every closed day is topped up to its target, counting every visit already
  // there (demo, judges', an earlier top-up): a day at its target gets nothing, so a second run
  // adds nothing. A Sunday counts only if the clinic opened (it has visits).
  const open = closed.filter(
    (d) => d >= FILL_FROM && (weekdayOf(d) !== "sun" || (already[d] ?? 0) > 0),
  );

  // Returning patients: the history's, with their chronic problems and last visit.
  const tag = q(`${HISTORY_TAG.system}|${HISTORY_TAG.code}`);
  const [history, conditions, encounters, register] = await Promise.all([
    searchAll(
      `Patient?_tag=${tag}&_elements=name,gender,birthDate,identifier&_count=1000`,
      20,
      fresh,
    ),
    searchAll(`Condition?_tag=${tag}&_elements=code,subject&_count=1000`, 40, fresh),
    searchAll(`Encounter?_tag=${tag}&_elements=subject,period&_count=1000`, 40, fresh),
    searchAll(
      `Patient?organization.identifier=${q(CLINIC)}&_elements=name,identifier&_count=1000`,
      20,
      fresh,
    ),
  ]);
  const chronicOf = new Map();
  for (const c of conditions) {
    const code = c.code?.coding?.find((x) => CHRONIC_CODES.has(x.code))?.code;
    const id = c.subject?.reference?.split("/").pop();
    if (code && id) chronicOf.set(id, [...new Set([...(chronicOf.get(id) ?? []), code])]);
  }
  const lastOf = new Map();
  for (const e of encounters) {
    const id = e.subject?.reference?.split("/").pop();
    const d = e.period?.start ? clinicDay(e.period.start) : null;
    if (id && d && d < first && (!lastOf.get(id) || d > lastOf.get(id))) lastOf.set(id, d);
  }
  const year = Number(today.slice(0, 4));
  const existing = history
    .filter((p) => p.resourceType === "Patient")
    .map((p) => ({
      key: `e-${p.id}`,
      id: p.id,
      name: p.name,
      text: displayName(p),
      gender: p.gender,
      age: p.birthDate ? year - Number(p.birthDate.slice(0, 4)) : 40,
      chronic: chronicOf.get(p.id) ?? [],
      lastDay: lastOf.get(p.id) ?? null,
    }));
  const taken = register.map((p) => displayName(p)).filter(Boolean);
  const takenFirst = register
    .map((p) => (p.name?.[0]?.given?.[0] ?? "").split(/[\s-]/)[0])
    .filter(Boolean);
  const inUse = register.flatMap((p) =>
    (p.identifier ?? []).filter((i) => i.system === MRN_SYSTEM).map((i) => i.value),
  );

  // Plan once with placeholder numbers to learn how many new patients; the draw doesn't depend on
  // the numbers, so the second plan (with real MRNs from the counter) has the same visits.
  const args = { dates: open, sessions, today, existing, already, busyOn };
  const placeholders = Array.from({ length: 400 }, (_, i) => `SWC-P${String(i).padStart(4, "0")}`);
  const dry = planFill({ ...args, newMrns: placeholders, names: nameDealer(taken, takenFirst) });
  for (const d of dry.perDay) {
    log(
      `${d.date} ${weekdayOf(d.date)}: target ${d.target}, already ${d.already}` +
        (d.added
          ? ` → add ${d.added} visits${d.noShows ? ` + ${d.noShows} no-shows` : ""}`
          : " → nothing to add"),
    );
  }
  for (const d of closed.filter((x) => !open.includes(x))) {
    log(
      d < FILL_FROM
        ? `${d} ${weekdayOf(d)}: the original history; left as it is`
        : `${d} sun: the clinic didn't open; left as it is`,
    );
  }
  log(
    `${dry.newPatients} new patients, ${dry.plan.visits.length} visits${dryRun ? " (dry run)" : ""}`,
  );
  if (dryRun || !dry.plan.visits.length)
    return { perDay: dry.perDay, newPatients: dry.newPatients, written: 0 };

  const mrns = dry.newPatients ? await allocateMrns(dry.newPatients, inUse) : [];
  const real = planFill({ ...args, newMrns: mrns, names: nameDealer(taken, takenFirst) });
  if (real.plan.visits.length !== dry.plan.visits.length) {
    throw new Error("the fill plan changed between the two passes; nothing written");
  }
  const { patientUnits, visitUnits } = historyEntries(real.plan, {
    clinic,
    frontDesk,
    fee,
    tokenOffset,
  });
  const written = await commitUnits({ patientUnits, visitUnits, call });
  log(
    `filled: ${written} resources (${mrns.length ? `${mrns[0]}–${mrns[mrns.length - 1]}` : "no new MRNs"})`,
  );
  return { perDay: real.perDay, newPatients: real.newPatients, written };
}
