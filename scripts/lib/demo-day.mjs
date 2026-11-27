// A demo clinic morning (spec 02b; spec 12 0.2): the plan and the seeding, shared by
// seed-demo-day.mjs (by hand) and nightly.mjs (each night, at the demo clock's start). See
// seed-demo-day.mjs for what the morning looks like.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { clinicRefs } from "./clinic.mjs";
import { displayName, findCastPatient, loadCast, vitalSignObservations } from "./demo-cast.mjs";
import { dayBounds } from "./demo-day-clear.mjs";
import { TAG_SYSTEM, TOKEN_SYSTEM, fhir } from "./fhir.mjs";

const OFFSET_MIN = 330; // Asia/Kolkata, no DST
const MINUTE = 60_000;
const DEMO_TAG = { system: TAG_SYSTEM, code: "demo", display: "Phoenix demo data" };
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

const pad = (n) => String(n).padStart(2, "0");
function clinicIso(d) {
  const w = new Date(d.getTime() + OFFSET_MIN * MINUTE);
  return (
    `${w.getUTCFullYear()}-${pad(w.getUTCMonth() + 1)}-${pad(w.getUTCDate())}` +
    `T${pad(w.getUTCHours())}:${pad(w.getUTCMinutes())}:00+05:30`
  );
}
export const clinicDate = (d) => clinicIso(d).slice(0, 10);
const q = (s) => encodeURIComponent(s);

// Minutes relative to "now". Doctor sees one patient at a time; done visits take 8–15 min.
// [stage, who, type, arrived, triaged, called in, finished | start for booked]
// `who` is a cast MRN (reason = the cast's visitReason), [MRN, reason] for a local record made by
// seed-network-cast.mjs, or [photo file, reason] for Claudio Ponti (public/photos/manifest.json).
export const PLAN = [
  ["done", "SWC-0109", "WALKIN", -120, -112, -95, -85], // S. Nikhil Kumar
  ["done", "SWC-0102", "ROUTINE", -105, -96, -80, -68], // Aishwarya Nair
  ["done", "SWC-0108", "ROUTINE", -90, -82, -64, -56], // R. Karthikeyan
  ["with-doctor", "SWC-0103", "ROUTINE", -70, -55, -12], // Fathima Beevi
  ["ready", "SWC-0106", "WALKIN", -50, -38], // Meenakshi Ammal
  ["ready", "SWC-0104", "ROUTINE", -42, -30], // G. Subramania Iyer
  ["ready", "SWC-0107", "WALKIN", -35, -22], // P. Shruthi
  ["front-desk", "SWC-0110", "WALKIN", -15], // V. Joseph
  ["front-desk", "SWC-0101", "WALKIN", -6], // Aditya Varma
  ["booked", "SWC-0105", "ROUTINE", 30], // M. Maragatham
  ["booked", ["SWC-0901", "Thyroid report review"], "ROUTINE", 60], // Clarinda O'Connell (linked)
  ["booked", ["claudio-ponti.webp", "General check-up"], "ROUTINE", 90],
  ["no-show", ["SWC-0902", "Cut on left hand, needs dressing"], "ROUTINE", -60], // Ezekiel Walter
];

/** Stages whose patients are past the front desk, so today's vitals have been taken. */
const VITALS_TAKEN = new Set(["done", "with-doctor", "ready"]);

const TYPE_DISPLAY = {
  WALKIN: "A previously unscheduled walk-in visit",
  ROUTINE: "Routine appointment - default if not valued",
};

/**
 * Seeds `date`'s demo morning around `now` (arrivals over the ~2 hours before it, bookings after).
 * Does nothing when the day already has Phoenix appointments. With `dryRun`, resolves every
 * patient and writes nothing. Returns { date, created, existing, now }.
 */
