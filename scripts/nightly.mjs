#!/usr/bin/env node
// The nightly job (spec 12 0.2, D-049 / D-050). Run by cron on CT110 as `dev` at 00:05 IST, with
// an hourly `--if-needed` retry. In order:
//   1. remove the demo scene of each past day up to 7 back (spec 13: the cast mustn't gain an
//      identical visit every day); then close yesterday (and any open day up to 7 back) —
//      judges' own visits: no-shows, open visits finished at
//      the close of their session, checkouts paid the way the desk records them — those days
//      become history in Practice; then top each closed day up to a history-like volume
//      (spec 12 C-1: same generator as the history, deterministic per date, idempotent);
//   2. free the demo ABHAs: every local patient holding one (except SWC-0901/0902) loses its
//      ABHA and link, and its consents end now — the patient stays;
//   3. restore the story: the cast (SWC-01xx), SWC-0901/0902 and Claudio Ponti get back their
//      seeded name, sex, birth date, mobile, address and photo; Clarinda's consent is put back
//      in force if it was withdrawn or ends within 7 days;
//   4. seed today's demo morning at DEMO_CLOCK_START (default 11:00) — seed-demo-day's plan;
//   5. write the status line.
// Idempotent: a second run on the same date changes nothing. Every write is a PUT with If-Match
// or a create. Logs to ~/phoenix-nightly/YYYY-MM-DD.log (NIGHTLY_DIR overrides the folder).
//
//   set -a; source .env.local; set +a
//   node scripts/nightly.mjs --dry-run      # what it would do, writes nothing
//   node scripts/nightly.mjs                # the whole run, for today (clinic date)
//   node scripts/nightly.mjs --if-needed    # only when today hasn't been seeded yet
//   node scripts/nightly.mjs --status       # one line: "2026-12-03 seeded 00:05, 13 visits, …"
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { clinicRefs } from "./lib/clinic.mjs";
import { sensitiveCodes, toClinicIso } from "./lib/consent.mjs";
import { castPatientResource, loadCast } from "./lib/demo-cast.mjs";
import { seedDemoDay } from "./lib/demo-day.mjs";
import { removeDemoDay } from "./lib/demo-day-remove.mjs";
import { addDays } from "./lib/demo-history.mjs";
import { fillDates, fillHistory } from "./lib/history-fill.mjs";
import { ID_SYSTEM, fhir, scrub } from "./lib/fhir.mjs";
import {
  CLAUDIO_PONTI,
  LOCAL_CAST,
  localPatient,
  seedConsentIdentifier,
  seedConsentInForce,
  seedConsentResources,
} from "./lib/network-cast.mjs";
import {
  ABHA_SYSTEM,
  JUDGE_ABHAS,
  KEEP_LINKED_MRNS,
  MRN_SYSTEM,
  abhaOf,
  closeVisit,
  freeAbhaEntries,
  mrnOf,
  paymentSettings,
  restorePatient,
  sessionsOn,
  statusLine,
} from "./lib/nightly.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIR = process.env.NIGHTLY_DIR || path.join(os.homedir(), "phoenix-nightly");
const STATUS_FILE = path.join(DIR, "status.json");
/** Claudio Ponti's record as it stood before judging; the nightly restores his story from it. */
const CLAUDIO_STORY_VERSION = "5";
const CLOSE_DAYS_BACK = 7;
const CONSENT_MARGIN_MS = 7 * 24 * 3600_000;
const q = encodeURIComponent;

const args = process.argv.slice(2);
const KNOWN = ["--dry-run", "--if-needed", "--status"];
const dryRun = args.includes("--dry-run");
const unknown = args.filter((a) => !KNOWN.includes(a));
if (unknown.length) {
  console.error(`unknown argument ${unknown[0]}`);
  process.exit(2);
}

const realNow = new Date();
const today = toClinicIso(realNow).slice(0, 10);
const clock = (d) => toClinicIso(d).slice(11, 16);

