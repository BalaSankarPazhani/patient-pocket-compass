#!/usr/bin/env node
// Seeds a believable past for the practice dashboard (spec 09 A): the 60 clinic days before today
// (never today, never a future date) with ~26 finished visits a day — generated local patients
// plus a few of the demo cast — each an Appointment (fulfilled, token), an Encounter (finished,
// with arrived → triaged → in-progress → finished times), its diagnoses (Conditions) and an
// Invoice; follow-ups the doctor asked for, kept, missed or never booked; and no-shows. The cast's
// visits get vital signs and no Conditions (their problems are already on record).
// See lib/demo-history.mjs for the shape of the history.
//
// Every resource carries meta.tag https://phoenix-clinic.lovable.app/tag|demo-history.
//
//   set -a; source .env.local; set +a
//   node scripts/seed-demo-history.mjs --dry-run         # plan and count; writes nothing
//   node scripts/seed-demo-history.mjs                   # write it (refuses if history exists)
//   node scripts/seed-demo-history.mjs --clear --dry-run # what --clear would delete
//   node scripts/seed-demo-history.mjs --clear           # delete only demo-history resources
//   node scripts/seed-demo-history.mjs --add-mobiles [--dry-run]
//                                                        # give already-seeded history patients
//                                                        # their demo mobile (spec 09c)
//   node scripts/seed-demo-history.mjs --fill-to YYYY-MM-DD [--from YYYY-MM-DD] [--dry-run]
//                                                        # top the closed days after the history
//                                                        # up to a history-like volume (spec 12
//                                                        # C-1); --from defaults to 14 days back
//   node scripts/seed-demo-history.mjs --rename --force [--dry-run]
//                                                        # (refuses without --force: names are
//                                                        # final since 28 Nov, see below)
//                                                        # give history patients their dealt
//                                                        # names (spec 12 A3): name (+ email)
//                                                        # only, If-Match; dry run: before → after
//
// About half the generated patients have a mobile, in the 5-series (+91 50000 0xxxx): no Indian
// mobile starts with 5, so no real person is reached (demoMobile in lib/demo-cast.mjs).
//
// Writes go in transaction Bundles of at most 100 entries.

import { clinicRefs } from "./lib/clinic.mjs";
import {
  MRN_SYSTEM,
  demoMobile,
  findCastPatient,
  historyHasMobile,
  loadCast,
} from "./lib/demo-cast.mjs";
import { clinicDateOf } from "./lib/demo-day-clear.mjs";
import {
  HISTORY_TAG,
  addDays,
  chunkUnits,
  commitUnits,
  historyEntries,
  planHistory,
  planHistoryClear,
  sessionsByWeekday,
} from "./lib/demo-history.mjs";
import { nameStats, planRename } from "./lib/demo-names.mjs";
import { fillDates, fillHistory } from "./lib/history-fill.mjs";
import { ID_SYSTEM, TOKEN_SYSTEM, fhir, scrub, searchAll } from "./lib/fhir.mjs";
import { CLAUDIO_PONTI } from "./lib/network-cast.mjs";

/** Cast members whose authored story allows a past visit or two in the window. */
const CAST_WITH_HISTORY = ["SWC-0103", "SWC-0104", "SWC-0105", "SWC-0106", "SWC-0107", "SWC-0110"];
const DEFAULT_FEE = 250;
const q = encodeURIComponent;
let requests = 0;

async function call(method, path, opts) {
  requests += 1;
  return fhir(method, path, opts);
}
async function searchEvery(path) {
  // Never from HAPI's search cache: --clear re-checks what is left right after deleting.
  const out = await searchAll(path, 200, { "cache-control": "no-cache" });
  requests += Math.max(1, Math.ceil(out.length / 500));
  return out;
}

