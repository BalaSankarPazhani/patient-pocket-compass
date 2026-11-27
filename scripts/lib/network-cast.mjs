// Swasthya's local records of network patients (spec 10 B): what seed-network-cast.mjs writes,
// shared with nightly.mjs, which restores them (spec 12 0.2). Node built-ins only.
import { buildConsent, toClinicIso } from "./consent.mjs";
import { CAST_TAG, MRN_SYSTEM, PHOTO_ORIGIN, demoMobile, demoTelecom } from "./demo-cast.mjs";
import { ID_SYSTEM } from "./fhir.mjs";

export const ABHA_SYSTEM = "https://phoenix-clinic.lovable.app/id/abha-demo";
export const CLAUDIO_PONTI = "a37c4936-6a9d-43bd-9f2f-45ee72818a46";

/** The local records (spec 10 B1). `networkFile` finds the Synthea record in the photo manifest. */
export const LOCAL_CAST = [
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
export const SEED_CHOICE = {
  classes: ["conditions", "medicines", "labs"],
  details: ["name", "birthDate", "gender"],
  from: "all",
  duration: "30d",
  leaveOutSensitive: true,
  agreedBy: { kind: "patient" },
};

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
export const same = (a, b) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));

/** The local Patient as seeded for a LOCAL_CAST entry, from the network record. */
export function localPatient(entry, network, clinic, existingId) {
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

/** The seeded consent's identifier for a local record (by its MRN). */
export function seedConsentIdentifier(local) {
  const mrn =
    local.identifier.find((i) => i.system === MRN_SYSTEM)?.value ?? local.identifier[0].value;
  return { system: ID_SYSTEM, value: `consent/${mrn}/seed` };
}

/** True when the seeded consent is active and still in force `marginMs` from now. */
export function seedConsentInForce(current, now, marginMs) {
  const end = Date.parse(current?.provision?.period?.end ?? "");
  return current?.status === "active" && end > now.getTime() + marginMs;
}

/** The seeded Consent (30 days from `now`) and the AuditEvent that records it. */
export function seedConsentResources(local, clinic, now, denyCodes) {
  const identifier = seedConsentIdentifier(local);
  const patientRef = { reference: `Patient/${local.id}` };
  const consent = {
    ...buildConsent({
      choice: SEED_CHOICE,
      patient: patientRef,
      performer: patientRef,
      organization: clinic.organization,
      now,
      denyCodes,
      identifier,
    }),
    meta: { tag: [CAST_TAG] },
  };
  const audit = {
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
  };
  return { consent, audit };
}
