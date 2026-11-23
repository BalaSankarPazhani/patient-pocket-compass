# Phoenix — clinic EHR on FHIR R4

> **Working assumption for the demo:** the challenge's Synthea patients stand for records held at another facility in
> India's health network (ABDM), and Swasthya Clinic sees them only through the precise consent the patient gives —
> for treatment, for a limited time. **Their records appear only with consent — the
> [tour](https://phoenix-clinic.lovable.app/tour) shows how (2 minutes).**

Phoenix runs the outpatient day of **Swasthya Clinic, Pondicherry**: a queue home page, appointments and walk-ins
with daily tokens, check-in through to the doctor, and an at-a-glance patient view — all stored as FHIR R4
resources (Patient, Appointment, Encounter, Observation, Condition, MedicationRequest) on the Medblocks challenge
server. Built for the Medblocks FHIR challenge; all patient data is synthetic.

- **Live app:** https://phoenix-clinic.lovable.app
- **New here? [Take the 10-minute tour →](https://phoenix-clinic.lovable.app/tour)** (no sign-in needed)
- **Documentation:** [docs/](docs/README.md) — requirements, architecture, FHIR API, security, operations, decisions
- **Changes:** [CHANGELOG.md](CHANGELOG.md)
- The original Week 1 brief given to Lovable is kept in [docs/requirements.md](docs/requirements.md#7-original-week-1-brief-as-given-to-lovable).

This project was built with [Lovable](https://lovable.dev).

**Live app**: https://phoenix-clinic.lovable.app

## Build with Lovable

Continue developing this project in the [Lovable editor](https://lovable.dev/projects/cf8d0562-8565-45c6-9818-ee1cd0dc467c).

- **Ship faster**: describe what you want to build and Lovable handles the code.
- **Stay in sync**: every change made in Lovable is committed straight to this repository.
- **Full ownership**: this code is yours. Push to `main` on GitHub and your changes sync back into Lovable, ready for your next prompt.

## Development

Prefer working locally? You need Node.js and npm — [install with nvm](https://github.com/nvm-sh/nvm#installing-and-updating).

```sh
git clone <this-repository-url>
cd <repository-name>
npm i
npm run dev
```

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