function parseArgs() {
  const args = process.argv.slice(2);
  const known = [
    "--clear",
    "--dry-run",
    "--add-mobiles",
    "--rename",
    "--force",
    "--fill-to",
    "--from",
  ];
  const value = (flag) => {
    const i = args.indexOf(flag);
    if (i < 0) return null;
    const v = args[i + 1];
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v ?? "")) throw new Error(`${flag} needs a date (YYYY-MM-DD)`);
    return v;
  };
  const fillTo = value("--fill-to");
  const fillFrom = value("--from");
  const unknown = args.filter((a) => !known.includes(a) && a !== fillTo && a !== fillFrom);
  if (unknown.length) throw new Error(`unknown argument ${unknown[0]}`);
  return {
    clear: args.includes("--clear"),
    dryRun: args.includes("--dry-run"),
    addMobiles: args.includes("--add-mobiles"),
    rename: args.includes("--rename"),
    force: args.includes("--force"),
    fillTo,
    fillFrom,
  };
}

/**
 * Gives the history patients already on the server the mobile a fresh seed would give them
 * (historyHasMobile / demoMobile): one PUT with If-Match each, only where no phone is on record.
 * Run it again and it changes nothing.
 */
async function addMobiles({ dryRun }) {
  const patients = await searchEvery(
    `Patient?_tag=${q(`${HISTORY_TAG.system}|${HISTORY_TAG.code}`)}&_count=500`,
  );
  const todo = patients.filter((p) => {
    const mrn = p.identifier?.find((i) => i.system === MRN_SYSTEM)?.value;
    return historyHasMobile(mrn) && !p.telecom?.some((t) => t.system === "phone");
  });
  console.log(
    `${patients.length} history patients; ${todo.length} to get a mobile${dryRun ? " (dry run)" : ""}`,
  );
  if (dryRun) return;
  let done = 0;
  for (let i = 0; i < todo.length; i += 6) {
    await Promise.all(
      todo.slice(i, i + 6).map(async (p) => {
        const mrn = p.identifier.find((x) => x.system === MRN_SYSTEM).value;
        const phone = { system: "phone", use: "mobile", value: demoMobile(mrn) };
        await call("PUT", `Patient/${p.id}`, {
          body: { ...p, telecom: [phone, ...(p.telecom ?? [])] },
          headers: { "if-match": `W/"${p.meta.versionId}"` },
        });
        done += 1;
      }),
    );
  }
  console.log(`${done} patients updated`);
}

/**
 * Spec 12 A3: recomputes every history patient's name from its MRN (lib/demo-names.mjs) and PUTs
 * only `name` (and an existing email, rebuilt from the new name), with If-Match. Never the cast,
 * SWC-09xx or Claudio Ponti. A second run changes nothing.
 */
async function rename({ dryRun }) {
  const tag = q(`${HISTORY_TAG.system}|${HISTORY_TAG.code}`);
  const [history, register] = await Promise.all([
    searchEvery(`Patient?_tag=${tag}&_count=500`),
    searchEvery(
      `Patient?organization.identifier=${q("https://phoenix-clinic.lovable.app/id|swasthya-clinic")}&_elements=name,identifier&_count=500`,
    ),
  ]);
  const historyIds = new Set(history.map((p) => p.id));
  const taken = register
    .filter((p) => !historyIds.has(p.id))
    .map((p) => p.name?.[0]?.text ?? "")
    .filter(Boolean);
  const { changes, after, eligible } = planRename(history, { taken, skipIds: [CLAUDIO_PONTI] });
  const before = nameStats(eligible);
  const then = nameStats(after);
  for (const c of changes) {
    console.log(`${dryRun ? "would rename" : "rename"} ${c.mrn}: ${c.before} → ${c.after}`);
  }
  console.log(
    `before: ${before.distinct} distinct of ${before.patients}, most-used first name ${before.mostUsedFirst}, ${before.bare} bare`,
  );
  console.log(
    `after:  ${then.distinct} distinct of ${then.patients}, most-used first name ${then.mostUsedFirst}, ${then.bare} bare`,
  );
  console.log(`${changes.length} to rename${dryRun ? " (dry run)" : ""}`);
  if (dryRun) return;
  let done = 0;
  for (let i = 0; i < changes.length; i += 6) {
    await Promise.all(
      changes.slice(i, i + 6).map(async (c) => {
        await call("PUT", `Patient/${c.id}`, {
          body: c.next,
          headers: { "if-match": `W/"${c.next.meta.versionId}"` },
        });
        done += 1;
      }),
    );
  }
  console.log(`${done} patients renamed`);
}

