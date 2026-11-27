#!/usr/bin/env node
// Creates Swasthya Clinic's own FHIR resources (Organization, Location, Practitioners,
// PractitionerRoles) once, then sets the demo letterhead and opening hours (spec 07 D4).
// Idempotent: each is a conditional create on its identifier, and the letterhead/hours are
// written only where they differ (PUT with If-Match), so a second run changes nothing. Re-running
// restores the seeded letterhead and hours after a test edited them in Settings.
//
//   set -a; source .env.local; set +a
//   node scripts/seed-clinic.mjs [--payment-qr] [--signature] [--dry-run] [--hours-only]
//
// --dry-run lists the letterhead/doctor/hours updates it would make, and makes none.
// --hours-only writes only the opening hours (leaves a letterhead edited in Settings alone).
//
// --payment-qr also uploads scripts/assets/demo-upi-qr.png as the clinic's payment QR: a
// non-decodable placeholder with a DEMO band ("not a real payee"). Never upload a real UPI QR to
// the shared tenant. Skipped when the stored QR already has the same bytes.
//
// --signature uploads scripts/assets/demo-signature.png (an invented scribble with "Demo
// signature" on it) as Dr. Anu's signature (spec 08 F5): a restricted Binary (meta.security R,
// securityContext → her Practitioner) the proxy never serves to the front desk. Never upload a
// real person's signature to the shared tenant. Skipped when the stored one has the same bytes.
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { ID_SYSTEM, ensureByIdentifier, fhir, scrub } from "./lib/fhir.mjs";

const SD = "https://phoenix-clinic.lovable.app/StructureDefinition/";
const REGISTRATION_SYSTEM = "https://phoenix-clinic.lovable.app/id/registration";

/**
 * The demo letterhead. No phone, email or social links: any real-looking handle could belong to
 * someone. The website is on the reserved .example domain.
 */
function withDemoLetterhead(org) {
  const telecom = (org.telecom ?? []).filter(
    (t) => t.system !== "phone" && t.system !== "email" && t.system !== "url",
  );
  return {
    ...org,
    alias: ["Swasthya"],
    address: [
      {
        use: "work",
        line: ["7, Kolam Street (demo)", "White Town"],
        city: "Puducherry",
        postalCode: "605001",
        state: "Puducherry",
        country: "IN",
      },
    ],
    telecom: [...telecom, { system: "url", value: "https://swasthya-clinic.example", rank: 1 }],
    extension: [
      ...(org.extension ?? []).filter((e) => e.url !== `${SD}tagline`),
      { url: `${SD}tagline`, valueString: "Family medicine, White Town" },
    ],
  };
}

function withDemoDoctor(practitioner) {
  return {
    ...practitioner,
    identifier: [
      ...(practitioner.identifier ?? []).filter((i) => i.system !== REGISTRATION_SYSTEM),
      {
        system: REGISTRATION_SYSTEM,
        value: "DEMO-0001",
        type: { text: "Medical council registration" },
      },
    ],
    qualification: [{ code: { text: "MBBS" } }, { code: { text: "MD (General Medicine)" } }],
  };
}

const MON_SAT = ["mon", "tue", "wed", "thu", "fri", "sat"];

// Sunday mornings too (spec 12): the nightly job seeds a working morning every day, so the demo
// clock, booking slots and walk-ins agree on a seeded Sunday.
function withDemoHours(location) {
  return {
    ...location,
    hoursOfOperation: [
      { daysOfWeek: [...MON_SAT, "sun"], openingTime: "09:00:00", closingTime: "13:00:00" },
      { daysOfWeek: MON_SAT, openingTime: "17:00:00", closingTime: "20:00:00" },
    ],
    availabilityExceptions: "Closed on public holidays",
  };
}

const QR_URL = `${SD}payment-qr`;

