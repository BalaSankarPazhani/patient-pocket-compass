# Changelog

All notable changes to Phoenix. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
Versions are per stage (0.x while in the challenge). Dates are IST.

## [Unreleased]

## [0.9.0] — 2026-11-20 — Prescribing

### Added
- **Medicine search** in Finish visit (spec 06 A): type two letters ("amlo", "650", "moxi") to pick from 110 common
  OPD medicines by generic name, with their category; picking fills the dose. Anything else typed is kept as written.
- **Structured dosage** (06 B): amount + unit, How often (pattern 1-0-1 with ½ allowed · every 4/6/8/12 hours · SOS
  · bedtime · once a week · once), food (by mouth only), site for eye / ear / nose medicines (required), days or
  Continue. Saved as a FHIR Dosage (timing codes, SNOMED route and site, UCUM doses) with the line shown everywhere
  ("1 drop · left eye · every 6 hours · 5 days") and a plain-words patient instruction.
- **Reminders inside Finish visit** (06 D): "From this visit's reminders" at the top of the panel with actions —
  + Investigation (HbA1c, creatinine/eGFR, NS1, CBC, FBS, foot and fundus examination), + Note to plan, + Advice
  (avoid NSAIDs; smoking cessation). They read "Added ✓"; they never add a diagnosis or a medicine.
- **Investigations** (06 D): a searchable list of common OPD tests plus free text, saved in the same finish
  transaction as ServiceRequests (LOINC / SNOMED CT checked on tx.fhir.org); printed on the slip between Diagnosis
  and ℞, and listed in Today's note.
- **Send out and recall** (06 E): the doctor sends a patient out (nebulisation, observation after an injection, a
  test, dilation drops, other) with a recall time; the queue shows **Sent out** with a countdown, then **Recall
  now** at the top; Call next takes due recalls first; Total waiting counts them ("N sent out"). The patient page
  shows "Sent out for … · recall 3:40 pm". What the doctor had typed in Finish visit is kept meanwhile.
- **Token with initials** on staff screens: "14 · FB" (06 F). The slip keeps the token and full name.
- Under Recent visits: records from other facilities would arrive through **ABHA consent (ABDM)** — not connected
  in this demo. architecture.md §7 describes Phoenix as a future ABDM HIP and HIU.

### Changed
- No grey example values inside Finish visit inputs (06 C); one helper line above the medicines instead.
- New medicines carry their duration in the dosage (`boundsDuration`) rather than `dispenseRequest`; older ones
  display as before.
- The visit-record batch (checkout, slip) has a seventh search, for the visit's ServiceRequests — still one request.
- `seed-demo-day.mjs --clear` also deletes investigations (ServiceRequests) on the day's visits.

### Fixed
- Tests that built "today" from the real clock failed for ten minutes after midnight IST; they now use a fixed clock.

## [0.8.0] — 2026-11-20 — The front-desk loop

### Added
- **No duplicate patients** (spec 05 A): the patient form takes an optional **mobile** (+91, 10 digits) and
  **email**, and a new patient (Book → New patient, Patients → New patient) shows up to five **possible existing
  patients** as the name, mobile or email is typed — photo, age · sex, masked mobile, last visit, **Use this
  patient**. A shared mobile or email is labelled as a hint ("may be a family member's"), never selected for you.
- **Age only**: when the date of birth isn't known, the form stores the year (`birthDate` YYYY) with an "estimated"
  flag; ages show as **~75 y** and "Born about 1951" everywhere.
- **Follow-up** in Finish visit: None · 3 days · 1 week · 2 weeks · 1 month · 3 months, and what it is for, saved in
  the same transaction as a proposed Appointment with the requested window.
- **Checkout** (front desk): a finished visit waits at **Checkout** until the desk completes it — visit summary,
  **Print prescription**, book the doctor's follow-up in its window, payment if the clinic records it — in one
  transaction. "Follow-ups to book: N" on the queue; a **To book** list on Appointments.
- **Prescription slip** (`/visit/<id>/print`): A5, black on white — clinic and doctor (Reg. No. DEMO-0001),
  patient, today's vitals, diagnosis, ℞, advice, follow-up. One FHIR batch request.
- **Settings** (gear in the top bar): payment recording **Off by default**, "Mark as paid only" or "Record amounts"
  with a default fee; in amounts mode the desk sees "Collected today ₹N".
- **Dictation** for Complaint, Findings and Plan (browser speech recognition, Indian English); hidden where the
  browser has none.
- Demo cast: two patients have `example.com` emails.

### Changed
- Finish visit no longer marks the Appointment fulfilled; checkout does. "With front desk" is now **Waiting for
  vitals**; the Done tile shows "N at checkout".
- The doctor's **Finish visit** on a queue row opens the patient page with the Finish panel (no more finishing
  without a note).
- The queue's one request also brings the follow-ups requested on today's visits. A follow-up booked at checkout
  gets its token on the day, at check-in.