async function clear({ dryRun }) {
  // HAPI has answered 204 to batch DELETEs that did not persist, so search again after each
  // round and repeat until nothing tagged is left (or a round makes no progress).
  let before = Infinity;
  for (let round = 1; ; round++) {
    const { problems, units, counts, total, from, to } = await planHistoryClear(searchEvery);
    if (problems.length) {
      console.error("refusing to clear history: nothing deleted.");
      for (const p of problems.slice(0, 20)) console.error(`  ${p}`);
      process.exit(1);
    }
    const summary = Object.entries(counts)
      .map(([t, n]) => `${n} ${t}`)
      .join(", ");
    console.log(`demo-history: ${total} resources (${summary}), ${from ?? "-"} to ${to ?? "-"}`);
    if (dryRun || !total) return;
    if (total >= before) {
      console.error(`round ${round}: ${total} still there after deleting; stopping.`);
      process.exitCode = 1;
      return;
    }
    before = total;
    await deleteUnits(units, total);
  }
}

async function deleteUnits(units, total) {
  // A batch runs its entries in order; each patient's resources are already in a safe order.
  const chunks = chunkUnits(units, 100);
  let done = 0;
  const failed = [];
  for (const chunk of chunks) {
    const { body } = await call("POST", "", {
      body: {
        resourceType: "Bundle",
        type: "batch",
        entry: chunk.map((r) => ({
          request: { method: "DELETE", url: `${r.resourceType}/${r.id}` },
        })),
      },
    });
    body.entry.forEach((res, n) => {
      if (!/^2\d\d/.test(res.response?.status ?? "")) {
        const why = res.response?.outcome?.issue?.[0]?.diagnostics ?? res.response?.status;
        failed.push(`${chunk[n].resourceType}/${chunk[n].id}: ${scrub(String(why)).slice(0, 160)}`);
      }
    });
    done += chunk.length;
    process.stdout.write(`\rdeleted ${done - failed.length}/${total}`);
  }
  console.log("");
  if (failed.length) {
    console.error(`${failed.length} not deleted:`);
    for (const f of failed.slice(0, 20)) console.error(`  ${f}`);
  }
}

