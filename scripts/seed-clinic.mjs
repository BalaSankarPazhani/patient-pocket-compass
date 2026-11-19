#!/usr/bin/env node
// Creates Swasthya Clinic's own FHIR resources (Organization, Location, Practitioners,
// PractitionerRoles) once. Idempotent: each is a conditional create on its identifier, so a
// second run reports "exists" for all six and changes nothing.
//
//   set -a; source .env.local; set +a
//   node scripts/seed-clinic.mjs
import { ID_SYSTEM, ensureByIdentifier } from "./lib/fhir.mjs";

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
}

main().catch((error) => {
  console.error(`seed-clinic failed: ${error.message}`);
  process.exit(1);
});
