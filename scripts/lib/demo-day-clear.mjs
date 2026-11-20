// What `seed-demo-day.mjs <date> --clear` deletes, worked out without deleting anything.
//
// A demo day is its demo-tagged Appointments whose start falls on that clinic day. Everything
// else is reached through references from them: Appointment → its Encounters
// (Encounter?appointment=) → the follow-up Appointments those Encounters booked
// (Appointment?supporting-info=) → the resources written on the Encounters.
//
// Encounters are never selected with `Encounter?date=…`. On Encounter, `date` matches
// period OVERLAP, and an unfinished Encounter (no period.end) overlaps every later day, so a
// date search for 25 Nov also returns 20 Nov's visits still in progress. That is how clearing
// 25 Nov deleted six of 20 Nov's Encounters (stage 7b).
//
// Before anything is deleted, planClear checks that every Appointment is dated the target day
// or is a follow-up booked by one of that day's visits (and not yet checked in), and that every
// Encounter belongs to one of the day's Appointments. Any other resource makes the whole plan
// refuse.

import { TAG_SYSTEM, TOKEN_SYSTEM } from "./fhir.mjs";

export const INVOICE_ENCOUNTER_URL =
  "https://phoenix-clinic.lovable.app/StructureDefinition/invoice-encounter";

const OFFSET_MIN = 330; // Asia/Kolkata, no DST
const CHUNK = 20;
const q = (s) => encodeURIComponent(s);
const pad = (n) => String(n).padStart(2, "0");

/** The clinic (IST) calendar date of a FHIR instant or dateTime, or null. */
export function clinicDateOf(value) {
  if (!value) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const t = Date.parse(value);
  if (Number.isNaN(t)) return null;
  const w = new Date(t + OFFSET_MIN * 60_000);
  return `${w.getUTCFullYear()}-${pad(w.getUTCMonth() + 1)}-${pad(w.getUTCDate())}`;
}

const nextDay = (date) => {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
};
export const dayBounds = (date) => [`${date}T00:00:00+05:30`, `${nextDay(date)}T00:00:00+05:30`];

export const hasDemoTag = (r) =>
  r.meta?.tag?.some((t) => t.system === TAG_SYSTEM && t.code === "demo") ?? false;
const refId = (ref) => ref?.reference?.split("/").pop();
const token = (a) => a.identifier?.find((i) => i.system === TOKEN_SYSTEM)?.value;

/** The date that best describes when a resource happened, for the dry-run listing. */
export function resourceDate(r) {
  switch (r.resourceType) {
    case "Appointment":
      return r.start;
    case "Encounter":
      return r.period?.start;
    case "Observation":
      return r.effectiveDateTime ?? r.effectivePeriod?.start ?? r.issued;
    case "MedicationRequest":
    case "ServiceRequest":
      return r.authoredOn;
    case "Condition":
      return r.recordedDate ?? r.onsetDateTime;
    case "DocumentReference":
    case "Invoice":
      return r.date;
    default:
      return r.meta?.lastUpdated;
  }
}

/**
 * Plans the clear of one demo day. `search(path)` returns every resource of a FHIR search path
 * (relative to the base, e.g. "Encounter?appointment=Appointment/1"); scripts pass searchAll.
 * Returns { date, problems, order }: `order` is every resource to delete, children before what
 * they point at; when `problems` is not empty nothing may be deleted.
 */
