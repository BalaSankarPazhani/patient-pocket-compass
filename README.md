# Phoenix — a clinic EHR on FHIR R4

**One doctor. One front desk. A paper register.** Phoenix runs the whole day of a single-doctor family clinic —
the front desk, the doctor, the prescription, the follow-up and the owner's view of the practice — with every
record stored as plain FHIR R4 on the Medblocks challenge server. No other database.

**[Live app](https://phoenix-clinic.lovable.app)** · **[Tour and demo video](https://phoenix-clinic.lovable.app/tour)**
(no sign-in needed) · **[Documentation](docs/README.md)** · **[Changelog](CHANGELOG.md)**

> All data is synthetic. The demo clinic is **Swasthya Clinic, Puducherry**, with Dr. Anu Darshini and
> Mr. Sheikh Rahman at the front desk. The challenge's ten Synthea patients play "another hospital" in India's
> health network (ABDM): the clinic sees their records only with the patient's consent.

## Who it is for

Small clinics in tier-2 India and in Liberia: one doctor, one person at the desk, a paper register and a
prescription pad. The queue is shouted across the room, follow-ups are forgotten, there is no history across
visits, and a prescription slip is easy to fake.

## What it does

| Who | What Phoenix gives them |
| --- | --- |
| **Front desk** | Register and check in, vitals with out-of-range flags (Asian BMI cut-offs), a live queue in lanes, checkout and printing, follow-up calls |
| **Doctor** | Today's vitals beside the last visit, simple rule-based reminders, the whole visit finished in one panel (Indian 1-0-1 dosing), a signed prescription |
| **Pharmacist** | Checks the code on any slip at `/verify` — a changed slip fails |
| **Owner** | Practice: visits, new patients, waits, no-shows, follow-ups kept and collections, against the period before |
| **Patient** | Records from another hospital through their ABHA ID, a code sent to their phone and a time-limited consent they can withdraw |

## How it uses FHIR

- **The queue is one search:** Appointments with their Patients, Encounters and vitals through `_include` and
  `_revinclude` — about 10 KB on the wire.
- **Finishing a visit is one transaction Bundle:** Encounter, Conditions, MedicationRequests, ServiceRequests and a
  DocumentReference note save together or not at all.
- **Prescriptions are signed:** a Provenance with a server-side HMAC; `/verify` checks the code on the slip.
- **Sharing is a FHIR Consent:** purpose of use, a 30-day period and a deny list of sensitive codes, checked on the
  server on every read; every access is an AuditEvent.
- **The FHIR token never reaches the browser:** a server proxy (`/api/fhir/*`) adds it and decides what each role
  may see. The front desk never receives a diagnosis.

Resources: Patient, Practitioner, PractitionerRole, Organization, Location, Appointment, Encounter, Observation
(LOINC vitals), Condition, Medication, MedicationRequest, ServiceRequest, DocumentReference, Provenance, Consent,
AuditEvent.

## Stack

TanStack Start, React and React Query, built with [Lovable](https://lovable.dev) and served from a Cloudflare
Worker; HAPI FHIR R4 on the Medblocks challenge server. Specs and reviews were written with Claude, the code was
implemented with Claude Code, and every change was tested and merged by hand.

## Development

```sh
bun install --frozen-lockfile --ignore-scripts
# .env.local (never .env): FHIR_BASE_URL and FHIR_AUTH_TOKEN
set -a; source .env.local; set +a
bun run dev
bun run test && bun run build
```

Continue in the [Lovable editor](https://lovable.dev/projects/cf8d0562-8565-45c6-9818-ee1cd0dc467c): changes on
`main` sync both ways.

## Operator scripts

Node scripts (built-ins only, no packages) for the Operator. Each reads `FHIR_BASE_URL` and
`FHIR_AUTH_TOKEN` from the environment and never prints them. The tenant is shared with the live
app, so everything they write shows up there.

```sh
set -a; source .env.local; set +a
```

- `node scripts/seed-clinic.mjs`: creates Swasthya Clinic's Organization, OPD Location,
  Dr. Anu Darshini and Mr. Sheikh Rahman (Practitioner + PractitionerRole). Each is a conditional
  create on its `https://phoenix-clinic.lovable.app/id` identifier, so running it again prints
  `exists` for all six and changes nothing. The app only looks these up; it never creates them.
- `node scripts/seed-photos.mjs [--apply]`: points `Patient.photo` at
  `https://phoenix-clinic.lovable.app/photos/<file>` for each entry in
  `public/photos/manifest.json` (`[{ "patientId": "…", "file": "…" }]`). Without `--apply` it only
  shows what would change. GET → set `photo` → PUT with `If-Match`; nothing else on the patient
  changes, and a patient already pointing at its photo is skipped. Images: square, ≥ 256 px,
  `.webp`/`.jpg`, ≤ 60 KB (never commit one over 100 KB). The app loads these clinic URLs from its
  own `/photos/` path, so they also work in local dev.
- `node scripts/seed-demo-patients.mjs`: creates or updates Swasthya Clinic's own patients from
  `scripts/demo-patients.json` (invented people, invented records): Patient (MRN
  `https://phoenix-clinic.lovable.app/mrn|SWC-01xx`), Conditions, MedicationRequests, lab and
  smoking Observations, and each past visit as a finished Encounter with a full vital-signs set.
  Every resource has an identifier derived from the cast data and is tagged
  `https://phoenix-clinic.lovable.app/tag|demo-cast`. Re-running creates and changes nothing; an
  edited JSON entry is updated in place. Needs `seed-clinic.mjs` first.
- `node scripts/seed-demo-patients.mjs --clear`: deletes only `demo-cast`-tagged resources, children
  first. Clear any demo day that uses the cast first (its visits reference the cast patients).
- `node scripts/seed-demo-day.mjs [YYYY-MM-DD]`: if that clinic day (default: today, Asia/Kolkata)
  has no Phoenix appointments, creates a realistic morning from the demo cast (needs
  `seed-demo-patients.mjs` first): 3 done, 1 with the doctor, 3 ready for the doctor, 2 with the
  front desk, 1 booked later, plus Clarinda O'Connell and Claudio Ponti booked later and Ezekiel
  Walter (Synthea) as a no-show, with arrivals and status history over the past ~2 hours. Cast
  patients get their `visitReason`, and those past the front desk get today's vital signs
  (`todaysVitals`) on today's Encounter. For a day other than today, "now" is 11:30. Every resource
  it creates is tagged `https://phoenix-clinic.lovable.app/tag|demo`.
- `node scripts/seed-demo-day.mjs [YYYY-MM-DD] --clear`: deletes that day's demo-tagged
  Appointments and everything reached from them (their Encounters, what was written on those, the
  follow-ups they booked). Add `--dry-run` to list what it would delete, with each resource's date.
  It refuses, deleting nothing, if it reaches anything that isn't that day's. Patients are never
  deleted.

## Roles

Sign in at `/login` as `anu` (Dr. Anu Darshini, doctor) or `sheikh` (Mr. Sheikh Rahman, front desk); with
`DEMO_SHOW_PASSWORDS=true` a "Demo accounts" box there shows both, with **Use** to fill the form. The server enforces the role: the
front desk registers, books, checks in, takes vitals and checks out, and never reads diagnoses,
notes or medicines (only the printed slip); the doctor calls in and finishes visits and owns
Settings. See `docs/security.md`.
