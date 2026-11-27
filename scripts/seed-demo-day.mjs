#!/usr/bin/env node
// Creates a realistic clinic morning for the demo from Swasthya Clinic's own patients (the demo
// cast, seeded by seed-demo-patients.mjs): 3 done, 1 with doctor, 3 ready for doctor, 2 with
// front desk and 1 booked later, plus three more of Swasthya's own patients — Clarinda O'Connell
// and Claudio Ponti booked later, Ezekiel Walter a no-show — with arrivals and statusHistory over
// the past ~2 hours. Clarinda and Ezekiel are their LOCAL Swasthya records (seed-network-cast.mjs,
// spec 10 B), never the Synthea records of the same people at another facility.
// Each cast patient's reason is their `visitReason`; those past the front desk also get today's
// vital signs (`todaysVitals`) on today's Encounter, so the doctor sees today's numbers and trend.
// Every resource it creates carries meta.tag https://phoenix-clinic.lovable.app/tag|demo.
//
//   set -a; source .env.local; set +a
//   node scripts/seed-demo-day.mjs [YYYY-MM-DD]          # default: today, clinic time
//   node scripts/seed-demo-day.mjs [YYYY-MM-DD] --clear  # delete that day's demo visits and
//                                                        # everything that references them
//   node scripts/seed-demo-day.mjs [YYYY-MM-DD] --clear --dry-run  # list what --clear would
//                                                        # delete, with each resource's date
//
// --clear starts from the day's Appointments (never an Encounter date search: Encounter `date`
// is period overlap, so an unfinished visit matches every later day) and refuses, deleting
// nothing, if it reaches anything that isn't that day's (see lib/demo-day-clear.mjs).
//
// It does nothing if the day already has Phoenix appointments. For today, "now" is the real
// time; for another day it is 11:30 clinic time.
import { clinicDate, seedDemoDay } from "./lib/demo-day.mjs";
import { describe, planClear } from "./lib/demo-day-clear.mjs";
import { fhir, scrub, searchAll } from "./lib/fhir.mjs";

function parseArgs() {
  const args = process.argv.slice(2);
  const clear = args.includes("--clear");
  const dryRun = args.includes("--dry-run");
  const date = args.find((a) => /^\d{4}-\d{2}-\d{2}$/.test(a)) ?? clinicDate(new Date());
  const unknown = args.filter((a) => !["--clear", "--dry-run"].includes(a) && a !== date);
  if (unknown.length) throw new Error(`unknown argument ${unknown[0]}`);
  if (dryRun && !clear) throw new Error("--dry-run goes with --clear");
  return { date, clear, dryRun };
}

/** Deletes a demo day as planned by planClear (see lib/demo-day-clear.mjs); --dry-run only lists. */
async function clear(date, { dryRun }) {
  const { problems, order } = await planClear(date, searchAll);
  if (problems.length) {
    console.error(`refusing to clear ${date}: nothing deleted.`);
    for (const p of problems) console.error(`  ${p}`);
    process.exit(1);
  }
  if (dryRun) {
    for (const r of order) console.log(describe(r));
  } else {
    for (const r of order) await fhir("DELETE", `${r.resourceType}/${r.id}`);
  }
  const count = (type) => order.filter((r) => r.resourceType === type).length;
  const followUps = order.filter(
    (r) => r.resourceType === "Appointment" && r.supportingInformation?.length,
  );
  console.log(
    `${dryRun ? "would clear" : "cleared"} ${date}: ${count("Appointment")} appointments (${followUps.length} follow-ups), ` +
      `${count("Encounter")} encounters, ${count("Observation")} observations, ` +
      `${count("DocumentReference")} notes, ${count("Condition")} conditions, ` +
      `${count("ServiceRequest")} service requests, ` +
      `${count("MedicationRequest")} medication requests, ${count("Invoice")} invoices ` +
      `(${order.length} ${dryRun ? "to delete" : "deleted"})`,
  );
}

async function main() {
  const { date, clear: wantClear, dryRun } = parseArgs();
  if (wantClear) await clear(date, { dryRun });
  else await seedDemoDay(date);
}

main().catch((error) => {
  console.error(`seed-demo-day failed: ${scrub(error.message)}`);
  process.exit(1);
});