- Diagnoses save SNOMED CT's preferred term as `coding.display` (all 33 codes checked on tx.fhir.org).
- `seed-demo-day.mjs --clear` deletes everything that references the day's demo visits, so a rehearsal day can
  always be reset.

### Fixed
- The patient page started the allergies search only after the patient arrived (~0.8 s later); it now starts with
  the other searches.

## [0.7.0] — 2026-11-19 — The doctor’s view

### Added
- **The doctor's view** (spec 04): opening a patient with a visit today shows a **visit header** — photo, name,
  age · sex, token, reason for visit, arrival and wait, status, and **Call in** for the doctor. Every patient page
  shows an **allergies line** ("No known allergies recorded" when none) and, when recorded, tobacco status.
- **Today vs last visit**: eight compact tiles (BP, HR, temperature in the device's unit, RR, SpO₂, weight, BMI,
  height) with today's value and flag, the last reading and date, and the change ▲/▼. "Not taken today" when absent.
- **Labs panel**: one row per test with latest value, unit, flag, date ("14 months ago" when older than six months)
  and a sparkline; HbA1c, glucose, kidney, blood count, thyroid, LDL, ALT, vitamin D first. Click a row for every value.
- **Check during this visit**: rule-based reminders R1–R9 (HbA1c due or rising, kidney function due, BP above
  target, low SpO₂, fever on an NSAID, hypoglycaemia risk on a sulfonylurea, smoker, foot and eye check), at most
  five, safety first, each with its values and links that scroll to the source record. Labelled as illustrative.
- **Finish visit**: a sticky bar for the doctor opens a panel for notes (complaint prefilled), today's diagnoses
  (search over ~30 common OPD diagnoses with SNOMED codes, free text, "suspected"; problems already on the list
  confirmed as still active) and medicines (1-0-1 dosage, days). Saved as **one FHIR transaction**: a
  DocumentReference (Outpatient Note), Conditions, MedicationRequests, the Encounter finished and the Appointment
  fulfilled. A version conflict saves nothing and keeps everything typed. A finished visit shows **Today's note**.
- **Edit vitals** at the front desk while the patient is Ready for doctor: corrections saved in one transaction
  (amended / added / entered-in-error), refused once the doctor has called the patient in.
- **Recent visits**: the last five Encounters at any facility, Swasthya Clinic in bold.

### Changed
- The patient page loads eight searches in parallel (adding labs, allergies, smoking status and recent visits);
  hovering a patient prefetches all eight. Measured against one FHIR batch: equal in production (D-021).
- Vital-sign charts are collapsed by default at phone width ("Show charts"). Medication rows show their dosage.
- Avatar initials use Mukta Malar instead of monospace.

### Removed
- The pinned visit bar at the top of the patient page (replaced by the visit header and the bottom Finish visit bar).

## [0.6.0] — 2026-11-19 — Vitals at the front desk

### Added
- **Vitals at the front desk** (spec 03): in the queue, a patient "With front desk" gets **Record vitals** (and a
  quieter, confirmed **Send without vitals** for urgent cases). The form takes BP, heart rate, temperature (°F/°C
  toggle, default °F, remembered per device), respiratory rate, SpO₂, height (prefilled from the latest), weight and
  a live BMI with its Asian category. Out-of-band values get an amber hint; hard limits and BP pairing block saving.
  A dialog on desktop, a bottom sheet at phone width; Enter moves to the next field.
- **One request per save**: the vitals and the visit's move to "Ready for doctor" go to the server as a single FHIR
  `transaction` (an Observation per vital plus the Encounter update with `If-Match`). All or nothing — a version
  conflict saves nothing and the form keeps its values.
- **Vitals line in the queue**: e.g. `BP 148/92 ▲ · HR 72 · 98.6 °F · SpO₂ 96 %`, with flags.
- **Clinic clock** beside the date on Queue and Appointments: real Asia/Kolkata time, e.g. "6:08 pm IST".
- Vital-sign charts shade the **normal band** and flag the latest value ▲/▼ in maroon; "Today" replaces the date
  for a reading taken today.

### Changed
- Vital-sign charts use **fixed clinical y-axis ranges** (widened only for an outlying reading) instead of
  auto-scaling, so a 0.1 °C change no longer looks like a crisis. BMI bands use Asian cut-offs.
- Numbers are no longer monospace: vital values use the display font; counters, ages, times and table values use
  Mukta Malar with tabular numerals. Monospace remains only for FHIR ids and LOINC codes.
- The Patients list is sorted by name (case-insensitive, initials ignored), across the pages loaded so far.
- The queue's day request also returns the Observations recorded on the day's Encounters
  (`_revinclude:iterate=Observation:encounter`); still one request.
- The clinic lookup also returns Mr. Sheikh Rahman's Practitioner (the performer of desk vitals); still one request.