async function log(line) {
  const text = scrub(`${clock(new Date())} ${dryRun ? "[dry run] " : ""}${line}`);
  console.log(text);
  if (!dryRun) await appendFile(path.join(DIR, `${today}.log`), `${text}\n`);
}

async function readStatus() {
  try {
    return JSON.parse(await readFile(STATUS_FILE, "utf8"));
  } catch {
    return null;
  }
}

const transaction = (entries) => ({ resourceType: "Bundle", type: "transaction", entry: entries });

async function commit(entries, what) {
  if (!entries.length) return;
  if (dryRun) {
    await log(
      `would write ${entries.map((e) => `${e.request.method} ${e.request.url}`).join(", ")} (${what})`,
    );
    return;
  }
  await fhir("POST", "", { body: transaction(entries) });
}

const resources = (bundle) => (bundle?.entry ?? []).map((e) => e.resource).filter(Boolean);

// --- 1a. Remove past days' demo scenes (spec 13) -------------------------------------------

/**
 * A past day's demo scene (what that morning's seed created, and everything reached from it, with
 * its signatures and slip AuditEvents) is deleted, not kept as history: kept, the cast would get an
 * identical visit every day and "today vs last visit" would never change. Judges' own (untagged)
 * visits stay and are closed below; the fill then tops the day up with history patients.
 */
async function removePastScenes() {
  const removed = {};
  for (let back = CLOSE_DAYS_BACK; back >= 1; back--) {
    const date = addDays(today, -back);
    const r = await removeDemoDay(date, { dryRun });
    if (!r.ok) {
      await log(`${date}: demo scene NOT removed — ${r.problems.join("; ")}`);
      continue;
    }
    if (!r.total) continue;
    removed[date] = r.total;
    const counts = Object.entries(r.deleted)
      .map(([type, n]) => `${n} ${type}`)
      .join(", ");
    await log(`${date}: ${dryRun ? "would remove" : "removed"} the demo scene — ${counts}`);
  }
  await log(
    `step 1a scenes: ${Object.keys(removed).length} days, ${Object.values(removed).reduce((a, b) => a + b, 0)} resources`,
  );
  return removed;
}

// --- 1. Close open days --------------------------------------------------------------------

async function closeDays(ctx) {
  const totals = { "no-show": 0, finished: 0, "checked-out": 0, "arrived-no-visit": 0 };
  for (let back = CLOSE_DAYS_BACK; back >= 1; back--) {
    const date = addDays(today, -back);
    const start = `${date}T00:00:00+05:30`;
    const end = `${addDays(date, 1)}T00:00:00+05:30`;
    // From the day's Appointments (never an Encounter date search: period overlap). One page.
    const { body } = await fhir(
      "GET",
      `Appointment?date=ge${q(start)}&date=lt${q(end)}&_revinclude=Encounter:appointment&_count=500`,
      { headers: { "cache-control": "no-cache" } },
    );
    if (body?.link?.some((l) => l.relation === "next")) {
      throw new Error(`${date} has more appointments than one page; nothing closed that day`);
    }
    const all = resources(body);
    const encounters = all.filter((r) => r.resourceType === "Encounter");
    const sessions = sessionsOn(date, ctx.location.hoursOfOperation);
    let n = 0;
    for (const appointment of all.filter((r) => r.resourceType === "Appointment")) {
      const mine = encounters.filter((e) =>
        e.appointment?.some((ref) => ref.reference === `Appointment/${appointment.id}`),
      );
      const encounter = mine.find((e) => e.status !== "cancelled") ?? null;
      const plan = closeVisit({
        date,
        appointment,
        encounter,
        sessions,
        payment: ctx.payment,
        clinic: ctx.clinic,
      });
      if (!plan) continue;
      await commit(plan.entries, `${date} ${plan.kind}`);
      totals[plan.kind] += 1;
      n += 1;
    }
    if (n) await log(`closed ${date}: ${n} visits left open`);
  }
  const summary = Object.entries(totals)
    .map(([k, v]) => `${v} ${k}`)
    .join(", ");
  await log(`step 1 close: ${summary}`);
  return totals;
}

