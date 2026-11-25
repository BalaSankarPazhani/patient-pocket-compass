#!/usr/bin/env node
// Removes what a recording run wrote that `seed-demo-day.mjs --clear` doesn't, by exact id from
// the run's manifest.json (spec 11). Prints every action; --dry-run lists without changing.
//
//   set -a; source .env.local; set +a
//   node scripts/video/cleanup.mjs ~/phoenix-videos/<run>/manifest.json --dry-run
//   node scripts/video/cleanup.mjs ~/phoenix-videos/<run>/manifest.json
//
// 1. Follow-ups booked in flow 2: put back the version from before the run (only if nobody
//    changed them since).
// 2. Eliseo from flows 07a/07b, by the Patient id the recorder took from his link: his Consent(s),
//    AuditEvents about them, his walk-in Appointment/Encounter, then the Patient. Refuses a
//    Patient in src/data/network.json, not managed by Swasthya Clinic, or without the ABHA.
// 3. The signature Provenances and slip AuditEvents on the recording day's demo visits.
// Then checks: no local patient with the ABHA, and every manifest id reads gone.
import { readFile } from "node:fs/promises";

import { planClear } from "../lib/demo-day-clear.mjs";
import { fhir, scrub, searchAll } from "../lib/fhir.mjs";
import {
  ABHA_SYSTEM,
  RECORDER_ABHA,
  auditTrailFor,
  deleteAll,
  line,
  networkIds,
  planPatientRemoval,
} from "./lib/tenant.mjs";

const args = process.argv.slice(2);
const DRY = args.includes("--dry-run");
const manifestPath = args.find((a) => !a.startsWith("--"));
if (!manifestPath) {
  console.error("usage: cleanup.mjs <run>/manifest.json [--dry-run]");
  process.exit(2);
}

const stripMeta = ({ meta: _m, ...rest }) => rest;
const removed = []; // every id deleted here, re-read at the end

async function restoreFollowUps(manifest) {
  console.log("\n== 1. Follow-ups booked during the run (restore the earlier version)");
  const seen = new Set();
  const todo = manifest.restore.filter((r) => !seen.has(r.id) && seen.add(r.id));
  if (!todo.length) return console.log("none");
  for (const r of todo) {
    const key = `${r.resourceType}/${r.id}`;
    const { status, body: now } = await fhir("GET", key, { allowStatus: [404, 410] });
    if (status !== 200) {
      console.log(`  ${key} is gone; nothing to restore`);
      continue;
    }
    const before = (await fhir("GET", `${key}/_history/${r.versionBefore}`)).body;
    const current = Number(now.meta?.versionId);
    if (current === Number(r.versionBefore)) {
      console.log(`  ${key} already at version ${r.versionBefore} (${before.status})`);
      continue;
    }
    if (current !== Number(r.versionBefore) + 1) {
      console.error(
        `  refusing ${key}: now version ${current}, the run left ${Number(r.versionBefore) + 1}`,
      );
      continue;
    }
    console.log(`  ${key} ${now.status} → back to version ${r.versionBefore} (${before.status})`);
    if (!DRY) {
      await fhir("PUT", key, {
        body: { ...stripMeta(before), id: r.id },
        headers: { "if-match": `W/"${current}"` },
      });
    }
  }
}

async function removeEliseo(manifest) {
  console.log("\n== 2. The patient registered in flow 07a (exact id)");
  const patientId = manifest.created?.patientId;
  if (!patientId) return console.log("no patient id in the manifest");
  const { found, problems } = await planPatientRemoval({
    patientId,
    allowedDates: [manifest.recordingDay],
  });
  if (!found.length) return console.log(`Patient/${patientId} already gone`);
  for (const r of found) console.log(`  ${line(r)}`);
  if (problems.length) {
    console.error("refusing, nothing deleted:");
    for (const p of problems) console.error(`  ${p}`);
    process.exit(1);
  }
  if (DRY) console.log(`would delete ${found.length}`);
  else {
    await deleteAll(found);
    removed.push(...found.map((r) => `${r.resourceType}/${r.id}`));
  }
}

async function removeAuditTrail(manifest) {
  console.log(
    `\n== 3. Signature Provenances and slip AuditEvents on ${manifest.recordingDay}'s demo visits`,
  );
  const { order } = await planClear(manifest.recordingDay, searchAll);
  const trail = await auditTrailFor(order);
  if (!trail.length) return console.log("none");
  for (const r of trail) console.log(`  ${line(r)}`);
  if (DRY) console.log(`would delete ${trail.length}`);
  else {
    await deleteAll(trail);
    removed.push(...trail.map((r) => `${r.resourceType}/${r.id}`));
  }
}

async function verify(manifest) {
  console.log("\n== Check");
  const network = await networkIds();
  const abha = (
    await searchAll(
      `Patient?identifier=${encodeURIComponent(`${ABHA_SYSTEM}|${RECORDER_ABHA}`)}`,
      2,
      {
        "cache-control": "no-cache",
      },
    )
  ).filter((p) => !network.has(p.id));
  console.log(
    `  local patients with ABHA ${RECORDER_ABHA}: ${abha.length ? abha.map((p) => p.id).join(", ") : "none"}`,
  );
  const ids = [
    ...(manifest.created?.patientId ? [`Patient/${manifest.created.patientId}`] : []),
    ...(manifest.created?.consentIds ?? []).map((id) => `Consent/${id}`),
    ...removed,
  ];
  let ok = !abha.length;
  for (const key of [...new Set(ids)]) {
    const { status } = await fhir("GET", key, {
      allowStatus: [404, 410],
      headers: { "cache-control": "no-cache" },
    });
    console.log(`  ${key}: ${status === 200 ? "STILL THERE" : `gone (${status})`}`);
    if (status === 200) ok = false;
  }
  for (const r of manifest.restore ?? []) {
    const { body } = await fhir("GET", `${r.resourceType}/${r.id}`, { allowStatus: [404, 410] });
    console.log(`  ${r.resourceType}/${r.id}: ${body?.status ?? "gone"}`);
  }
  console.log(ok ? "clean" : "NOT clean");
  if (!ok) process.exitCode = 1;
}

async function main() {
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  console.log(
    `cleanup ${DRY ? "(dry run: nothing changes) " : ""}for the run of ${manifest.startedAt}`,
  );
  await restoreFollowUps(manifest);
  await removeEliseo(manifest);
  await removeAuditTrail(manifest);
  if (!DRY) await verify(manifest);
}

main().catch((e) => {
  console.error(`cleanup failed: ${scrub(e.message)}`);
  process.exit(1);
});
