#!/usr/bin/env node
// Seeds Swasthya Clinic's own patients (the demo cast in scripts/demo-patients.json): Patient,
// Conditions, MedicationRequests, lab and smoking Observations, and past visits (a finished
// Encounter at the clinic with a full vital-signs set each). Invented people, invented records.
//
// Idempotent: every resource has an identifier derived from the cast data (the Patient its MRN,
// e.g. https://phoenix-clinic.lovable.app/mrn|SWC-0101). Per patient the script reads what is
// already there once, creates what is missing, updates what differs and leaves the rest, so a
// second run creates and changes nothing. Everything it writes is tagged
// https://phoenix-clinic.lovable.app/tag|demo-cast.
//
//   set -a; source .env.local; set +a
//   node scripts/seed-demo-patients.mjs           # create / update the cast
//   node scripts/seed-demo-patients.mjs --clear   # delete only demo-cast resources
import { clinicRefs } from "./lib/clinic.mjs";
import {
  MRN_SYSTEM,
  demoMobile,
  demoTelecom,
  loadCast,
  vitalSignObservations,
} from "./lib/demo-cast.mjs";
import { ID_SYSTEM, TAG_SYSTEM, fhir, scrub, searchAll } from "./lib/fhir.mjs";

const CAST_TAG = { system: TAG_SYSTEM, code: "demo-cast", display: "Phoenix demo cast" };
const META = { tag: [CAST_TAG] };
const PHOTO_ORIGIN = "https://phoenix-clinic.lovable.app";
const SNOMED = "http://snomed.info/sct";
const LOINC = "http://loinc.org";
const UCUM = "http://unitsofmeasure.org";
const VISIT_MINUTES = 15;
const CONCURRENCY = 6;
const q = encodeURIComponent;

const ident = (value) => [{ system: ID_SYSTEM, value }];
const slug = (s) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
const atClinic = (date, hhmm) => `${date}T${hhmm}:00+05:30`;
const hasCastTag = (r) =>
  r.meta?.tag?.some((t) => t.system === TAG_SYSTEM && t.code === "demo-cast");

