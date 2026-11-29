#!/usr/bin/env node
// Puts the shared tenant in the state the help-video flows need (spec 11, Data). Prints every
// action. Node built-ins only.
//
//   set -a; source .env.local; set +a
//   node scripts/video/prepare.mjs --dry-run           # list everything, change nothing
//   node scripts/video/prepare.mjs                      # leftovers, re-seed today, check
//   node scripts/video/prepare.mjs --clear-old-days     # also clear the old demo days (one-time,
//                                                       # only after Bala has seen the dry run)
//   node scripts/video/prepare.mjs --check              # only the preconditions
//
// 1. Old demo days: every date other than today with demo-tagged Appointments, each shown with
//    `seed-demo-day.mjs <date> --clear --dry-run`. Cleared only with --clear-old-days.
// 2. Leftovers from Claudio's 25 Nov test, by exact id: his local Eliseo, the Consent, the
//    AuditEvents about them and his walk-in Appointment/Encounter. Never the Synthea Eliseo.
// 3. Today: the signature Provenances and AuditEvents on today's demo visits (which --clear
//    doesn't delete), then `seed-demo-day.mjs --clear`, then `seed-demo-day.mjs`.
// 4. Preconditions for the flows; stops with a clear message if any fails.
import { spawn } from "node:child_process";
import path from "node:path";

import { MRN_SYSTEM } from "../lib/demo-cast.mjs";
import { clinicDateOf, dayBounds, planClear } from "../lib/demo-day-clear.mjs";
import { TAG_SYSTEM, fhir, scrub, searchAll } from "../lib/fhir.mjs";
import {
  ABHA_SYSTEM,
  auditTrailFor,
  clinicToday,
  deleteAll,
  line,
  networkIds,
  planPatientRemoval,
  repoRoot,
} from "./lib/tenant.mjs";

// Claudio's test on 25 Nov (spec 11, Data 2). The Synthea Eliseo is 2c167999-…; never touched.
const CLAUDIO_LEFTOVERS = {
  patientId: "f3760c56-f217-4866-8f48-626193d81b69",
  consentId: "e9cd4fd6-8528-407e-b07e-af9bfda0ac59",
  allowedDates: ["2026-11-25"],
};

const q = (s) => encodeURIComponent(s);
const args = process.argv.slice(2);
const DRY = args.includes("--dry-run");
const CLEAR_OLD = args.includes("--clear-old-days");
const CHECK_ONLY = args.includes("--check");
const unknown = args.filter((a) => !["--dry-run", "--clear-old-days", "--check"].includes(a));
if (unknown.length) {
  console.error(`unknown argument ${unknown[0]}`);
  process.exit(2);
}
if (DRY && CLEAR_OLD) {
  console.error("--clear-old-days changes the tenant; run it without --dry-run");
  process.exit(2);
}

const today = clinicToday();

function seedDemoDay(argv) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [path.join(repoRoot, "scripts/seed-demo-day.mjs"), ...argv],
      {
        stdio: ["ignore", "inherit", "inherit"],
        env: process.env,
      },
    );
    child.on("exit", (code) =>
      code === 0 ? resolve() : reject(new Error(`seed-demo-day ${argv.join(" ")} exited ${code}`)),
    );
  });
}

// ---------------------------------------------------------------------------------------------

async function oldDemoDays() {
  const tag = q(`${TAG_SYSTEM}|demo`);
  const appts = await searchAll(`Appointment?_tag=${tag}&_elements=start&_count=1000`, 20, {
    "cache-control": "no-cache",
  });
  const days = new Map();
  for (const a of appts) {
    const d = clinicDateOf(a.start);
    if (d) days.set(d, (days.get(d) ?? 0) + 1);
  }
  return [...days.entries()].filter(([d]) => d !== today).sort();
}

async function stepOldDays() {
  console.log(`\n== 1. Old demo days (recording day ${today} excluded)`);
  const days = await oldDemoDays();
  if (!days.length) {
    console.log("none");
    return;
  }
  for (const [d, n] of days)
    console.log(`  ${d}: ${n} demo-tagged appointments (incl. follow-ups)`);
  for (const [d] of days) {
    console.log(`\n-- seed-demo-day.mjs ${d} --clear --dry-run`);
    const { problems, order } = await planClear(d, searchAll);
    const trail = await auditTrailFor(order);
    if (trail.length) {
      console.log(`  plus ${trail.length} Provenance/AuditEvents on those visits (deleted first):`);
      for (const r of trail) console.log(`  ${line(r)}`);
    }
    await seedDemoDay([d, "--clear", "--dry-run"]).catch((e) => console.log(`  ${e.message}`));
    if (CLEAR_OLD && !problems.length) {
      if (trail.length) await deleteAll(trail);
      await seedDemoDay([d, "--clear"]);
    }
  }
  if (!CLEAR_OLD) console.log("\n(old days not cleared: pass --clear-old-days once Bala agrees)");
}

