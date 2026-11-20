#!/usr/bin/env node
// Creates a realistic clinic morning for the demo from Swasthya Clinic's own patients (the demo
// cast, seeded by seed-demo-patients.mjs): 3 done, 1 with doctor, 3 ready for doctor, 2 with
// front desk and 1 booked later, plus two earlier-registered patients (public/photos/manifest.json)
// booked later and one Synthea no-show, with arrivals and statusHistory over the past ~2 hours.
// Each cast patient's reason is their `visitReason`; those past the front desk also get today's
// vital signs (`todaysVitals`) on today's Encounter, so the doctor sees today's numbers and trend.
// Every resource it creates carries meta.tag https://phoenix-clinic.lovable.app/tag|demo.
//
//   set -a; source .env.local; set +a
//   node scripts/seed-demo-day.mjs [YYYY-MM-DD]          # default: today, clinic time
//   node scripts/seed-demo-day.mjs [YYYY-MM-DD] --clear  # delete that day's demo visits and
//                                                        # everything that references them
//
// It does nothing if the day already has Phoenix appointments. For today, "now" is the real
// time; for another day it is 11:30 clinic time.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { clinicRefs } from "./lib/clinic.mjs";
import { displayName, findCastPatient, loadCast, vitalSignObservations } from "./lib/demo-cast.mjs";
import { TAG_SYSTEM, TOKEN_SYSTEM, fhir, searchAll } from "./lib/fhir.mjs";

const OFFSET_MIN = 330; // Asia/Kolkata, no DST
const MINUTE = 60_000;
const DEMO_TAG = { system: TAG_SYSTEM, code: "demo", display: "Phoenix demo data" };
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const pad = (n) => String(n).padStart(2, "0");
function clinicIso(d) {
  const w = new Date(d.getTime() + OFFSET_MIN * MINUTE);
  return (
    `${w.getUTCFullYear()}-${pad(w.getUTCMonth() + 1)}-${pad(w.getUTCDate())}` +
    `T${pad(w.getUTCHours())}:${pad(w.getUTCMinutes())}:00+05:30`
  );
}
const clinicDate = (d) => clinicIso(d).slice(0, 10);
const nextDay = (date) => {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
};
const dayBounds = (date) => [`${date}T00:00:00+05:30`, `${nextDay(date)}T00:00:00+05:30`];
const q = (s) => encodeURIComponent(s);

// Minutes relative to "now". Doctor sees one patient at a time; done visits take 8–15 min.
// [stage, who, type, arrived, triaged, called in, finished | start for booked]
// `who` is a cast MRN (reason = the cast's visitReason) or [photo file, reason] for a patient
// registered earlier (Synthea / Claudio Ponti, found through public/photos/manifest.json).
const PLAN = [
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
  ["booked", ["clarinda-oconnell.webp", "Thyroid report review"], "ROUTINE", 60],
  ["booked", ["claudio-ponti.webp", "General check-up"], "ROUTINE", 90],
  ["no-show", ["ezekiel-walter.webp", "Cut on left hand, needs dressing"], "ROUTINE", -60],
];

/** Stages whose patients are past the front desk, so today's vitals have been taken. */
const VITALS_TAKEN = new Set(["done", "with-doctor", "ready"]);

const TYPE_DISPLAY = {
  WALKIN: "A previously unscheduled walk-in visit",
  ROUTINE: "Routine appointment - default if not valued",
};

function parseArgs() {
  const args = process.argv.slice(2);
  const clear = args.includes("--clear");
  const date = args.find((a) => /^\d{4}-\d{2}-\d{2}$/.test(a)) ?? clinicDate(new Date());
  const unknown = args.filter((a) => a !== "--clear" && a !== date);
  if (unknown.length) throw new Error(`unknown argument ${unknown[0]}`);
  return { date, clear };
}

const hasDemoTag = (r) => r.meta?.tag?.some((t) => t.system === TAG_SYSTEM && t.code === "demo");
const INVOICE_ENCOUNTER_URL =
  "https://phoenix-clinic.lovable.app/StructureDefinition/invoice-encounter";
const CHUNK = 20;

const chunks = (ids) => {
  const out = [];
  for (let i = 0; i < ids.length; i += CHUNK) out.push(ids.slice(i, i + CHUNK));
  return out;
};
/** Every resource of `type` whose `param` points at one of `refs` ("Encounter/<id>", …). */
async function referencing(type, param, refs) {
  const out = [];
  for (const part of chunks(refs)) {
    out.push(...(await searchAll(`${type}?${param}=${q(part.join(","))}&_count=200`)));
  }
  return out;
}
const refId = (ref) => ref?.reference?.split("/").pop();

