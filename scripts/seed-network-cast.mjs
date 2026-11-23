#!/usr/bin/env node
// Spec 10 B: who is Swasthya's patient. The challenge's Synthea patients stand for records at
// another facility in the health network (src/data/network.json); Swasthya keeps its own records.
//
// - Clarinda O'Connell and Ezekiel Walter visit Swasthya on demo days: each gets a LOCAL Swasthya
//   record (new MRN, managingOrganization = Swasthya, tag demo-cast, their photo, a Puducherry
//   address). Clarinda's is linked (Patient.link seealso → her Synthea record) with an active
//   Consent (conditions + medicines + labs, 30 days from seed time, approved at the counter), so
//   the doctor's "From other facilities" panel has something on demo day. Ezekiel's is not linked.
// - Claudio Maria Ponti is Swasthya's own patient: managingOrganization = Swasthya, only if the
//   record has none. Nothing else on it changes.
//
// Idempotent: creates what is missing, updates what differs, leaves the rest; the Consent is
// rewritten only when the seeded one is no longer in force. Reads Synthea resources, never writes
// them (refuses to). Everything it creates is tagged demo-cast.
//
//   set -a; source .env.local; set +a
//   node scripts/seed-network-cast.mjs --dry-run   # what it would do, writes nothing
//   node scripts/seed-network-cast.mjs
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { clinicRefs } from "./lib/clinic.mjs";
import { buildConsent, sensitiveCodes, toClinicIso } from "./lib/consent.mjs";
import { MRN_SYSTEM, demoMobile, demoTelecom } from "./lib/demo-cast.mjs";
import { ID_SYSTEM, TAG_SYSTEM, fhir, scrub } from "./lib/fhir.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CAST_TAG = { system: TAG_SYSTEM, code: "demo-cast", display: "Phoenix demo cast" };
const PHOTO_ORIGIN = "https://phoenix-clinic.lovable.app";
const ABHA_SYSTEM = "https://phoenix-clinic.lovable.app/id/abha-demo";
const CLAUDIO_PONTI = "a37c4936-6a9d-43bd-9f2f-45ee72818a46";
const q = encodeURIComponent;

/** The local records (spec 10 B1). `networkFile` finds the Synthea record in the photo manifest. */
const LOCAL_CAST = [
  {
    mrn: "SWC-0901",
    networkFile: "clarinda-oconnell.webp",
    abha: "clarinda.oconnell@sbx",
    address: "Heritage Town, Puducherry 605001",
    linkWithConsent: true,
  },
  {
    mrn: "SWC-0902",
    networkFile: "ezekiel-walter.webp",
    abha: null, // he never gave an ABHA
    address: "Muthialpet, Puducherry 605003",
    linkWithConsent: false,
  },
];

/** Clarinda's seeded consent: conditions, medicines and labs, sensitive records left out. */
const SEED_CHOICE = {
  classes: ["conditions", "medicines", "labs"],
  details: ["name", "birthDate", "gender"],
  from: "all",
  duration: "30d",
  leaveOutSensitive: true,
  agreedBy: { kind: "patient" },
};

const dryRun = process.argv.includes("--dry-run");
const unknown = process.argv.slice(2).filter((a) => a !== "--dry-run");
if (unknown.length) {
  console.error(`unknown argument ${unknown[0]}`);
  process.exit(2);
}

let networkIds = new Set();

/** Every write goes through here: never a network patient's record, nothing in a dry run. */
async function write(method, url, body, headers = {}) {
  const target = url.split("?")[0];
  if (
    [...networkIds].some(
      (id) => target.includes(id) || JSON.stringify(body).includes(`"id":"${id}"`),
    )
  ) {
    throw new Error(
      `refusing to write a network patient's record (${method} ${target.split("/")[0]})`,
    );
  }
  if (dryRun) return { status: 0, body: { ...body, id: body.id ?? "(new)" } };
  return fhir(method, url, { body, headers: { prefer: "return=representation", ...headers } });
}

/** JSON with keys sorted and meta dropped: server and local copies compare regardless of order. */
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value)
        .filter((k) => k !== "meta" && k !== "text")
        .sort()
        .map((k) => [k, canonical(value[k])]),
    );
  }
  return value;
}
const same = (a, b) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));

function localPatient(entry, network, clinic, existingId) {
  const n = network.name?.[0] ?? {};
  const given = [...(n.given ?? [])].slice(0, 1);
  const name = { use: "official", text: [...given, n.family ?? ""].join(" ").trim(), given };
  if (n.family) name.family = n.family;
  return {
    resourceType: "Patient",
    ...(existingId ? { id: existingId } : {}),
    meta: { tag: [CAST_TAG] },
    identifier: [
      { system: MRN_SYSTEM, value: entry.mrn },
      ...(entry.abha ? [{ system: ABHA_SYSTEM, value: entry.abha }] : []),
    ],
    active: true,
    name: [name],
    gender: network.gender,
    birthDate: network.birthDate,
    address: [{ text: entry.address, city: "Puducherry", state: "Puducherry", country: "IN" }],
    photo: [{ url: `${PHOTO_ORIGIN}/photos/${entry.networkFile}`, contentType: "image/webp" }],
    ...demoTelecom(demoMobile(entry.mrn), null),
    generalPractitioner: [clinic.doctor],
    managingOrganization: clinic.organization,
    ...(entry.linkWithConsent
      ? { link: [{ other: { reference: `Patient/${network.id}` }, type: "seealso" }] }
      : {}),
  };
}