// --- 1b. Top the closed days up to a history-like volume (spec 12 C-1) --------------------

/**
 * Each day closed above (up to 7 back) gets history-style visits up to its target, so Practice's
 * 7 and 30 days look like a working clinic, not a few demo mornings. Deterministic per date; a day
 * that already has history is left alone, so a second run adds nothing.
 */
async function fillClosedDays() {
  const result = await fillHistory({
    dates: fillDates(addDays(today, -CLOSE_DAYS_BACK), addDays(today, -1)),
    today,
    dryRun,
    log: (line) => log(line),
  });
  const added = result.perDay.reduce((n, d) => n + d.added, 0);
  await log(`step 1b fill: ${added} visits added, ${result.newPatients} new patients`);
  return { visits: added, newPatients: result.newPatients };
}

// --- 2. Free the demo ABHAs ----------------------------------------------------------------

async function freeAbhas(ctx) {
  // Both forms: an ABHA address and its 14-digit number name the same person.
  const abhas = ctx.network.patients.flatMap((p) => [p.abha, p.abhaNumber]);
  const byAbha = resources(
    (
      await fhir(
        "GET",
        `Patient?identifier=${abhas.map((a) => q(`${ABHA_SYSTEM}|${a}`)).join(",")}&_count=200`,
        { headers: { "cache-control": "no-cache" } },
      )
    ).body,
  );
  const byLink = resources(
    (
      await fhir(
        "GET",
        `Patient?link=${ctx.network.patients.map((p) => q(`Patient/${p.id}`)).join(",")}&_count=200`,
        { headers: { "cache-control": "no-cache" } },
      )
    ).body,
  );
  const networkIds = new Set(ctx.network.patients.map((p) => p.id));
  const locals = new Map();
  for (const p of [...byAbha, ...byLink]) {
    if (p.resourceType === "Patient" && !networkIds.has(p.id)) locals.set(p.id, p);
  }
  let freed = 0;
  for (const patient of locals.values()) {
    if (KEEP_LINKED_MRNS.includes(mrnOf(patient))) continue;
    const consents = resources(
      (
        await fhir("GET", `Consent?patient=${q(`Patient/${patient.id}`)}&_count=100`, {
          headers: { "cache-control": "no-cache" },
        })
      ).body,
    ).filter((r) => r.resourceType === "Consent");
    const entries = freeAbhaEntries(patient, consents, realNow);
    if (!entries.length) continue;
    await commit(
      entries,
      `free ${abhaOf(patient) ?? "linked record"} (${mrnOf(patient) ?? "no MRN"})`,
    );
    await log(
      `freed ${abhaOf(patient) ?? "a linked record"} from ${mrnOf(patient) ?? `Patient/${patient.id}`}`,
    );
    freed += 1;
  }
  await log(`step 2 ABHAs: ${freed} freed`);
  return freed;
}

/** How the 10 demo ABHAs stand: free, or on their seeded patient. */
async function abhaCount(ctx) {
  const abhas = ctx.network.patients.flatMap((p) => [p.abha, p.abhaNumber]);
  const holders = resources(
    (
      await fhir(
        "GET",
        `Patient?identifier=${abhas.map((a) => q(`${ABHA_SYSTEM}|${a}`)).join(",")}&_count=200`,
        { headers: { "cache-control": "no-cache" } },
      )
    ).body,
  ).filter((p) => p.resourceType === "Patient");
  const seededAbha = new Map(LOCAL_CAST.filter((e) => e.abha).map((e) => [e.abha, e.mrn]));
  let ok = 0;
  let judgesFree = 0;
  for (const { abha, abhaNumber } of ctx.network.patients) {
    const on = holders.filter((p) => abhaOf(p) === abha || abhaOf(p) === abhaNumber);
    const free = on.length === 0;
    const seeded = on.length === 1 && seededAbha.get(abha) === mrnOf(on[0]);
    if (free || seeded) ok += 1;
    if (JUDGE_ABHAS.includes(abha) && free) judgesFree += 1;
  }
  return { judges: JUDGE_ABHAS.length, judgesFree, total: ctx.network.patients.length, ok };
}

