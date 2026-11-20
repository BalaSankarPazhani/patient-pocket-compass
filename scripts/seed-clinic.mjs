#!/usr/bin/env node
// Creates Swasthya Clinic's own FHIR resources (Organization, Location, Practitioners,
// PractitionerRoles) once, then sets the demo letterhead and opening hours (spec 07 D4).
// Idempotent: each is a conditional create on its identifier, and the letterhead/hours are
// written only where they differ (PUT with If-Match), so a second run changes nothing. Re-running
// restores the seeded letterhead and hours after a test edited them in Settings.
//
//   set -a; source .env.local; set +a
//   node scripts/seed-clinic.mjs
import { ID_SYSTEM, ensureByIdentifier, fhir } from "./lib/fhir.mjs";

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

function withDemoHours(location) {
  return {
    ...location,
    hoursOfOperation: [
      { daysOfWeek: MON_SAT, openingTime: "09:00:00", closingTime: "13:00:00" },
      { daysOfWeek: MON_SAT, openingTime: "17:00:00", closingTime: "20:00:00" },
    ],
    availabilityExceptions: "Closed on public holidays",
  };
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
async function update(label, current, next) {
  const strip = ({ meta: _m, ...rest }) => canonical(rest);
  if (strip(current) === strip(next)) {
    console.log(`same    ${label}`);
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
  await update("letterhead (Organization)", org, withDemoLetterhead(org));
  await update("qualifications and registration (Practitioner)", anu, withDemoDoctor(anu));
  await update("opening hours (Location)", opd, withDemoHours(opd));
}

main().catch((error) => {
  console.error(`seed-clinic failed: ${error.message}`);
  process.exit(1);
});