async function stepLeftovers() {
  console.log("\n== 2. Leftovers from Claudio's 25 Nov test (exact ids)");
  const { found, problems } = await planPatientRemoval(CLAUDIO_LEFTOVERS);
  if (!found.length) {
    console.log("none left");
    return;
  }
  for (const r of found) console.log(`  ${line(r)}`);
  if (problems.length) {
    console.error("refusing, nothing deleted:");
    for (const p of problems) console.error(`  ${p}`);
    if (DRY) return;
    process.exit(1);
  }
  if (DRY) console.log(`would delete ${found.length}`);
  else await deleteAll(found);
}

async function stepToday() {
  console.log(`\n== 3. Recording day ${today}`);
  const { problems, order } = await planClear(today, searchAll);
  const trail = await auditTrailFor(order);
  if (trail.length) {
    console.log(`Provenance/AuditEvents on today's demo visits (--clear doesn't delete these):`);
    for (const r of trail) console.log(`  ${line(r)}`);
  }
  console.log(`-- seed-demo-day.mjs ${today} --clear --dry-run`);
  await seedDemoDay([today, "--clear", "--dry-run"]);
  if (problems.length) throw new Error(`today's clear refuses (see above)`);
  if (DRY) {
    console.log(`would then delete those, clear ${today} and seed it fresh`);
    return;
  }
  if (trail.length) await deleteAll(trail);
  await seedDemoDay([today, "--clear"]);

  // Anything else holding one of today's tokens (an app-made visit) would stop the seed.
  const [start, end] = dayBounds(today);
  const rest = await searchAll(`Appointment?date=ge${q(start)}&date=lt${q(end)}&_count=200`, 5, {
    "cache-control": "no-cache",
  });
  const tokened = rest.filter((a) =>
    a.identifier?.some((i) => i.system === "https://phoenix-clinic.lovable.app/token"),
  );
  if (tokened.length) {
    for (const a of tokened) console.error(`  ${line(a)}`);
    throw new Error("today still has app-made visits: run cleanup.mjs for the last run first");
  }
  // The same fixed scene as the nightly job: "now" is DEMO_CLOCK_START (default 11:00) clinic time,
  // which is what the dev server's demo clock shows when the recorder signs in (spec 13 Part 2).
  await seedDemoDay([today, "--at", demoClockStart()]);
}

function demoClockStart() {
  const raw = (process.env.DEMO_CLOCK_START ?? "").trim() || "11:00";
  const m = /^(\d{1,2}):(\d{2})$/.exec(raw);
  if (!m) throw new Error(`DEMO_CLOCK_START "${raw}"`);
  return `${m[1].padStart(2, "0")}:${m[2]}`;
}

// ---------------------------------------------------------------------------------------------
// 4. Preconditions

async function castPatient(mrn) {
  const { body } = await fhir("GET", `Patient?identifier=${q(`${MRN_SYSTEM}|${mrn}`)}`);
  return body?.entry?.[0]?.resource ?? null;
}

async function todaysVisit(patientId) {
  const [start, end] = dayBounds(today);
  const appts = await searchAll(
    `Appointment?patient=Patient/${patientId}&date=ge${q(start)}&date=lt${q(end)}&_count=20`,
    2,
    { "cache-control": "no-cache" },
  );
  const appt = appts.find((a) => clinicDateOf(a.start) === today) ?? null;
  const encs = appt
    ? await searchAll(`Encounter?appointment=Appointment/${appt.id}`, 1, {
        "cache-control": "no-cache",
      })
    : [];
  return { appt, enc: encs[0] ?? null };
}

const obsValue = (o) =>
  o.valueQuantity?.value ??
  (o.component ?? []).map((c) => c.valueQuantity?.value).join("/") ??
  null;
const obsCode = (o) => o.code?.coding?.find((c) => c.system === "http://loinc.org")?.code;
const obsTime = (o) =>
  Date.parse(o.effectiveDateTime ?? o.effectivePeriod?.start ?? o.issued ?? "");