// --- 3. Restore the story ------------------------------------------------------------------

async function patientByMrn(mrn) {
  const found = resources(
    (
      await fhir("GET", `Patient?identifier=${q(`${MRN_SYSTEM}|${mrn}`)}`, {
        headers: { "cache-control": "no-cache" },
      })
    ).body,
  );
  if (found.length > 1) throw new Error(`${mrn} is on ${found.length} patients`);
  return found[0] ?? null;
}

async function restoreOne(label, current, seeded, extra) {
  if (!current) {
    await log(`restore: ${label} not found (run its seed); skipped`);
    return 0;
  }
  const { changed, next } = restorePatient(current, seeded, extra);
  if (!next) return 0;
  await commit(
    [
      {
        fullUrl: `Patient/${current.id}`,
        resource: next,
        request: {
          method: "PUT",
          url: `Patient/${current.id}`,
          ifMatch: `W/"${current.meta?.versionId}"`,
        },
      },
    ],
    `restore ${label}`,
  );
  await log(`restored ${label}: ${changed.join(", ")}`);
  return 1;
}

async function restoreStory(ctx) {
  let restored = 0;
  const cast = await loadCast();
  for (const p of cast.patients) {
    restored += await restoreOne(
      p.mrn,
      await patientByMrn(p.mrn),
      castPatientResource(p, ctx.clinic),
    );
  }
  const manifest = JSON.parse(
    await readFile(path.join(root, "public/photos/manifest.json"), "utf8"),
  );
  for (const entry of LOCAL_CAST) {
    const m = manifest.find((x) => x.file === entry.networkFile);
    const network = (await fhir("GET", `Patient/${m.patientId}`)).body;
    const current = await patientByMrn(entry.mrn);
    const seeded = localPatient(entry, network, ctx.clinic, current?.id);
    // The linked cast keeps its ABHA and link too: every demo ABHA is free or on its seeded patient.
    restored += await restoreOne(entry.mrn, current, seeded, ["identifier", "link"]);
    if (entry.linkWithConsent && current) await ensureClarindaConsent(ctx, current);
  }
  const claudio = (await fhir("GET", `Patient/${CLAUDIO_PONTI}`)).body;
  const story = (await fhir("GET", `Patient/${CLAUDIO_PONTI}/_history/${CLAUDIO_STORY_VERSION}`))
    .body;
  restored += await restoreOne("Claudio Ponti", claudio, story);
  await log(`step 3 story: ${restored} records restored`);
  return restored;
}

async function ensureClarindaConsent(ctx, local) {
  const identifier = seedConsentIdentifier(local);
  const current = resources(
    (
      await fhir("GET", `Consent?identifier=${q(`${identifier.system}|${identifier.value}`)}`, {
        headers: { "cache-control": "no-cache" },
      })
    ).body,
  )[0];
  if (seedConsentInForce(current, realNow, CONSENT_MARGIN_MS)) return;
  const { consent, audit } = seedConsentResources(
    local,
    ctx.clinic,
    realNow,
    await sensitiveCodes(),
  );
  const entries = [
    current
      ? {
          fullUrl: `Consent/${current.id}`,
          resource: { ...consent, id: current.id },
          request: {
            method: "PUT",
            url: `Consent/${current.id}`,
            ifMatch: `W/"${current.meta?.versionId}"`,
          },
        }
      : {
          fullUrl: "urn:uuid:consent",
          resource: consent,
          request: { method: "POST", url: "Consent" },
        },
    { fullUrl: "urn:uuid:audit", resource: audit, request: { method: "POST", url: "AuditEvent" } },
  ];
  await commit(entries, "Clarinda's consent");
  await log(`renewed Clarinda's consent until ${consent.provision.period.end.slice(0, 10)}`);
}

