# Patient Pocket Compass

Build a Patient Management App that connects to a FHIR R4 server.

FHIR Server Base URL: prompt me for providing it as a secret / env

Use Header: Authorization: Bearer (prompt me for providing it as a secret)

All patient data should be read from and written to this FHIR server using the FHIR REST API. Do not use any local state or mock data.

Features:

List patients: On load, fetch all patients from the FHIR server and display them in a table or list. Show each patient’s full name, gender, and date of birth.

Create a patient: Include a form with the following fields:

Full name (given and family)

Gender (male, female, other, unknown)

Date of birth

Validate all fields before submitting. On submit, POST a valid FHIR Patient resource to the server. Refresh the patient list after a successful save.

Edit and update a patient: Each patient in the list should have an Edit button. Clicking it should open the same form pre-filled with that patient’s details. On submit, PUT the updated Patient resource back to the server using the patient’s ID. Refresh the list after a successful update.

Search by name: Include a search input that filters patients by name. Use the FHIR search parameter name and support partial search.

Technical requirements:

Setup a simple FHIR Proxy on the backend that will pass all the FHIR API calls to the actual FHIR server after including the Authorization header.

Call the backend FHIR proxy from the browser using fetch with all search parameters

Patient resources must follow the FHIR R4 structure:

Name should use name[0].given (array) and name[0].family (string)

Gender should use the gender field

Date of birth should use the birthDate field in YYYY-MM-DD format

Show a loading state while fetching

Show clear error messages if a request fails

This project was built with [Lovable](https://lovable.dev).

**Live app**: https://patient-pocket-compass.lovable.app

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
- `node scripts/seed-demo-day.mjs [YYYY-MM-DD]`: if that clinic day (default: today, Asia/Kolkata)
  has no Phoenix appointments, creates a realistic morning for the 10 seeded patients + Claudio
  Ponti: 3 done, 1 with the doctor, 2 ready for the doctor, 2 with the front desk, 2 booked later
  and 1 no-show, with arrivals and status history over the past ~2 hours. For a day other than
  today, "now" is 11:30. Every resource it creates is tagged
  `https://phoenix-clinic.lovable.app/tag|demo`.
- `node scripts/seed-demo-day.mjs [YYYY-MM-DD] --clear`: deletes only that day's resources carrying
  the demo tag. Nothing else is touched.

## Roles

The "Dr. Anu Darshini / Front desk" switch in the top bar is a demo convenience, not
authentication: it only decides which actions this device shows (front desk books and checks in;
the doctor calls in and finishes visits) and is remembered per device.
