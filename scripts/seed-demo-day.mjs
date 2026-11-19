#!/usr/bin/env node
// Creates a realistic clinic morning for the demo: the 10 seeded patients + Claudio Ponti
// (public/photos/manifest.json) as 3 done, 1 with doctor, 2 ready for doctor, 2 with front desk,
// 2 booked later today and 1 no-show, with arrivals and statusHistory over the past ~2 hours.
// Every resource it creates carries meta.tag https://phoenix-clinic.lovable.app/tag|demo.
//
//   set -a; source .env.local; set +a
//   node scripts/seed-demo-day.mjs [YYYY-MM-DD]          # default: today, clinic time
//   node scripts/seed-demo-day.mjs [YYYY-MM-DD] --clear  # delete that day's demo resources only
//
// It does nothing if the day already has Phoenix appointments. For today, "now" is the real
// time; for another day it is 11:30 clinic time.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { ID_SYSTEM, TAG_SYSTEM, TOKEN_SYSTEM, fhir, searchAll } from "./lib/fhir.mjs";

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
// [stage, patient file, reason, type, arrived, triaged, called in, finished | start for booked]
const PLAN = [
  ["done", "jody-monahan.webp", "BP review", "ROUTINE", -120, -112, -95, -85],
  ["done", "eliseo-nader.webp", "Sugar follow-up, fasting report", "WALKIN", -105, -96, -80, -68],
  ["done", "lindsay-zieme.webp", "Fever and sore throat for 2 days", "WALKIN", -90, -82, -64, -56],
  ["with-doctor", "rosario-ortiz.webp", "Knee pain, difficulty walking", "ROUTINE", -70, -55, -12],
  ["ready", "shalanda-treutel.webp", "Headache for 2 days", "WALKIN", -50, -38],
  ["ready", "cristobal-montero.webp", "Breathlessness on climbing stairs", "ROUTINE", -35, -22],
  ["front-desk", "ezekiel-walter.webp", "Cut on left hand, needs dressing", "WALKIN", -15],
  ["front-desk", "wilfredo-fritsch.webp", "Ankle sprain at football", "WALKIN", -6],
  ["booked", "clarinda-oconnell.webp", "Thyroid report review", "ROUTINE", 30],
  ["booked", "claudio-ponti.webp", "General check-up", "ROUTINE", 60],
  ["no-show", "eunice-fay.webp", "Skin rash on arms", "ROUTINE", -60],
];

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

async function clinicRefs() {
  const bundle = await fhir(
    "GET",
    `PractitionerRole?identifier=${q(`${ID_SYSTEM}|anu-darshini-doctor`)}` +
      "&_include=PractitionerRole:practitioner&_include=PractitionerRole:location" +
      "&_include=PractitionerRole:organization",
  );
  const find = (t) => bundle.body?.entry?.find((e) => e.resource.resourceType === t)?.resource;
  const [doc, loc, org] = [find("Practitioner"), find("Location"), find("Organization")];
  if (!doc || !loc || !org) throw new Error("clinic resources missing: run seed-clinic.mjs first");
  return {
    doctor: { reference: `Practitioner/${doc.id}`, display: "Dr. Anu Darshini" },
    location: { reference: `Location/${loc.id}`, display: "Swasthya Clinic OPD" },
    organization: { reference: `Organization/${org.id}`, display: "Swasthya Clinic" },
  };
}

const hasDemoTag = (r) => r.meta?.tag?.some((t) => t.system === TAG_SYSTEM && t.code === "demo");

async function clear(date) {
  const [start, end] = dayBounds(date);
  const tag = q(`${TAG_SYSTEM}|demo`);
  const appts = await searchAll(
    `Appointment?date=ge${q(start)}&date=lt${q(end)}&_tag=${tag}&_count=200`,
  );
  const encs = await searchAll(
    `Encounter?date=ge${q(start)}&date=lt${q(end)}&_tag=${tag}&_count=200`,
  );
  // Encounters first (they reference the Appointments). Re-check the tag on every resource.
  let deleted = 0;
  for (const r of [...encs, ...appts]) {
    if (!hasDemoTag(r)) continue;
    await fhir("DELETE", `${r.resourceType}/${r.id}`);
    deleted += 1;
  }
  console.log(
    `cleared ${date}: ${encs.length} encounters, ${appts.length} appointments (${deleted} deleted)`,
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
  const patientFor = (file) => {
    const entry = manifest.find((m) => m.file === file);
    if (!entry) throw new Error(`no manifest entry for ${file}`);
    return entry.patientId;
  };
  const clinic = await clinicRefs();

  // Appointment start: arrival for walk-ins, the booked slot otherwise. Tokens follow start time.
  const visits = PLAN.map(([stage, file, reason, type, ...mins]) => {
    const booked = stage === "booked" || stage === "no-show";
    const startAt =
      stage === "booked"
        ? inSession(slot(mins[0]))
        : booked || type === "ROUTINE"
          ? slot(mins[0])
          : at(mins[0]);
    return { stage, patientId: patientFor(file), reason, type, mins, startAt };
  }).sort((a, b) => a.startAt - b.startAt);

  let token = 0;
  for (const v of visits) {
    token += 1;
    const patient = await fhir("GET", `Patient/${v.patientId}?_elements=name`);
    const n = patient.body.name?.[0];
    const display = [...(n?.given ?? []), n?.family ?? ""].join(" ").trim();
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
          actor: { reference: `Patient/${v.patientId}`, display },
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
        subject: { reference: `Patient/${v.patientId}`, display },
        appointment: [{ reference: `Appointment/${created.body.id}` }],
        participant: [{ individual: clinic.doctor }],
        serviceProvider: clinic.organization,
        location: [{ location: clinic.location }],
        period: {
          start: clinicIso(at(v.mins[0])),
          ...(status === "finished" ? { end: clinicIso(at(v.mins[3])) } : {}),
        },
      };
      await fhir("POST", "Encounter", { body: encounter });
      encounterNote = ` + Encounter ${status}`;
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