export async function seedDemoDay(
  date,
  { now: givenNow = null, dryRun = false, log = console.log } = {},
) {
  const [start, end] = dayBounds(date);
  const existing = await fhir(
    "GET",
    `Appointment?date=ge${q(start)}&date=lt${q(end)}&identifier=${q(`${TOKEN_SYSTEM}|`)}&_summary=count`,
  );
  if (existing.body?.total) {
    log(`${date} already has ${existing.body.total} Phoenix appointments; nothing created.`);
    return { date, created: 0, existing: existing.body.total, now: null };
  }

  const today = clinicDate(new Date());
  const now = givenNow ?? (date === today ? new Date() : new Date(`${date}T11:30:00+05:30`));
  if (clinicDate(new Date(now.getTime() - 125 * MINUTE)) !== date) {
    throw new Error("too early in the clinic day for a 2-hour morning; pass a date instead");
  }
  const at = (min) => new Date(now.getTime() + min * MINUTE);
  const slot = (min) => {
    const d = at(min);
    d.setUTCMinutes(Math.floor(d.getUTCMinutes() / 15) * 15, 0, 0);
    return d;
  };
  // A later booking that falls outside opening hours moves to the next session's start.
  const SESSIONS = [
    [9 * 60, 13 * 60],
    [17 * 60, 20 * 60],
  ];
  const inSession = (d) => {
    const w = new Date(d.getTime() + OFFSET_MIN * MINUTE);
    const m = w.getUTCHours() * 60 + w.getUTCMinutes();
    const open = SESSIONS.find(([s, e]) => m >= s && m + 15 <= e);
    if (open) return d;
    const next = SESSIONS.find(([s]) => m < s);
    return next ? new Date(`${date}T${pad(next[0] / 60)}:00:00+05:30`) : d;
  };

  const manifest = JSON.parse(
    await readFile(path.join(root, "public/photos/manifest.json"), "utf8"),
  );
  const cast = await loadCast();
  const castByMrn = new Map(cast.patients.map((p) => [p.mrn, p]));
  const clinic = await clinicRefs();

  // Resolve every patient before writing anything, so a missing one stops the run cleanly.
  const plan = [];
  for (const [stage, who, type, ...mins] of PLAN) {
    if (typeof who === "string") {
      const entry = castByMrn.get(who);
      const patient = await findCastPatient(who);
      if (!entry || !patient) {
        throw new Error(`demo cast patient ${who} not found: run seed-demo-patients.mjs first`);
      }
      plan.push({ stage, type, mins, patient, reason: entry.visitReason, cast: entry });
    } else if (/^SWC-\d{4}$/.test(who[0])) {
      const [mrn, reason] = who;
      const patient = await findCastPatient(mrn);
      if (!patient) throw new Error(`${mrn} not found: run seed-network-cast.mjs first`);
      plan.push({ stage, type, mins, patient, reason, cast: null });
    } else {
      const [file, reason] = who;
      const m = manifest.find((x) => x.file === file);
      if (!m) throw new Error(`no manifest entry for ${file}`);
      const patient = (await fhir("GET", `Patient/${m.patientId}?_elements=name`)).body;
      plan.push({ stage, type, mins, patient, reason, cast: null });
    }
  }

  // Appointment start: arrival for walk-ins, the booked slot otherwise. Tokens follow start time.
  const visits = plan
    .map(({ stage, type, mins, ...rest }) => {
      const booked = stage === "booked" || stage === "no-show";
      const startAt =
        stage === "booked"
          ? inSession(slot(mins[0]))
          : booked || type === "ROUTINE"
            ? slot(mins[0])
            : at(mins[0]);
      return { stage, type, mins, startAt, ...rest };
    })
    .sort((a, b) => a.startAt - b.startAt);

  if (dryRun) {
    for (const v of visits) log(`would seed ${v.stage.padEnd(11)} ${displayName(v.patient)}`);
    log(
      `would seed ${date}: ${visits.length} visits (now = ${clinicIso(now).slice(11, 16)} clinic time)`,
    );
    return { date, created: 0, wouldCreate: visits.length, existing: 0, now };
  }

  let token = 0;
  for (const v of visits) {
    token += 1;
    const patientId = v.patient.id;
    const display = displayName(v.patient);
    const apptStatus =
      {
        done: "fulfilled",
        booked: "booked",
        "no-show": "noshow",
      }[v.stage] ?? "arrived";
    const appointment = {
      resourceType: "Appointment",
      meta: { tag: [DEMO_TAG] },
      identifier: [{ system: TOKEN_SYSTEM, value: `${date}/${token}` }],
      status: apptStatus,
      appointmentType: {
        coding: [
          {
            system: "http://terminology.hl7.org/CodeSystem/v2-0276",
            code: v.type,
            display: TYPE_DISPLAY[v.type],
          },
        ],
      },
      reasonCode: [{ text: v.reason }],
      start: clinicIso(v.startAt),
      end: clinicIso(new Date(v.startAt.getTime() + 15 * MINUTE)),
      minutesDuration: 15,
      created: clinicIso(at(Math.min(-130, v.mins[0] - 10))),
      participant: [
        {
          actor: { reference: `Patient/${patientId}`, display },
          required: "required",
          status: "accepted",
        },
        { actor: clinic.doctor, required: "required", status: "accepted" },
        { actor: clinic.location, required: "required", status: "accepted" },
      ],
    };
    const created = await fhir("POST", "Appointment", {
      body: appointment,
      headers: {
        prefer: "return=representation",
        "if-none-exist": `identifier=${TOKEN_SYSTEM}|${date}/${token}`,
      },
    });
    if (created.status !== 201) throw new Error(`token ${token} already taken on ${date}`);

    let encounterNote = "";
    if (!["booked", "no-show"].includes(v.stage)) {
      const steps = ["arrived", "triaged", "in-progress", "finished"].slice(0, v.mins.length);
      const history = steps.map((status, i) => ({
        status,
        period: {
          start: clinicIso(at(v.mins[i])),
          ...(i < steps.length - 1 ? { end: clinicIso(at(v.mins[i + 1])) } : {}),
        },
      }));
      const status = steps[steps.length - 1];
      const encounter = {
        resourceType: "Encounter",
        meta: { tag: [DEMO_TAG] },
        status,
        statusHistory: history,
        class: {
          system: "http://terminology.hl7.org/CodeSystem/v3-ActCode",
          code: "AMB",
          display: "ambulatory",
        },
        subject: { reference: `Patient/${patientId}`, display },
        appointment: [{ reference: `Appointment/${created.body.id}` }],
        participant: [{ individual: clinic.doctor }],
        serviceProvider: clinic.organization,
        location: [{ location: clinic.location }],
        period: {
          start: clinicIso(at(v.mins[0])),
          ...(status === "finished" ? { end: clinicIso(at(v.mins[3])) } : {}),
        },
      };
      const enc = await fhir("POST", "Encounter", {
        body: encounter,
        headers: { prefer: "return=representation" },
      });
      encounterNote = ` + Encounter ${status}`;

      const todays = v.cast && cast.todaysVitals?.[v.cast.mrn];
      if (VITALS_TAKEN.has(v.stage) && todays) {
        // Taken at the front desk, just before the patient was ready for the doctor.
        const set = vitalSignObservations({
          v: todays,
          heightCm: v.cast.heightCm,
          when: clinicIso(at(v.mins[1] - 2)),
          subject: { reference: `Patient/${patientId}`, display },
          encounter: { reference: `Encounter/${enc.body.id}` },
          meta: { tag: [DEMO_TAG] },
        });
        await Promise.all(set.map((o) => fhir("POST", "Observation", { body: o })));
        encounterNote += ` + ${set.length} vitals`;
      }
    }
    log(`token ${String(token).padStart(2)} ${v.stage.padEnd(11)} ${display}${encounterNote}`);
  }
  log(
    `seeded ${date}: ${visits.length} visits (now = ${clinicIso(now).slice(11, 16)} clinic time)`,
  );
  return { date, created: visits.length, existing: 0, now };
}
