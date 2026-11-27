#!/usr/bin/env node
// Spec 12 A1 (D-051): gives every patient in Swasthya's register without an MRN the next SWC-NNNN,
// from the same counter the app uses (lib/mrn.mjs = src/lib/mrn.ts). One PUT with If-Match per
// patient; only the MRN identifier is added. Claudio Maria Ponti is left alone unless
// --include-claudio (CLAUDE.md: never modify him without the Operator's say-so).
//
//   set -a; source .env.local; set +a
//   node scripts/backfill-mrn.mjs --dry-run    # lists who would get a number, writes nothing
//   node scripts/backfill-mrn.mjs              # assigns them
import { fhir, scrub, searchAll } from "./lib/fhir.mjs";
import {
  MRN_SYSTEM,
  allocateMrns,
  counterLast,
  formatMrn,
  nextMrnNumber,
  readCounter,
  counterStart,
} from "./lib/mrn.mjs";
import { CLAUDIO_PONTI } from "./lib/network-cast.mjs";

const CLINIC = "https://phoenix-clinic.lovable.app/id|swasthya-clinic";
const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const includeClaudio = args.includes("--include-claudio");
const unknown = args.filter((a) => !["--dry-run", "--include-claudio"].includes(a));
if (unknown.length) {
  console.error(`unknown argument ${unknown[0]}`);
  process.exit(2);
}

const mrnOf = (p) => p.identifier?.find((i) => i.system === MRN_SYSTEM)?.value ?? null;
const nameOf = (p) => {
  const n = p.name?.[0];
  return n?.text?.trim() || [...(n?.given ?? []), n?.family ?? ""].join(" ").trim() || "(no name)";
};

async function main() {
  const register = await searchAll(
    `Patient?organization.identifier=${encodeURIComponent(CLINIC)}&_sort=_id&_count=500`,
    20,
    { "cache-control": "no-cache" },
  );
  const patients = register.filter((r) => r.resourceType === "Patient");
  const missing = patients.filter((p) => !mrnOf(p) && (includeClaudio || p.id !== CLAUDIO_PONTI));
  const skippedClaudio =
    !includeClaudio && patients.some((p) => p.id === CLAUDIO_PONTI && !mrnOf(p));
  console.log(`${patients.length} patients in the register, ${missing.length} without an MRN`);
  if (skippedClaudio)
    console.log("  (Claudio Maria Ponti has none; left alone — pass --include-claudio)");

  if (dryRun) {
    const counter = await readCounter();
    let n = counter ? counterLast(counter) : counterStart(patients.map(mrnOf));
    for (const p of missing) {
      n = nextMrnNumber(n);
      console.log(
        `would give ${formatMrn(n)} to ${nameOf(p)} (created ${p.meta?.lastUpdated?.slice(0, 10) ?? "?"})`,
      );
    }
    console.log(
      `counter ${counter ? "exists" : "would be created"} at ${counter ? counterLast(counter) : counterStart(patients.map(mrnOf))}`,
    );
    return;
  }
  if (!missing.length) return;
  const mrns = await allocateMrns(missing.length, patients.map(mrnOf));
  for (const [i, p] of missing.entries()) {
    const current = (
      await fhir("GET", `Patient/${p.id}`, { headers: { "cache-control": "no-cache" } })
    ).body;
    if (mrnOf(current)) {
      console.log(
        `skipped ${nameOf(current)}: has ${mrnOf(current)} now (number ${mrns[i]} unused)`,
      );
      continue;
    }
    const next = {
      ...current,
      identifier: [{ system: MRN_SYSTEM, value: mrns[i] }, ...(current.identifier ?? [])],
    };
    await fhir("PUT", `Patient/${p.id}`, {
      body: next,
      headers: { "if-match": `W/"${current.meta?.versionId}"` },
    });
    console.log(`gave ${mrns[i]} to ${nameOf(current)}`);
  }
}

main().catch((error) => {
  console.error(`backfill-mrn failed: ${scrub(error.message)}`);
  process.exit(1);
});