// --- 4. Seed today -------------------------------------------------------------------------

function demoClockStart() {
  const raw = (process.env.DEMO_CLOCK_START ?? "").trim() || "11:00";
  const m = /^(\d{1,2}):(\d{2})$/.exec(raw);
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) throw new Error(`DEMO_CLOCK_START "${raw}"`);
  return `${m[1].padStart(2, "0")}:${m[2]}`;
}

async function seedToday() {
  const start = demoClockStart();
  const result = await seedDemoDay(today, {
    now: new Date(`${today}T${start}:00+05:30`),
    dryRun,
    log: (line) => log(line),
  });
  return { ...result, start };
}

// --- Main ----------------------------------------------------------------------------------

async function context() {
  const refs = await clinicRefs();
  const [location, organization, desk, network] = await Promise.all([
    fhir("GET", refs.location.reference).then((r) => r.body),
    fhir("GET", refs.organization.reference).then((r) => r.body),
    fhir("GET", `Practitioner?identifier=${q(`${ID_SYSTEM}|sheikh-rahman`)}`).then(
      (r) => resources(r.body)[0],
    ),
    readFile(path.join(root, "src/data/network.json"), "utf8").then(JSON.parse),
  ]);
  if (!desk) throw new Error("the front desk's Practitioner is missing: run seed-clinic.mjs");
  return {
    location,
    payment: paymentSettings(organization),
    network,
    clinic: {
      ...refs,
      frontDesk: { reference: `Practitioner/${desk.id}`, display: "Mr. Sheikh Rahman" },
    },
  };
}

async function run() {
  await log(`nightly for ${today} (real ${clock(realNow)} IST)`);
  const previous = await readStatus();
  const ctx = await context();
  const scenes = await removePastScenes();
  const closed = await closeDays(ctx);
  const filled = await fillClosedDays();
  const freed = await freeAbhas(ctx);
  const restored = await restoreStory(ctx);
  const seeded = await seedToday();
  const abhas = dryRun ? null : await abhaCount(ctx);
  const same = previous?.date === today && previous.ok;
  const status = {
    date: today,
    ok: true,
    seededAt:
      seeded.created > 0
        ? clock(realNow)
        : same
          ? previous.seededAt
          : seeded.existing
            ? "before"
            : null,
    visits: seeded.created || seeded.existing || seeded.wouldCreate || 0,
    demoClockStart: seeded.start,
    abhas,
    scenes,
    closed,
    filled,
    freed,
    restored,
    ranAt: realNow.toISOString(),
  };
  if (dryRun) {
    await log(`would write status: ${statusLine({ ...status, abhas: null })}`);
    return;
  }
  await writeFile(STATUS_FILE, `${JSON.stringify(status, null, 2)}\n`);
  await log(`status: ${statusLine(status)}`);
}

async function main() {
  if (args.includes("--status")) {
    const s = await readStatus();
    if (!s) {
      console.log("no nightly run recorded yet");
      process.exit(1);
    }
    const stale = s.date !== today ? ` (STALE: today is ${today})` : "";
    console.log(`${statusLine(s)}${stale}`);
    process.exit(s.ok && !stale ? 0 : 1);
  }
  await mkdir(DIR, { recursive: true });
  if (args.includes("--if-needed")) {
    const s = await readStatus();
    if (s?.date === today && s.ok) return; // silent: the hourly retry has nothing to do
  }
  try {
    await run();
  } catch (error) {
    const message = scrub(error instanceof Error ? error.message : String(error));
    await log(`FAILED: ${message}`);
    if (!dryRun) {
      await writeFile(
        STATUS_FILE,
        `${JSON.stringify({ date: today, ok: false, error: message, ranAt: realNow.toISOString() }, null, 2)}\n`,
      );
    }
    process.exit(1);
  }
}

await main();