/** Runs fn over items, at most `limit` at a time; results keep the input order. */
async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/** JSON with object keys sorted, so server and local copies compare regardless of key order. */
function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stable(value[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}
const sameContent = (a, b) => {
  const strip = ({ id: _id, meta: _meta, ...rest }) => rest;
  return stable(strip(a)) === stable(strip(b));
};

// ---------------------------------------------------------------------------------------------
// Resource builders (compact cast format → FHIR R4)

function patientResource(p, clinic) {
  const name = { use: "official", text: p.name.text, given: p.name.given };
  if (p.name.family) name.family = p.name.family;
  const resource = {
    resourceType: "Patient",
    meta: META,
    identifier: [{ system: MRN_SYSTEM, value: p.mrn }],
    active: true,
    name: [name],
    gender: p.gender,
    birthDate: p.birthDate,
    address: [{ text: p.address, city: "Puducherry", state: "Puducherry", country: "IN" }],
    photo: [{ url: `${PHOTO_ORIGIN}/photos/${p.photo}`, contentType: "image/webp" }],
    // Emails only on the reserved example.com domain. Mobiles in the 5-series (+91 50000 0xxxx):
    // no Indian mobile starts with 5, so no real person is reached (demoMobile, lib/demo-cast.mjs).
    ...demoTelecom(demoMobile(p.mrn), p.email),
    generalPractitioner: [clinic.doctor],
    managingOrganization: clinic.organization,
  };
  if (p.contact) {
    const [relationship, ...rest] = p.contact.split(":");
    resource.contact = [
      { relationship: [{ text: relationship.trim() }], name: { text: rest.join(":").trim() } },
    ];
  }
  return resource;
}

function conditionResource(p, c, subject, clinic, { withCoding }) {
  return {
    resourceType: "Condition",
    meta: META,
    identifier: ident(`${p.mrn}/condition/${c.code}`),
    clinicalStatus: {
      coding: [
        { system: "http://terminology.hl7.org/CodeSystem/condition-clinical", code: c.status },
      ],
    },
    verificationStatus: {
      coding: [
        {
          system: "http://terminology.hl7.org/CodeSystem/condition-ver-status",
          code: "confirmed",
        },
      ],
    },
    category: [
      {
        coding: [
          {
            system: "http://terminology.hl7.org/CodeSystem/condition-category",
            code: "problem-list-item",
            display: "Problem List Item",
          },
        ],
      },
    ],
    code: withCoding
      ? { coding: [{ system: SNOMED, code: c.code }], text: c.text }
      : { text: c.text },
    subject,
    onsetDateTime: c.onset,
    ...(c.abated ? { abatementDateTime: c.abated } : {}),
    recorder: clinic.doctor,
    ...(c.note ? { note: [{ text: c.note }] } : {}),
  };
}

function medicationResource(p, m, subject, clinic) {
  return {
    resourceType: "MedicationRequest",
    meta: META,
    identifier: ident(`${p.mrn}/medication/${slug(m.text)}`),
    status: m.status,
    intent: "order",
    medicationCodeableConcept: { text: m.text },
    subject,
    authoredOn: m.since,
    requester: clinic.doctor,
    dosageInstruction: [{ text: m.dosage }],
    ...(m.note ? { note: [{ text: m.note }] } : {}),
  };
}

const INTERPRETATION = { H: "High", L: "Low" };

function labResource(p, l, subject) {
  return {
    resourceType: "Observation",
    meta: META,
    identifier: ident(`${p.mrn}/lab/${l.code}/${l.date}`),
    status: "final",
    category: [
      {
        coding: [
          {
            system: "http://terminology.hl7.org/CodeSystem/observation-category",
            code: "laboratory",
            display: "Laboratory",
          },
        ],
      },
    ],
    code: { coding: [{ system: LOINC, code: l.code }], text: l.text },
    subject,
    effectiveDateTime: l.date,
    valueQuantity: { value: l.value, unit: l.unit, system: UCUM, code: l.unit },
    ...(l.flag
      ? {
          interpretation: [
            {
              coding: [
                {
                  system: "http://terminology.hl7.org/CodeSystem/v3-ObservationInterpretation",
                  code: l.flag,
                  display: INTERPRETATION[l.flag],
                },
              ],
            },
          ],
        }
      : {}),
  };
}

function smokingResource(p, subject) {
  // Recorded at the most recent visit.
  const last = [...p.vitals].sort((a, b) => a.date.localeCompare(b.date)).at(-1);
  return {
    resourceType: "Observation",
    meta: META,
    identifier: ident(`${p.mrn}/smoking`),
    status: "final",
    category: [
      {
        coding: [
          {
            system: "http://terminology.hl7.org/CodeSystem/observation-category",
            code: "social-history",
            display: "Social History",
          },
        ],
      },
    ],
    code: {
      coding: [{ system: LOINC, code: "72166-2", display: "Tobacco smoking status" }],
      text: "Tobacco smoking status",
    },
    subject,
    ...(last ? { effectiveDateTime: atClinic(last.date, "10:00") } : {}),
    valueCodeableConcept: { text: p.smoking },
  };
}

function visitEncounter(p, date, subject, clinic) {
  return {
    resourceType: "Encounter",
    meta: META,
    identifier: ident(`${p.mrn}/visit/${date}`),
    status: "finished",
    class: {
      system: "http://terminology.hl7.org/CodeSystem/v3-ActCode",
      code: "AMB",
      display: "ambulatory",
    },
    subject,
    participant: [{ individual: clinic.doctor }],
    period: { start: atClinic(date, "10:00"), end: atClinic(date, `10:${VISIT_MINUTES}`) },
    location: [{ location: clinic.location }],
    serviceProvider: clinic.organization,
  };
}

// ---------------------------------------------------------------------------------------------
// Create / update / keep

const identifierKey = (r) =>
  r.identifier?.find((i) => i.system === ID_SYSTEM || i.system === MRN_SYSTEM)?.value;

/**
 * Makes the server match `desired`, using `existing` (by identifier value) from an earlier
 * search. Returns { outcome: "created" | "updated" | "unchanged", resource }.
 */
async function upsert(desired, existing) {
  const key = identifierKey(desired);
  const found = existing.get(key);
  if (found) {
    if (sameContent(found, desired)) return { outcome: "unchanged", resource: found };
    const { body } = await fhir("PUT", `${desired.resourceType}/${found.id}`, {
      body: { ...desired, id: found.id },
      headers: { prefer: "return=representation" },
    });
    return { outcome: "updated", resource: body };
  }
  const system = desired.identifier[0].system;
  const { status, body } = await fhir("POST", desired.resourceType, {
    body: desired,
    headers: { prefer: "return=representation", "if-none-exist": `identifier=${system}|${key}` },
  });
  if (status !== 201) {
    // Created between our search and now (e.g. two runs at once): leave it to the next run.
    return { outcome: "unchanged", resource: body };
  }
  return { outcome: "created", resource: body };
}

/** Existing demo-cast resources of one type for a patient, keyed by identifier value. */
async function existingFor(type, patientId) {
  const param = type === "Encounter" || type === "Observation" ? "subject" : "patient";
  const found = await searchAll(
    `${type}?${param}=Patient/${q(patientId)}&_tag=${q(`${TAG_SYSTEM}|demo-cast`)}&_count=200`,
  );
  return new Map(found.map((r) => [identifierKey(r), r]).filter(([k]) => k));
}

function tally(counts, label, outcome) {
  counts[label] ??= { created: 0, updated: 0, unchanged: 0 };
  counts[label][outcome] += 1;
  counts.total[outcome] += 1;
}

async function seedPatient(p, clinic, counts, droppedCodes) {
  const patientDesired = patientResource(p, clinic);
  const search = await fhir("GET", `Patient?identifier=${q(`${MRN_SYSTEM}|${p.mrn}`)}`);
  const current = search.body?.entry?.[0]?.resource;
  const patientMap = new Map(current ? [[p.mrn, current]] : []);
  const pat = await upsert(patientDesired, patientMap);
  tally(counts, "Patient", pat.outcome);
  const patientId = pat.resource.id;
  const subject = { reference: `Patient/${patientId}`, display: p.name.text };

  const [conds, meds, obs, encs] = await Promise.all(
    ["Condition", "MedicationRequest", "Observation", "Encounter"].map((t) =>
      existingFor(t, patientId),
    ),
  );

  // Past visits first: their Observations reference the Encounter.
  const visits = await mapLimit(p.vitals, CONCURRENCY, async (v) => {
    const r = await upsert(visitEncounter(p, v.date, subject, clinic), encs);
    tally(counts, "Encounter", r.outcome);
    return { v, encounter: { reference: `Encounter/${r.resource.id}` } };
  });

  const jobs = [];
  for (const c of p.conditions) {
    jobs.push(async () => {
      const existing = conds.get(`${p.mrn}/condition/${c.code}`);
      // Keep the coding only while the server accepts it (or already dropped it before).
      const hadNoCoding = existing && !existing.code?.coding?.length;
      try {
        const r = await upsert(
          conditionResource(p, c, subject, clinic, { withCoding: !hadNoCoding }),
          conds,
        );
        if (hadNoCoding) droppedCodes.push(`${p.mrn} ${c.code} ${c.text} (dropped earlier)`);
        return ["Condition", r.outcome];
      } catch (error) {
        if (hadNoCoding || !/HTTP 4\d\d/.test(error.message)) throw error;
        droppedCodes.push(`${p.mrn} ${c.code} ${c.text}: ${scrub(error.message)}`);
        const r = await upsert(
          conditionResource(p, c, subject, clinic, { withCoding: false }),
          conds,
        );
        return ["Condition", r.outcome];
      }
    });
  }
  for (const m of p.medications) {
    jobs.push(async () => [
      "MedicationRequest",
      (await upsert(medicationResource(p, m, subject, clinic), meds)).outcome,
    ]);
  }
  for (const l of p.labs ?? []) {
    jobs.push(async () => [
      "Observation (lab)",
      (await upsert(labResource(p, l, subject), obs)).outcome,
    ]);
  }
  if (p.smoking) {
    jobs.push(async () => [
      "Observation (smoking)",
      (await upsert(smokingResource(p, subject), obs)).outcome,
    ]);
  }
  for (const { v, encounter } of visits) {
    const set = vitalSignObservations({
      v,
      heightCm: p.heightCm,
      when: atClinic(v.date, "10:00"),
      subject,
      encounter,
      meta: META,
      identifier: (code) => ident(`${p.mrn}/vitals/${v.date}/${code}`),
    });
    for (const o of set) {
      jobs.push(async () => ["Observation (vitals)", (await upsert(o, obs)).outcome]);
    }
  }
  for (const [label, outcome] of await mapLimit(jobs, CONCURRENCY, (job) => job())) {
    tally(counts, label, outcome);
  }

  console.log(`${pat.outcome.padEnd(9)} ${p.mrn} Patient/${patientId}  ${p.name.text}`);
}

async function seed() {
  const cast = await loadCast();
  const clinic = await clinicRefs();
  const counts = { total: { created: 0, updated: 0, unchanged: 0 } };
  const droppedCodes = [];
  for (const p of cast.patients) await seedPatient(p, clinic, counts, droppedCodes);

  console.log("");
  for (const [label, c] of Object.entries(counts)) {
    if (label === "total") continue;
    console.log(
      `${label.padEnd(22)} created ${String(c.created).padStart(3)}  updated ${String(c.updated).padStart(3)}  unchanged ${String(c.unchanged).padStart(3)}`,
    );
  }
  const t = counts.total;
  console.log(
    `${"total".padEnd(22)} created ${String(t.created).padStart(3)}  updated ${String(t.updated).padStart(3)}  unchanged ${String(t.unchanged).padStart(3)}`,
  );
  if (droppedCodes.length) {
    console.log("\nSNOMED codes the server rejected (kept the text, dropped the coding):");
    for (const d of droppedCodes) console.log(`  ${d}`);
  }
}

// ---------------------------------------------------------------------------------------------
// --clear: only demo-cast resources, children before the Patients they reference.

async function clear() {
  const tag = q(`${TAG_SYSTEM}|demo-cast`);
  const order = ["Observation", "MedicationRequest", "Condition", "Encounter", "Patient"];
  for (const type of order) {
    const found = await searchAll(`${type}?_tag=${tag}&_count=200`);
    const mine = found.filter(hasCastTag); // re-check the tag on every resource
    await mapLimit(mine, CONCURRENCY, async (r) => {
      try {
        await fhir("DELETE", `${type}/${r.id}`);
      } catch (error) {
        throw new Error(
          `${error.message}\nSomething without the demo-cast tag still references ${type}/${r.id} ` +
            "(e.g. a demo day: run seed-demo-day.mjs <date> --clear first). Stopped here; only " +
            "demo-cast resources were deleted.",
        );
      }
    });
    console.log(`deleted ${String(mine.length).padStart(3)} ${type}`);
  }
}

async function main() {
  const args = process.argv.slice(2);
  const unknown = args.filter((a) => a !== "--clear");
  if (unknown.length) throw new Error(`unknown argument ${unknown[0]}`);
  if (args.includes("--clear")) await clear();
  else await seed();
}

main().catch((error) => {
  console.error(`seed-demo-patients failed: ${scrub(error.message)}`);
  process.exit(1);
});