async function seed({ dryRun }) {
  const today = clinicDateOf(new Date().toISOString());
  const existing = await call(
    "GET",
    `Appointment?_tag=${q(`${HISTORY_TAG.system}|${HISTORY_TAG.code}`)}&_summary=count`,
  );
  if (existing.body?.total && !dryRun) {
    throw new Error(`history already seeded (${existing.body.total} appointments); --clear first`);
  }

  const clinic = await clinicRefs();
  requests += 1;
  const role = await call(
    "GET",
    `PractitionerRole?identifier=${q(`${ID_SYSTEM}|sheikh-rahman-frontdesk`)}&_include=PractitionerRole:practitioner`,
  );
  const desk = role.body?.entry?.find((e) => e.resource.resourceType === "Practitioner")?.resource;
  if (!desk) throw new Error("front desk Practitioner missing: run seed-clinic.mjs first");
  const frontDesk = { reference: `Practitioner/${desk.id}`, display: "Mr. Sheikh Rahman" };
  const location = (await call("GET", clinic.location.reference)).body;
  const org = (await call("GET", clinic.organization.reference)).body;
  const feeExt = org.extension?.find((e) => e.url.endsWith("/default-fee"));
  const fee = feeExt?.valueMoney?.value ?? DEFAULT_FEE;
  const mode = org.extension?.find((e) => e.url.endsWith("/payment-recording"))?.valueCode ?? "off";
  const sessions = sessionsByWeekday(location.hoursOfOperation);

  // Continue the SWC- MRN series after the highest one on the server.
  const withMrn = await searchEvery(
    `Patient?identifier=${q(`${MRN_SYSTEM}|`)}&_elements=identifier&_count=500`,
  );
  const highest = Math.max(
    110,
    ...withMrn
      .flatMap((p) => p.identifier ?? [])
      .filter((i) => i.system === MRN_SYSTEM)
      .map((i) => Number(/^SWC-(\d+)$/.exec(i.value ?? "")?.[1] ?? 0)),
  );

  const castFile = await loadCast();
  const cast = [];
  for (const mrn of CAST_WITH_HISTORY) {
    const entry = castFile.patients.find((p) => p.mrn === mrn);
    const patient = await findCastPatient(mrn);
    requests += 1;
    if (!entry || !patient)
      throw new Error(`cast patient ${mrn} missing: run seed-demo-patients.mjs`);
    cast.push({ mrn, entry, patient, todays: castFile.todaysVitals?.[mrn], today });
  }

  const plan = planHistory({ today, sessions, cast, firstMrn: highest + 1 });
  const { days } = plan;

  // Tokens continue after Phoenix appointments already on a day (e.g. a demo day).
  const inWindow = await searchEvery(
    `Appointment?date=ge${q(`${days[0]}T00:00:00+05:30`)}&date=lt${q(`${today}T00:00:00+05:30`)}` +
      `&_elements=identifier,start&_count=500`,
  );
  const tokenOffset = {};
  for (const a of inWindow) {
    const t = a.identifier?.find((i) => i.system === TOKEN_SYSTEM)?.value;
    const m = /^(\d{4}-\d{2}-\d{2})\/(\d+)$/.exec(t ?? "");
    if (m) tokenOffset[m[1]] = Math.max(tokenOffset[m[1]] ?? 0, Number(m[2]));
  }

  const { patientUnits, visitUnits } = historyEntries(plan, {
    clinic,
    frontDesk,
    fee,
    tokenOffset,
  });
  report(plan, { today, fee, mode, tokenOffset, patientUnits, visitUnits });
  if (dryRun) return;

  // Commit: patients, then visits in date order (lib/demo-history.mjs commitUnits).
  const started = Date.now();
  const written = await commitUnits({
    patientUnits,
    visitUnits,
    call,
    onProgress: (n, total) => process.stdout.write(`\rwritten ${n}/${total} resources`),
  });
  const secs = Math.round((Date.now() - started) / 1000);
  console.log(`\nseeded history: ${written} resources in ${requests} requests, ${secs} s`);
}

const pct = (a, b) => (b ? `${Math.round((100 * a) / b)}%` : "-");
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : null;
};