/** The demo QR, in one transaction: POST Binary + PUT Organization (+ DELETE the old Binary). */
async function ensureDemoQr(org) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const png = await readFile(path.join(root, "scripts/assets/demo-upi-qr.png"));
  const old = org.extension?.find((e) => e.url === QR_URL)?.valueAttachment?.url;
  if (old && /^Binary\/[A-Za-z0-9\-.]+$/.test(old)) {
    const { body } = await fhir("GET", old, { allowStatus: [404, 410] });
    if (body?.data && Buffer.from(body.data, "base64").equals(png)) {
      console.log("same    payment QR (Binary)");
      return;
    }
  }
  const placeholder = `urn:uuid:${randomUUID()}`;
  const next = {
    ...org,
    extension: [
      ...(org.extension ?? []).filter((e) => e.url !== QR_URL),
      {
        url: QR_URL,
        valueAttachment: {
          contentType: "image/png",
          url: placeholder,
          title: "Demo UPI QR (placeholder, not a real payee)",
          creation: new Date().toISOString(),
        },
      },
    ],
  };
  await fhir("POST", "", {
    body: {
      resourceType: "Bundle",
      type: "transaction",
      entry: [
        {
          fullUrl: placeholder,
          resource: {
            resourceType: "Binary",
            contentType: "image/png",
            data: png.toString("base64"),
          },
          request: { method: "POST", url: "Binary" },
        },
        {
          fullUrl: `Organization/${org.id}`,
          resource: next,
          request: {
            method: "PUT",
            url: `Organization/${org.id}`,
            ifMatch: `W/"${org.meta?.versionId}"`,
          },
        },
        ...(old && /^Binary\//.test(old) ? [{ request: { method: "DELETE", url: old } }] : []),
      ],
    },
  });
  console.log("updated payment QR (demo placeholder)");
}

const SIGNATURE_URL = `${SD}signature`;

/**
 * The demo signature, in one transaction: POST the restricted Binary + PUT the Practitioner
 * (+ DELETE the old Binary).
 */
async function ensureDemoSignature(doctor) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const png = await readFile(path.join(root, "scripts/assets/demo-signature.png"));
  const old = doctor.extension?.find((e) => e.url === SIGNATURE_URL)?.valueAttachment?.url;
  if (old && /^Binary\/[A-Za-z0-9\-.]+$/.test(old)) {
    const { body } = await fhir("GET", old, { allowStatus: [404, 410] });
    const restricted = body?.meta?.security?.some((s) => s.code === "R");
    if (restricted && body?.data && Buffer.from(body.data, "base64").equals(png)) {
      console.log("same    signature (restricted Binary)");
      return;
    }
  }
  const placeholder = `urn:uuid:${randomUUID()}`;
  const next = {
    ...doctor,
    extension: [
      ...(doctor.extension ?? []).filter((e) => e.url !== SIGNATURE_URL),
      {
        url: SIGNATURE_URL,
        valueAttachment: {
          contentType: "image/png",
          url: placeholder,
          title: "Signature",
          creation: new Date().toISOString(),
        },
      },
    ],
  };
  await fhir("POST", "", {
    body: {
      resourceType: "Bundle",
      type: "transaction",
      entry: [
        {
          fullUrl: placeholder,
          resource: {
            resourceType: "Binary",
            meta: {
              security: [
                {
                  system: "http://terminology.hl7.org/CodeSystem/v3-Confidentiality",
                  code: "R",
                  display: "restricted",
                },
              ],
            },
            securityContext: { reference: `Practitioner/${doctor.id}` },
            contentType: "image/png",
            data: png.toString("base64"),
          },
          request: { method: "POST", url: "Binary" },
        },
        {
          fullUrl: `Practitioner/${doctor.id}`,
          resource: next,
          request: {
            method: "PUT",
            url: `Practitioner/${doctor.id}`,
            ifMatch: `W/"${doctor.meta?.versionId}"`,
          },
        },
        ...(old && /^Binary\//.test(old) ? [{ request: { method: "DELETE", url: old } }] : []),
      ],
    },
  });
  console.log("updated signature (demo, restricted)");
}