/**
 * Deletes a demo day: the day's demo-tagged Appointments and Encounters, and everything that
 * references them, tagged or not — the Encounters the app created at check-in, the vitals,
 * visit notes, diagnoses, investigations, medicines and Invoices the app wrote on them, and the follow-up
 * Appointments the doctor asked for (with any visit made from a follow-up, the same way).
 * Children are deleted before what they point at. Nothing that isn't linked to one of the day's
 * demo-tagged visits is found, so nothing else is touched. Patients are never deleted.
 */
async function clear(date) {
  const [start, end] = dayBounds(date);
  const tag = q(`${TAG_SYSTEM}|demo`);
  const startAppts = (
    await searchAll(`Appointment?date=ge${q(start)}&date=lt${q(end)}&_tag=${tag}&_count=200`)
  ).filter(hasDemoTag);
  const startEncs = (
    await searchAll(`Encounter?date=ge${q(start)}&date=lt${q(end)}&_tag=${tag}&_count=200`)
  ).filter(hasDemoTag);

  // Walk outwards from the demo visits: Appointment → its Encounters → follow-ups → theirs.
  const appts = new Map(startAppts.map((a) => [a.id, a]));
  const encs = new Map(startEncs.map((e) => [e.id, e]));
  let newAppts = [...appts.keys()];
  let newEncs = [...encs.keys()];
  while (newAppts.length || newEncs.length) {
    const foundEncs = newAppts.length
      ? await referencing(
          "Encounter",
          "appointment",
          newAppts.map((id) => `Appointment/${id}`),
        )
      : [];
    newAppts = [];
    for (const e of foundEncs) {
      if (!encs.has(e.id)) {
        encs.set(e.id, e);
        newEncs.push(e.id);
      }
    }
    const followUps = newEncs.length
      ? await referencing(
          "Appointment",
          "supporting-info",
          newEncs.map((id) => `Encounter/${id}`),
        )
      : [];
    newEncs = [];
    for (const a of followUps) {
      if (!appts.has(a.id)) {
        appts.set(a.id, a);
        newAppts.push(a.id);
      }
    }
  }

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
  // A follow-up Appointment points at the Encounter that asked for it: delete Appointments that
  // point at an Encounter (follow-ups) before Encounters, and the rest after.
  const followUpAppts = [...appts.values()].filter((a) => a.supportingInformation?.length);
  const visitAppts = [...appts.values()].filter((a) => !a.supportingInformation?.length);
  // An Encounter made from a follow-up points at that follow-up: delete those Encounters first.
  const followUpIds = new Set(followUpAppts.map((a) => a.id));
  const fromFollowUp = [...encs.values()].filter((e) =>
    e.appointment?.some((r) => followUpIds.has(refId(r))),
  );
  const otherEncs = [...encs.values()].filter((e) => !fromFollowUp.includes(e));
  const order = [
    ...invoices,
    ...derivedFirst,
    ...docs,
    ...orders,
    ...conds,
    ...meds,
    ...fromFollowUp,
    ...followUpAppts,
    ...otherEncs,
    ...visitAppts,
  ];
  for (const r of order) await fhir("DELETE", `${r.resourceType}/${r.id}`);
  const count = (type) => order.filter((r) => r.resourceType === type).length;
  console.log(
    `cleared ${date}: ${count("Appointment")} appointments (${followUpAppts.length} follow-ups), ` +
      `${count("Encounter")} encounters, ${count("Observation")} observations, ` +
      `${count("DocumentReference")} notes, ${count("Condition")} conditions, ` +
      `${count("ServiceRequest")} service requests, ` +
      `${count("MedicationRequest")} medication requests, ${count("Invoice")} invoices ` +
      `(${order.length} deleted)`,
  );
}

async function seed(date) {
  const [start, end] = dayBounds(date);
  const existing = await fhir(
    "GET",
    `Appointment?date=ge${q(start)}&date=lt${q(end)}&identifier=${q(`${TOKEN_SYSTEM}|`)}&_summary=count`,
  );
  if (existing.body?.total) {
    console.log(
      `${date} already has ${existing.body.total} Phoenix appointments; nothing created.`,
    );
    return;
  }

  const today = clinicDate(new Date());
  const now = date === today ? new Date() : new Date(`${date}T11:30:00+05:30`);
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
    console.log(
      `token ${String(token).padStart(2)} ${v.stage.padEnd(11)} ${display}${encounterNote}`,
    );
  }
  console.log(
    `seeded ${date}: ${visits.length} visits (now = ${clinicIso(now).slice(11, 16)} clinic time)`,
  );
}

async function main() {
  const { date, clear: wantClear } = parseArgs();
  if (wantClear) await clear(date);
  else await seed(date);
}

main().catch((error) => {
  console.error(`seed-demo-day failed: ${error.message}`);
  process.exit(1);
});