### Fixed
- Vital charts that looked half-width in headless full-page screenshots: a capture artifact (Chromium lays the page
  out at 1 px wide during `captureBeyondViewport`), not an app bug — live layouts were full width throughout.

## [0.5.0] — 2026-11-19 — Demo cast and Indian names

### Added
- Documentation baseline: `docs/` (requirements, architecture, FHIR API, security, operations, decisions)
  and this changelog. Documentation upkeep is now part of every spec's definition of done.
- **Swasthya Clinic's own patients** (spec 02b): ten invented Pondicherry residents (MRN `SWC-0101`…`0110`) with
  problems, medications, labs, smoking status and 1–2 past visits with full vital signs each, seeded by
  `scripts/seed-demo-patients.mjs` (idempotent; `--clear` removes only `demo-cast`-tagged resources).
- **Indian names**: optional Initial(s) field (`G.`, `S.R.`) on the patient form; family name is now optional.
- **Patients at phone width**: below 640 px each patient is a stacked card with a full-width 44 px Edit button.

### Changed
- Patient names display `name.text` when present (e.g. "M. Maragatham"), else given + family. Saving a changed
  name writes `name.text` = initials + given + family; an unchanged name (e.g. a Synthea patient) is left as is.
- Initials avatar without a family name uses the first two letters of the given name (`MA`).
- `seed-demo-day.mjs` builds the morning from the demo cast with their visit reasons, and writes today's vital
  signs for patients past the front desk; a Synthea no-show and two earlier patients booked later remain.
  `--clear` also deletes that day's demo Observations.
- Arrived / Waiting / appointment and booking times use Mukta Malar (tabular numerals) instead of IBM Plex Mono.

## [0.4.0] — 2026-11-19 — Stage 2: the clinic runs

### Added
- **Queue is the home page** (`/`) for both roles: four tiles (Done, With front desk, With doctor, Total waiting),
  average and longest current wait, today's visits ordered by stage, role-gated actions, "Call next" for the
  doctor. Loads in one FHIR request; refreshes every 15 s; status changes are optimistic.
- **Appointments** (`/appointments`): day view, Book appointment dialog (walk-in now or a later 15-min slot),
  daily token numbers, Cancel and No-show.
- **Visit model**: Appointment + Encounter with `statusHistory`; transitions Booked → Checked in → Sent to doctor
  → With doctor → Done (+ No-show / Cancelled). Walk-ins are checked in on booking.
- **Clinic resources** seeded idempotently: Swasthya Clinic (Organization), OPD (Location), Dr. Anu Darshini and
  Mr. Sheikh Rahman (Practitioner + PractitionerRole).
- **Patient photos** (`Patient.photo`), shown on Patients, Queue and Appointments with an initials fallback.
- Role switcher now decides which actions a device shows (front desk vs doctor).
- Operator scripts: `seed-clinic.mjs`, `seed-photos.mjs`, `seed-demo-day.mjs` (+ `--clear`).

### Changed
- Patients list moved to `/patients`; FHIR id column removed.
- Numerals are lining and tabular everywhere.

## [0.3.0] — 2026-11-19 — Phoenix brand

### Added
- Phoenix identity: name, titles, kolam favicon and mark.
- Clinic shell: maroon top bar, kolam strip, navigation, Doctor / Front desk switcher (remembered per device).

### Changed
- Palette (rice-flour cream, kolam maroon, turmeric, kohl) and type (DM Serif Display, Mukta Malar); 16 px
  tables, 44 px touch targets; contrast ≥ 4.5:1 for all text pairs.
- Conditions split into **Problems** and **Social & other findings** by an explicit SNOMED allow-list of social
  and administrative codes (Prediabetes and obesity now show as problems).

### Fixed
- Save stays disabled after a version conflict until the patient is reloaded.

## [0.2.0] — 2026-11-19 — Stage 1 foundations

### Added
- "Show history" for conditions and medications (fetched only when asked).
- Edit loads a fresh copy of the patient and saves with `If-Match`; a conflict (HAPI 409, or 412) shows
  "changed elsewhere" with Reload.
- Hover / keyboard-focus prefetch of patient details.

### Changed
- Patient details show **active** conditions (`clinical-status=active`) and medications (`status=active`).
- Patient list requests only `name, gender, birthDate` (`_elements`): first page 37.2 KB → 7.8 KB.
- React Query defaults: 60 s freshness, no refetch on focus, no silent retries (removed duplicate list requests).

### Security
- Saving refuses any `SUBSETTED` (partial) Patient, so trimmed list copies can never overwrite a record.

## [0.1.0] — 2026-11-18 — Challenge weeks 1–2 (Lovable)

### Added
- Patient registry: list, search by name (server-side), create and edit with validation.
- Patient details: demographics, vital-sign charts and table, conditions, medications.
- Server-side FHIR proxy (`/api/fhir/*`) that adds the Authorization header.