/** JSON with object keys sorted: the server may return keys in another order. */
const canonical = (v) =>
  Array.isArray(v)
    ? `[${v.map(canonical).join(",")}]`
    : v && typeof v === "object"
      ? `{${Object.keys(v)
          .sort()
          .map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`)
          .join(",")}}`
      : JSON.stringify(v);

/** PUT `next` with If-Match when it differs from `current` (ignoring meta). */
const DRY_RUN = process.argv.includes("--dry-run");
const HOURS_ONLY = process.argv.includes("--hours-only");

async function update(label, current, next) {
  const strip = ({ meta: _m, ...rest }) => canonical(rest);
  if (strip(current) === strip(next)) {
    console.log(`same    ${label}`);
    return current;
  }
  if (DRY_RUN) {
    console.log(`would update ${label}`);
    return current;
  }
  const { body } = await fhir("PUT", `${current.resourceType}/${current.id}`, {
    body: next,
    headers: {
      "if-match": `W/"${current.meta?.versionId}"`,
      prefer: "return=representation",
    },
  });
  console.log(`updated ${label}`);
  return body;
}

const ident = (value) => [{ system: ID_SYSTEM, value }];
const ref = (resource) => ({ reference: `${resource.resourceType}/${resource.id}` });

async function ensure(label, value, resource) {
  const { outcome, resource: saved } = await ensureByIdentifier(
    { ...resource, identifier: ident(value) },
    ID_SYSTEM,
    value,
  );
  if (!saved?.id) throw new Error(`${label}: no id came back`);
  console.log(`${outcome.padEnd(7)} ${saved.resourceType}/${saved.id}  (${value})`);
  return saved;
}

async function main() {
  const org = await ensure("Organization", "swasthya-clinic", {
    resourceType: "Organization",
    active: true,
    name: "Swasthya Clinic",
    address: [
      { text: "Pondicherry, India", city: "Pondicherry", state: "Puducherry", country: "IN" },
    ],
  });

  const opd = await ensure("Location", "swasthya-opd", {
    resourceType: "Location",
    status: "active",
    name: "Swasthya Clinic OPD",
    managingOrganization: { ...ref(org), display: "Swasthya Clinic" },
  });

  const anu = await ensure("Practitioner", "anu-darshini", {
    resourceType: "Practitioner",
    active: true,
    name: [{ use: "official", prefix: ["Dr."], given: ["Anu"], family: "Darshini" }],
    gender: "female",
  });

  const sheikh = await ensure("Practitioner", "sheikh-rahman", {
    resourceType: "Practitioner",
    active: true,
    name: [{ use: "official", prefix: ["Mr."], given: ["Sheikh"], family: "Rahman" }],
    gender: "male",
  });

  const roleBase = {
    resourceType: "PractitionerRole",
    active: true,
    organization: { ...ref(org), display: "Swasthya Clinic" },
    location: [{ ...ref(opd), display: "Swasthya Clinic OPD" }],
  };

  await ensure("PractitionerRole", "anu-darshini-doctor", {
    ...roleBase,
    practitioner: { ...ref(anu), display: "Dr. Anu Darshini" },
    code: [
      {
        coding: [
          {
            system: "http://terminology.hl7.org/CodeSystem/practitioner-role",
            code: "doctor",
            display: "Doctor",
          },
        ],
      },
    ],
  });

  await ensure("PractitionerRole", "sheikh-rahman-frontdesk", {
    ...roleBase,
    practitioner: { ...ref(sheikh), display: "Mr. Sheikh Rahman" },
    code: [{ text: "Front desk" }],
  });

  // Letterhead and opening hours (spec 07 D4).
  if (HOURS_ONLY) {
    await update("opening hours (Location)", opd, withDemoHours(opd));
    return;
  }
  const lettered = await update("letterhead (Organization)", org, withDemoLetterhead(org));
  const doctor = await update(
    "qualifications and registration (Practitioner)",
    anu,
    withDemoDoctor(anu),
  );
  await update("opening hours (Location)", opd, withDemoHours(opd));
  if (process.argv.includes("--payment-qr")) await ensureDemoQr(lettered);
  if (process.argv.includes("--signature")) await ensureDemoSignature(doctor);
}

main().catch((error) => {
  console.error(`seed-clinic failed: ${scrub(error.message)}`);
  process.exit(1);
});