function report(plan, { today, fee, mode, tokenOffset, patientUnits, visitUnits }) {
  const { days, patients, visits, proposals } = plan;
  const done = visits.filter((v) => v.status === "fulfilled");
  const firstSeen = new Map();
  for (const v of done) if (!firstSeen.has(v.patientKey)) firstSeen.set(v.patientKey, v.date);
  const windowStats = (n) => {
    const from = days[Math.max(0, days.length - n)];
    const vs = done.filter((v) => v.date >= from);
    const isNew = vs.filter((v) => firstSeen.get(v.patientKey) === v.date).length;
    return `${vs.length} visits, ${pct(isNew, vs.length)} new`;
  };
  const booked = visits.filter((v) => v.type !== "WALKIN");
  const weekday = {};
  for (const v of done) {
    const wd = new Date(`${v.date}T00:00:00Z`).getUTCDay();
    weekday[wd] = (weekday[wd] ?? 0) + 1;
  }
  const dayCount = {};
  for (const d of days) {
    const wd = new Date(`${d}T00:00:00Z`).getUTCDay();
    dayCount[wd] = (dayCount[wd] ?? 0) + 1;
  }
  const perWeekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
    .map((n, i) => (dayCount[i] ? `${n} ${(weekday[i] / dayCount[i]).toFixed(1)}` : null))
    .filter(Boolean)
    .join(" · ");
  const outcome = (o) => proposals.filter((p) => p.outcome === o).length;
  const passed = proposals.filter((p) => p.end < today);
  const counts = {};
  let bytes = 0;
  for (const e of [...patientUnits, ...visitUnits].flat()) {
    counts[e.resourceType] = (counts[e.resourceType] ?? 0) + 1;
    bytes += JSON.stringify(e.build((k) => ({ reference: `urn:uuid:${k}` }))).length;
  }
  const resources = Object.values(counts).reduce((a, b) => a + b, 0);
  console.log(
    `window: ${days[0]} to ${days[days.length - 1]} (${days.length} clinic days; today ${today} excluded)`,
  );
  console.log(
    `patients: ${patients.length} generated (${patients[0]?.mrn} to ${patients.at(-1)?.mrn}) + ${plan.castPatients.length} cast`,
  );
  console.log(
    `visits: ${done.length} fulfilled, ${visits.length - done.length} no-shows (${pct(visits.length - done.length, booked.length)} of booked), walk-ins ${pct(done.filter((v) => v.type === "WALKIN").length, done.length)}`,
  );
  console.log(`per weekday (avg): ${perWeekday}`);
  console.log(
    `last 7 days: ${windowStats(6)} · last 30 days: ${windowStats(26)} · whole window: ${windowStats(days.length)}`,
  );
  console.log(
    `median wait ${median(done.map((v) => v.calledIn - v.arrived))} min (p90 ${[...done.map((v) => v.calledIn - v.arrived)].sort((a, b) => a - b)[Math.floor(done.length * 0.9)]}, at 50+ ${done.filter((v) => v.calledIn - v.arrived >= 50).length}), median consult ${median(done.map((v) => v.finished - v.calledIn))} min`,
  );
  console.log(
    `follow-ups: ${proposals.length} asked; window passed: ${passed.length} (kept ${pct(passed.filter((p) => p.outcome === "kept").length, passed.length)}, missed ${pct(passed.filter((p) => p.outcome === "noshow").length, passed.length)}, unbooked ${pct(passed.filter((p) => p.outcome === "proposed").length, passed.length)}); all: kept ${outcome("kept")}, missed ${outcome("noshow")}, proposed ${outcome("proposed")}`,
  );
  console.log(
    `payments: fee ₹${fee} (setting now: ${mode}), waived ${done.filter((v) => v.payment.amount === 0).length}, cash ${done.filter((v) => v.payment.method === "cash").length}, UPI ${done.filter((v) => v.payment.method === "upi").length}`,
  );
  const offsets = Object.entries(tokenOffset);
  if (offsets.length)
    console.log(
      `tokens continue after existing ones on: ${offsets.map(([d, n]) => `${d} (${n})`).join(", ")}`,
    );
  console.log(
    `resources: ${resources} (${Object.entries(counts)
      .map(([t, n]) => `${n} ${t}`)
      .join(", ")}), ~${(bytes / 1e6).toFixed(1)} MB JSON`,
  );
  console.log(
    `transactions: ${chunkUnits(patientUnits, 100).length + chunkUnits(visitUnits, 100).length}`,
  );
}

async function main() {
  const {
    clear: wantClear,
    dryRun,
    addMobiles: wantMobiles,
    rename: wantRename,
    force,
    fillTo,
    fillFrom,
  } = parseArgs();
  const started = Date.now();
  if (fillTo) {
    const today = clinicDateOf(new Date().toISOString());
    await fillHistory({
      dates: fillDates(fillFrom ?? addDays(fillTo, -13), fillTo),
      today,
      dryRun,
      call,
    });
  } else if (wantRename) {
    // The rename ran once (28 Nov). It deals every history name from scratch, so running it again
    // would also rename the patients the fill has added since (spec 12 C-1).
    if (!force) {
      throw new Error(
        "--rename refuses to run: names are final; re-dealing could rename patients added since " +
          "(the history fill and the nightly add history patients). Pass --force only to rename " +
          "every history patient again.",
      );
    }
    await rename({ dryRun });
  } else if (wantMobiles) await addMobiles({ dryRun });
  else if (wantClear) await clear({ dryRun });
  else await seed({ dryRun });
  console.log(`${requests} requests, ${Math.round((Date.now() - started) / 1000)} s`);
}

main().catch((error) => {
  console.error(`seed-demo-history failed: ${scrub(error.message)}`);
  process.exit(1);
});
