// The demo cast (scripts/demo-patients.json): loading it, finding its patients on the server and
// building vital-sign Observations in the same shape as the Synthea data the details page reads.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { fhir } from "./fhir.mjs";

export const MRN_SYSTEM = "https://phoenix-clinic.lovable.app/mrn";
export const CAST_TAG = {
  system: "https://phoenix-clinic.lovable.app/tag",
  code: "demo-cast",
  display: "Phoenix demo cast",
};
export const PHOTO_ORIGIN = "https://phoenix-clinic.lovable.app";
const LOINC = "http://loinc.org";
const UCUM = "http://unitsofmeasure.org";

const here = path.dirname(fileURLToPath(import.meta.url));

/**
 * The demo's mobile number for an MRN, in the 5-series: +91 50000 0xxxx, where xxxx is the MRN's
 * number (SWC-0412 → "+915000000412"). Indian mobile numbers start with 6–9, so no real person is
 * reached if someone dials one. The app keeps such a number only when it is saved back unchanged
 * (createPatientFormSchema's keepMobile); a typed number must still start with 6–9.
 */
export function demoMobile(mrn) {
  const m = /^SWC-(\d{4})$/.exec(mrn ?? "");
  return m ? `+91500000${m[1]}` : null;
}

/** Every cast member has a mobile; about half the generated history patients do (even MRNs). */
export const historyHasMobile = (mrn) => /^SWC-\d{4}$/.test(mrn) && Number(mrn.slice(4)) % 2 === 0;

/** Patient.telecom for the demo: the mobile (when given) and the example.com email, or none. */
export function demoTelecom(mobile, email) {
  const telecom = [];
  if (mobile) telecom.push({ system: "phone", use: "mobile", value: mobile });
  if (email) telecom.push({ system: "email", value: email });
  return telecom.length ? { telecom } : {};
}

/** A cast member's Patient (scripts/demo-patients.json entry → FHIR R4), as the seed writes it. */
export function castPatientResource(p, clinic) {
  const name = { use: "official", text: p.name.text, given: p.name.given };
  if (p.name.family) name.family = p.name.family;
  const resource = {
    resourceType: "Patient",
    meta: { tag: [CAST_TAG] },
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

export async function loadCast() {
  return JSON.parse(await readFile(path.join(here, "..", "demo-patients.json"), "utf8"));
}

/** The display name the app shows: name.text, else given + family. */
export function displayName(patient) {
  const n = patient?.name?.[0];
  return n?.text?.trim() || [...(n?.given ?? []), n?.family ?? ""].join(" ").trim();
}

/** The server's Patient for a cast MRN, or null when it has not been seeded. */
export async function findCastPatient(mrn) {
  const { body } = await fhir(
    "GET",
    `Patient?identifier=${encodeURIComponent(`${MRN_SYSTEM}|${mrn}`)}`,
  );
  return body?.entry?.[0]?.resource ?? null;
}

const VITAL_SIGNS_CATEGORY = [
  {
    coding: [
      {
        system: "http://terminology.hl7.org/CodeSystem/observation-category",
        code: "vital-signs",
        display: "Vital signs",
      },
    ],
  },
];

const loinc = (code, display) => ({ coding: [{ system: LOINC, code, display }], text: display });
const qty = (value, unit) => ({ value, unit, system: UCUM, code: unit });

/** BMI from weight (kg) and height (cm), one decimal. */
export function bmi(weightKg, heightCm) {
  const m = heightCm / 100;
  return Math.round((weightKg / (m * m)) * 10) / 10;
}

/**
 * One full set of vital-sign Observations (BP panel 85354-9 with 8480-6/8462-4, heart rate,
 * temperature, respiratory rate, SpO2, weight, height and computed BMI).
 * `v` is { sys, dia, hr, temp, rr, spo2, wt }. `identifier(loinc)` may return an identifier
 * array for each Observation, or undefined for none.
 */
export function vitalSignObservations({ v, heightCm, when, subject, encounter, meta, identifier }) {
  const base = (code) => ({
    resourceType: "Observation",
    ...(meta ? { meta } : {}),
    ...(identifier ? { identifier: identifier(code) } : {}),
    status: "final",
    category: VITAL_SIGNS_CATEGORY,
    subject,
    ...(encounter ? { encounter } : {}),
    effectiveDateTime: when,
  });
  const single = (code, display, value, unit) => ({
    ...base(code),
    code: loinc(code, display),
    valueQuantity: qty(value, unit),
  });
  return [
    {
      ...base("85354-9"),
      code: loinc("85354-9", "Blood pressure panel with all children optional"),
      component: [
        { code: loinc("8480-6", "Systolic blood pressure"), valueQuantity: qty(v.sys, "mm[Hg]") },
        { code: loinc("8462-4", "Diastolic blood pressure"), valueQuantity: qty(v.dia, "mm[Hg]") },
      ],
    },
    single("8867-4", "Heart rate", v.hr, "/min"),
    single("8310-5", "Body temperature", v.temp, "Cel"),
    single("9279-1", "Respiratory rate", v.rr, "/min"),
    single("59408-5", "Oxygen saturation in Arterial blood by Pulse oximetry", v.spo2, "%"),
    single("29463-7", "Body weight", v.wt, "kg"),
    single("8302-2", "Body height", heightCm, "cm"),
    single("39156-5", "Body mass index (BMI) [Ratio]", bmi(v.wt, heightCm), "kg/m2"),
  ];
}
