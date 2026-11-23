// The patient's consent as FHIR R4 Consent, for the demo seed (seed-network-cast.mjs). The app
// builds the same resource in src/lib/consent.ts (POST /api/consent); consent-seed.test.mjs keeps
// the two identical. Node built-ins only.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const OFFSET_MIN = 330; // Asia/Kolkata, no DST
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const pad = (n) => String(n).padStart(2, "0");

export function toClinicIso(d) {
  const w = new Date(d.getTime() + OFFSET_MIN * MINUTE);
  return (
    `${w.getUTCFullYear()}-${pad(w.getUTCMonth() + 1)}-${pad(w.getUTCDate())}` +
    `T${pad(w.getUTCHours())}:${pad(w.getUTCMinutes())}:${pad(w.getUTCSeconds())}+05:30`
  );
}
const clinicDate = (d) => toClinicIso(d).slice(0, 10);
function addDays(date, days) {
  const [y, m, d] = date.split("-").map(Number);
  const next = new Date(Date.UTC(y, m - 1, d) + days * DAY);
  return `${next.getUTCFullYear()}-${pad(next.getUTCMonth() + 1)}-${pad(next.getUTCDate())}`;
}

const CLASS_TYPES = {
  visits: "Encounter",
  conditions: "Condition",
  medicines: "MedicationRequest",
  labs: "Observation",
  allergies: "AllergyIntolerance",
  immunizations: "Immunization",
};
const CLASS_ORDER = ["visits", "conditions", "medicines", "labs", "allergies", "immunizations"];

/** The curated sensitive codes (src/data/network.json), as deny codes. */
export async function sensitiveCodes() {
  const network = JSON.parse(
    await readFile(path.join(here, "..", "..", "src", "data", "network.json"), "utf8"),
  );
  return network.sensitive.map(({ system, code, display }) => ({ system, code, display }));
}

function consentEnd(now, duration) {
  if (duration === "visit") return `${addDays(clinicDate(now), 1)}T00:00:00+05:30`;
  return toClinicIso(new Date(now.getTime() + (duration === "30d" ? 30 : 365) * DAY));
}

function dataFromDate(now, from) {
  if (from === "all") return null;
  const today = clinicDate(now);
  return addDays(today, from === "12m" ? -365 : from === "2y" ? -730 : -1826);
}

/** Same arguments and result as buildConsent in src/lib/consent.ts. */
export function buildConsent({
  choice,
  patient,
  performer,
  organization,
  now,
  denyCodes,
  identifier,
}) {
  const at = toClinicIso(now);
  const from = dataFromDate(now, choice.from);
  const types = [
    ...(choice.details.length ? ["Patient"] : []),
    ...CLASS_ORDER.filter((k) => choice.classes.includes(k)).map((k) => CLASS_TYPES[k]),
  ];
  return {
    resourceType: "Consent",
    ...(identifier ? { identifier: [{ ...identifier }] } : {}),
    status: "active",
    scope: {
      coding: [
        {
          system: "http://terminology.hl7.org/CodeSystem/consentscope",
          code: "patient-privacy",
          display: "Privacy Consent",
        },
      ],
    },
    category: [
      { coding: [{ system: "http://loinc.org", code: "59284-0", display: "Patient Consent" }] },
    ],
    patient: { ...patient },
    dateTime: at,
    performer: [{ ...performer }],
    organization: [{ ...organization }],
    policyRule: {
      coding: [
        {
          system: "https://phoenix-clinic.lovable.app/policy",
          code: "network-share-demo",
          display: "Phoenix demo: records from other facilities, for treatment, by consent",
        },
      ],
    },
    verification: [
      {
        extension: [
          {
            url: "https://phoenix-clinic.lovable.app/fhir/StructureDefinition/consent-verification-method",
            valueString: "approved at the clinic counter (assisted)",
          },
        ],
        verified: true,
        verifiedWith: { ...performer },
        verificationDate: at,
      },
    ],
    provision: {
      type: "permit",
      period: { start: at, end: consentEnd(now, choice.duration) },
      actor: [
        {
          role: {
            coding: [
              {
                system: "http://terminology.hl7.org/CodeSystem/v3-ParticipationType",
                code: "IRCP",
                display: "information recipient",
              },
            ],
          },
          reference: { ...organization },
        },
      ],
      purpose: [
        {
          system: "http://terminology.hl7.org/CodeSystem/v3-ActReason",
          code: "TREAT",
          display: "treatment",
        },
      ],
      class: types.map((code) => ({ system: "http://hl7.org/fhir/resource-types", code })),
      ...(from ? { dataPeriod: { start: from } } : {}),
      ...(choice.leaveOutSensitive && denyCodes.length
        ? {
            provision: [
              {
                type: "deny",
                code: denyCodes.map((c) => ({
                  coding: [
                    {
                      system: c.system,
                      code: c.code,
                      ...(c.display ? { display: c.display } : {}),
                    },
                  ],
                })),
              },
            ],
          }
        : {}),
    },
  };
}