export async function planClear(date, search) {
  const [start, end] = dayBounds(date);
  const tag = q(`${TAG_SYSTEM}|demo`);
  const referencing = async (type, param, refs) => {
    const out = [];
    for (let i = 0; i < refs.length; i += CHUNK) {
      const part = refs.slice(i, i + CHUNK).join(",");
      out.push(...(await search(`${type}?${param}=${q(part)}&_count=200`)));
    }
    return out;
  };

  // Appointment `date` is Appointment.start (one instant), but check the date ourselves too.
  const dayAppts = (
    await search(`Appointment?date=ge${q(start)}&date=lt${q(end)}&_tag=${tag}&_count=200`)
  ).filter((a) => hasDemoTag(a) && clinicDateOf(a.start) === date);

  // Walk outwards from the day's Appointments: Appointment → its Encounters → follow-ups → theirs.
  const appts = new Map(dayAppts.map((a) => [a.id, a]));
  const encs = new Map();
  let newAppts = [...appts.keys()];
  while (newAppts.length) {
    const foundEncs = await referencing(
      "Encounter",
      "appointment",
      newAppts.map((id) => `Appointment/${id}`),
    );
    const newEncs = [];
    for (const e of foundEncs) {
      if (!encs.has(e.id)) {
        encs.set(e.id, e);
        newEncs.push(e.id);
      }
    }
    newAppts = [];
    const followUps = newEncs.length
      ? await referencing(
          "Appointment",
          "supporting-info",
          newEncs.map((id) => `Encounter/${id}`),
        )
      : [];
    for (const a of followUps) {
      if (!appts.has(a.id)) {
        appts.set(a.id, a);
        newAppts.push(a.id);
      }
    }
  }

  const problems = checkDay(date, appts, encs);

  const encRefs = [...encs.keys()].map((id) => `Encounter/${id}`);
  const [obs, docs, conds, meds, orders] = await Promise.all([
    referencing("Observation", "encounter", encRefs),
    referencing("DocumentReference", "encounter", encRefs),
    referencing("Condition", "encounter", encRefs),
    referencing("MedicationRequest", "encounter", encRefs),
    referencing("ServiceRequest", "encounter", encRefs),
  ]);
  // Invoices link to the Encounter by extension (no search parameter): look at the patients'.
  const patientRefs = [
    ...new Set(
      [...encs.values()].map((e) => e.subject?.reference).filter((r) => r?.startsWith("Patient/")),
    ),
  ];
  const encIds = new Set(encs.keys());
  const invoices = (await referencing("Invoice", "subject", patientRefs)).filter((inv) =>
    inv.extension?.some(
      (x) => x.url === INVOICE_ENCOUNTER_URL && encIds.has(refId(x.valueReference)),
    ),
  );

  // Children first. A BMI cites height and weight (derivedFrom), so derived ones go first.
  const derivedFirst = [...obs].sort((a, b) => (b.derivedFrom ? 1 : 0) - (a.derivedFrom ? 1 : 0));
  // A follow-up Appointment points at the Encounter that booked it: delete follow-ups before
  // Encounters, and the day's own Appointments (which Encounters point at) after.
  const followUpAppts = [...appts.values()].filter((a) => a.supportingInformation?.length);
  const visitAppts = [...appts.values()].filter((a) => !a.supportingInformation?.length);
  const order = [
    ...invoices,
    ...derivedFirst,
    ...docs,
    ...orders,
    ...conds,
    ...meds,
    ...followUpAppts,
    ...encs.values(),
    ...visitAppts,
  ];
  return { date, problems, order };
}

/**
 * Every reason the walk reached something that is not the target day's: an Appointment dated
 * another day that isn't a follow-up booked by one of the day's visits, a follow-up that has been
 * checked in (a visit on another day), or an Encounter not made from one of the day's Appointments.
 */
export function checkDay(date, appts, encs) {
  const problems = [];
  const dayApptIds = new Set(
    [...appts.values()].filter((a) => clinicDateOf(a.start) === date).map((a) => a.id),
  );
  const dayEncIds = new Set(
    [...encs.values()]
      .filter((e) => e.appointment?.some((r) => dayApptIds.has(refId(r))))
      .map((e) => e.id),
  );
  for (const a of appts.values()) {
    if (dayApptIds.has(a.id)) continue;
    const bookedBy = a.supportingInformation?.find((r) => dayEncIds.has(refId(r)));
    if (!bookedBy) {
      problems.push(
        `Appointment/${a.id} (${token(a) ?? "no token"}) is dated ${clinicDateOf(a.start)}, ` +
          `not ${date}`,
      );
    }
  }
  for (const e of encs.values()) {
    if (dayEncIds.has(e.id)) continue;
    const appt = appts.get(refId(e.appointment?.[0]));
    problems.push(
      `Encounter/${e.id} (started ${clinicDateOf(e.period?.start)}) belongs to ` +
        (appt
          ? `Appointment/${appt.id} dated ${clinicDateOf(appt.start)}` +
            (appt.supportingInformation?.length ? " (a follow-up already checked in)" : "")
          : "no Appointment of this day") +
        `, not ${date}`,
    );
  }
  return problems;
}

/** One line per resource for --dry-run: type/id, its date and, for Appointments, the token. */
export function describe(r) {
  const extra =
    r.resourceType === "Appointment"
      ? ` ${token(r) ?? ""}${r.supportingInformation?.length ? " follow-up" : ""} ${r.status}`
      : r.resourceType === "Encounter"
        ? ` ${r.status}`
        : "";
  return `${`${r.resourceType}/${r.id}`.padEnd(56)} ${resourceDate(r) ?? "-"}${extra}`;
}