async function checkPreconditions() {
  console.log("\n== 4. Preconditions");
  const failures = [];
  const ok = (msg) => console.log(`  ok   ${msg}`);
  const fail = (msg) => {
    console.log(`  FAIL ${msg}`);
    failures.push(msg);
  };

  // Fathima Beevi with the doctor, with changes against her last visit.
  const fathima = await castPatient("SWC-0103");
  if (!fathima) fail("Fathima Beevi (SWC-0103) not found");
  else {
    const { enc } = await todaysVisit(fathima.id);
    if (enc?.status === "in-progress") ok("Fathima Beevi is with the doctor");
    else fail(`Fathima Beevi is not with the doctor (today's visit: ${enc?.status ?? "none"})`);

    const vitals = await searchAll(
      `Observation?subject=Patient/${fathima.id}&category=vital-signs&_count=500`,
      5,
      { "cache-control": "no-cache" },
    );
    const todays = vitals.filter((o) => clinicDateOf(o.effectiveDateTime) === today);
    const earlier = vitals.filter((o) => {
      const d = clinicDateOf(o.effectiveDateTime);
      return d && d < today;
    });
    const lastDay = earlier
      .map((o) => clinicDateOf(o.effectiveDateTime))
      .sort()
      .pop();
    const last = earlier.filter((o) => clinicDateOf(o.effectiveDateTime) === lastDay);
    const changed = todays.filter((t) => {
      const prev = last.find((o) => obsCode(o) === obsCode(t));
      return prev && String(obsValue(prev)) !== String(obsValue(t));
    });
    if (todays.length && lastDay && changed.length) {
      ok(
        `her vitals differ from her last visit (${lastDay}) in ${changed.length} of ${todays.length}`,
      );
    } else {
      fail(
        `her vitals don't change against her last visit (today ${todays.length}, last visit ${lastDay ?? "none"}, changed ${changed.length})`,
      );
    }

    const a1c = (
      await searchAll(
        `Observation?subject=Patient/${fathima.id}&code=${q("http://loinc.org|4548-4,http://loinc.org|17856-6")}&_count=200`,
        2,
        { "cache-control": "no-cache" },
      )
    )
      .filter((o) => o.valueQuantity?.value != null)
      .sort((a, b) => obsTime(a) - obsTime(b));
    const vals = a1c.map((o) => o.valueQuantity.value);
    const rising = vals.length >= 2 && vals[vals.length - 1] > vals[vals.length - 2];
    if (rising) ok(`HbA1c trend has ${vals.length} points, rising (${vals.slice(-3).join(" → ")})`);
    else fail(`HbA1c trend not rising with ≥ 2 points (${vals.join(", ") || "none"})`);
    // R2: last three each higher; R1: no HbA1c in 6 months (she has diabetes).
    const r2 = vals.length >= 3 && vals.at(-3) < vals.at(-2) && vals.at(-2) < vals.at(-1);
    const lastAt = a1c.length ? obsTime(a1c.at(-1)) : 0;
    const r1 = !a1c.length || Date.now() - lastAt > 182 * 86_400_000;
    if (r1 || r2)
      ok(
        `a reminder suggests HbA1c (${[r1 && "R1 due", r2 && "R2 rising"].filter(Boolean).join(", ")}; the recorder also checks the page)`,
      );
    else fail("no HbA1c reminder would fire (last HbA1c recent and not rising three times)");
  }

  for (const [mrn, name] of [
    ["SWC-0110", "V. Joseph"],
    ["SWC-0101", "Aditya Varma"],
  ]) {
    const p = await castPatient(mrn);
    const v = p ? await todaysVisit(p.id) : {};
    if (v.enc?.status === "arrived") ok(`${name} is waiting for vitals`);
    else fail(`${name} is not waiting for vitals (${v.enc?.status ?? "no visit"})`);
  }
  {
    const p = await castPatient("SWC-0105");
    const v = p ? await todaysVisit(p.id) : {};
    if (v.appt?.status === "booked" && !v.enc) ok("M. Maragatham is booked");
    else fail(`M. Maragatham is not booked (${v.appt?.status ?? "no appointment"})`);
  }
  {
    const { body } = await fhir(
      "GET",
      "Appointment?status=proposed&appointment-type=FOLLOWUP&_summary=count",
      { headers: { "cache-control": "no-cache" } },
    );
    if (body?.total >= 1) ok(`${body.total} follow-ups to call`);
    else fail("no follow-up to call");
  }
  {
    const network = await networkIds();
    const found = (
      await searchAll(`Patient?identifier=${q(`${ABHA_SYSTEM}|eliseo.nader@sbx`)}`, 2, {
        "cache-control": "no-cache",
      })
    ).filter((p) => !network.has(p.id));
    if (!found.length) ok("no local patient has ABHA eliseo.nader@sbx");
    else fail(`local patient(s) with ABHA eliseo.nader@sbx: ${found.map((p) => p.id).join(", ")}`);
  }
  return failures;
}

async function main() {
  console.log(`prepare ${DRY ? "(dry run: nothing changes)" : ""} — recording day ${today}`);
  if (!CHECK_ONLY) {
    await stepOldDays();
    await stepLeftovers();
    await stepToday();
  }
  if (DRY && !CHECK_ONLY) {
    console.log("\n(preconditions are checked after seeding; run --check to see them now)");
    return;
  }
  const failures = await checkPreconditions();
  if (failures.length) {
    console.error(`\nnot ready to record: ${failures.length} precondition(s) failed`);
    process.exit(1);
  }
  console.log("\nready to record");
}

main().catch((e) => {
  console.error(`prepare failed: ${scrub(e.message)}`);
  process.exit(1);
});