async function ensureLocal(entry, manifest, clinic) {
  const m = manifest.find((x) => x.file === entry.networkFile);
  if (!m || !networkIds.has(m.patientId))
    throw new Error(`${entry.networkFile} isn't a network patient`);
  const network = (await fhir("GET", `Patient/${m.patientId}`)).body;
  const found =
    (await fhir("GET", `Patient?identifier=${q(`${MRN_SYSTEM}|${entry.mrn}`)}`)).body?.entry?.map(
      (e) => e.resource,
    ) ?? [];
  if (found.length > 1) throw new Error(`${entry.mrn} is on ${found.length} patients`);
  const existing = found[0];
  if (existing && networkIds.has(existing.id))
    throw new Error(`${entry.mrn} is on a network record`);
  const desired = localPatient(entry, network, clinic, existing?.id);
  let saved = existing;
  if (!existing) {
    saved = (
      await write("POST", "Patient", desired, {
        "if-none-exist": `identifier=${MRN_SYSTEM}|${entry.mrn}`,
      })
    ).body;
    console.log(`${dryRun ? "would create" : "created"} ${entry.mrn} ${desired.name[0].text}`);
  } else if (!same({ ...existing, meta: undefined }, { ...desired, meta: undefined })) {
    saved = (await write("PUT", `Patient/${existing.id}`, { ...desired, meta: existing.meta }))
      .body;
    console.log(`${dryRun ? "would update" : "updated"} ${entry.mrn} ${desired.name[0].text}`);
  } else {
    console.log(`unchanged ${entry.mrn} ${desired.name[0].text}`);
  }
  return { local: saved, network };
}

async function ensureConsent(local, clinic) {
  const identifier = { system: ID_SYSTEM, value: `consent/${local.identifier[0].value}/seed` };
  const found =
    (
      await fhir("GET", `Consent?identifier=${q(`${identifier.system}|${identifier.value}`)}`)
    ).body?.entry?.map((e) => e.resource) ?? [];
  const current = found[0];
  const now = new Date();
  const end = Date.parse(current?.provision?.period?.end ?? "");
  if (current?.status === "active" && end > now.getTime() + 24 * 3600_000) {
    console.log(
      `unchanged consent for ${identifier.value.split("/")[1]} (until ${current.provision.period.end.slice(0, 10)})`,
    );
    return;
  }
  const patientRef = { reference: `Patient/${local.id}` };
  const consent = {
    ...buildConsent({
      choice: SEED_CHOICE,
      patient: patientRef,
      performer: patientRef,
      organization: clinic.organization,
      now,
      denyCodes: await sensitiveCodes(),
      identifier,
    }),
    meta: { tag: [CAST_TAG] },
  };
  if (current) await write("PUT", `Consent/${current.id}`, { ...consent, id: current.id });
  else await write("POST", "Consent", consent);
  await write("POST", "AuditEvent", {
    resourceType: "AuditEvent",
    meta: { tag: [CAST_TAG] },
    type: {
      system: "http://terminology.hl7.org/CodeSystem/audit-event-type",
      code: "rest",
      display: "RESTful Operation",
    },
    subtype: [
      {
        system: "https://phoenix-clinic.lovable.app/audit",
        code: "consent",
        display: "Patient's consent to share recorded",
      },
    ],
    action: "U",
    recorded: toClinicIso(now),
    outcome: "0",
    outcomeDesc: "Seeded for the demo (spec 10 B1)",
    agent: [
      {
        type: { text: "Front desk" },
        who: {
          identifier: { system: ID_SYSTEM, value: "sheikh-rahman-frontdesk" },
          display: "Mr. Sheikh Rahman",
        },
        requestor: true,
      },
    ],
    source: { site: "Phoenix", observer: { display: "Phoenix" } },
    entity: [{ what: patientRef }],
  });
  console.log(
    `${dryRun ? "would write" : current ? "renewed" : "created"} consent for ${identifier.value.split("/")[1]}: ` +
      `${consent.provision.class.map((c) => c.code).join(", ")}; until ${consent.provision.period.end}`,
  );
}

async function ensureClaudio(clinic) {
  const claudio = (await fhir("GET", `Patient/${CLAUDIO_PONTI}`)).body;
  if (claudio.managingOrganization) {
    console.log("unchanged Claudio Maria Ponti (already has a managing organization)");
    return;
  }
  await write("PUT", `Patient/${CLAUDIO_PONTI}`, {
    ...claudio,
    managingOrganization: clinic.organization,
  });
  console.log(
    `${dryRun ? "would set" : "set"} Claudio Maria Ponti's managing organization to Swasthya Clinic`,
  );
}

async function main() {
  const network = JSON.parse(await readFile(path.join(root, "src/data/network.json"), "utf8"));
  networkIds = new Set(network.patients.map((p) => p.id));
  if (networkIds.has(CLAUDIO_PONTI)) throw new Error("Claudio Ponti must not be a network patient");
  const manifest = JSON.parse(
    await readFile(path.join(root, "public/photos/manifest.json"), "utf8"),
  );
  const clinic = await clinicRefs();
  if (dryRun) console.log("dry run: nothing is written");
  for (const entry of LOCAL_CAST) {
    const { local } = await ensureLocal(entry, manifest, clinic);
    if (entry.linkWithConsent && local?.id && local.id !== "(new)")
      await ensureConsent(local, clinic);
    else if (entry.linkWithConsent)
      console.log(`would create consent for ${entry.mrn} once it exists`);
  }
  await ensureClaudio(clinic);
}

main().catch((error) => {
  console.error(`seed-network-cast failed: ${scrub(error.message)}`);
  process.exit(1);
});
