# Spec 02b — Swasthya Clinic's own patients (demo cast)

| | |
|---|---|
| Author | Claudio |
| Implementer | Codio (CT110) |
| Branch | `stage2b-demo-patients`. **Start only after Stage 2 is merged to `main`**: `git merge github/main` into this branch first (merge, no rebase) |
| Depends on | Spec 02 (clinic seed, visit model, `seed-demo-day.mjs`, photo component) |
| New dependencies | None |
| Status | Ready after Stage 2 |

## Why

The Synthea patients are US records with US doctors. For the demo story Swasthya Clinic needs its own
patients: ten Pondicherry residents with believable tier-2 OPD histories, several built so the doctor's
view (and later MedGemma) has something real to catch. Bala supplied the photos; Claudio wrote the
histories in `scripts/demo-patients.json` — **invented people, invented records**.

The Synthea patients stay as they are ("registered earlier, records from other facilities").

## Task A — Name rules for Indian patients

Tamil Nadu and Kerala naming: an **initial** (father's or village name) before the given name, often no
family name (`M. Maragatham`, `R. Karthikeyan`), or a caste/community name used as family (`Iyer`, `Nair`).

1. Patient form: **family name becomes optional**; add an optional **Initial(s)** field (1–6 chars, letters
   and dots, e.g. `G.` or `S.R.`). Given name stays required.
2. Store initials as `name.prefix`? **No** — prefix means titles. Store the display form in `name.text`
   (e.g. `"G. Subramania Iyer"`) and keep `given`/`family` as entered. Add the initial as a `given` part only if
   the user typed one in the given field themselves. Rule for display everywhere: **`name.text` if present**,
   else given + family (existing behaviour).
3. Build `name.text` = `[initials, given…, family].join(" ")` on save; tests for: initial + single name;
   given + family; initial + given + family; editing a Synthea patient keeps its existing name untouched when
   unchanged.
4. Initials avatar (no photo): use the first given name's first letter + family's first letter, or the first two
   letters of the given name when there is no family (e.g. `MA` for Maragatham).

## Task B — `scripts/seed-demo-patients.mjs`

Node built-ins only; env from `.env.local`; never prints secrets. Reads `scripts/demo-patients.json` and, per
patient, **idempotently** (conditional create / update by identifier):

- **Patient**: `identifier` `{system:"https://phoenix-clinic.lovable.app/mrn", value: mrn}`; `name` per Task A
  (`use: official`, `text`, `given`, `family` if present); `gender`; `birthDate`; `address` (text + city
  Puducherry, state Puducherry, country IN); `photo[0].url` = `https://phoenix-clinic.lovable.app/photos/<photo>`;
  `generalPractitioner` → Dr. Anu Darshini; `managingOrganization` → Swasthya Clinic; `contact` (relationship text +
  name) when given.
- **Condition** per entry: SNOMED coding + text; `clinicalStatus` active/resolved; `verificationStatus`
  confirmed; `category` problem-list-item; `onsetDateTime`; `abatementDateTime` when resolved; `note` when given.
  `recorder` → Dr. Anu.
- **MedicationRequest** per entry: `medicationCodeableConcept.text`; `status` (active/completed/stopped);
  `intent` order; `authoredOn` = since; `dosageInstruction[0].text` = dosage; `requester` → Dr. Anu; `note`.
- **Observation (labs)**: category laboratory; LOINC coding + text; `valueQuantity` (UCUM unit as given);
  `effectiveDateTime`; `interpretation` H/L from `flag`; status final.
- **Observation (smoking)** when `smoking` present: LOINC 72166-2, `valueCodeableConcept.text`.
- **Vitals history**: one set of vital-sign Observations per `vitals` entry, exactly like the Synthea shape the
  details page already reads: BP panel 85354-9 with components 8480-6 / 8462-4; 8867-4; 8310-5; 9279-1; 59408-5;
  29463-7; height 8302-2 from `heightCm`; BMI 39156-5 computed (1 decimal). Each set gets a finished
  **Encounter** at the clinic (AMB, Dr. Anu, that date 10:00 IST, 15 min) and the Observations reference it.
- Every resource created carries `meta.tag` `{system:"https://phoenix-clinic.lovable.app/tag", code:"demo-cast"}`.
- `--clear` removes only `demo-cast`-tagged resources (children first). Never touches anything else.
- If a SNOMED code is rejected by the server, keep the text, drop the coding, and list it in the report.

**Accept when** a second run creates nothing new; each demo patient's details page shows their history, vitals
charts with ≥ 2 points where given, active vs history split correctly (e.g. Meenakshi's cataract and metformin
only under history), and Maragatham shows as "M. Maragatham" everywhere.

## Task C — Demo day uses the cast

Change `seed-demo-day.mjs` to build the morning from the **demo cast** (not Synthea):
- Use each patient's `visitReason` as the appointment reason.
- Patients past the front desk get **today's vitals** from `todaysVitals` (a full vital-signs set on today's
  Encounter), so the doctor's view shows today's numbers and the trend.
- Suggested line-up (adjust times to "now"): done — Nikhil, Aishwarya, Karthikeyan; with doctor — Fathima;
  ready for doctor — Meenakshi, Subramania Iyer, Shruthi; with front desk — Joseph, Aditya; booked later —
  Maragatham; no-show — none of the cast (use a Synthea patient, e.g. Ezekiel Walter).
- Synthea patients may still be booked later in the day, so both kinds of record appear.

## Task D — Small UI carry-overs from Stage 2

1. **Patients table at phone width**: below 640 px, render each patient as a stacked card (photo, name, sex · age,
   date of birth, Edit as a full-width 44 px button) the way the queue already does; no sideways scroll, nothing cut off.
2. **Times in the UI font**: Arrived / Waiting / booking times use Mukta Malar with tabular numerals (Stage 2 set
   `tabular-nums` globally), not IBM Plex Mono. Keep mono only for FHIR ids.

**Accept when** 375 px screenshots of Patients and Queue show no clipping and no monospace times.

## Out of scope

Vitals entry UI (Stage 3), MedGemma (Stage 6). Do not edit the clinical content in `demo-patients.json` beyond
fixing invalid codes; ask Bala/Claudio if something reads clinically wrong.

## Verification

Tests/tsc/build; lint ≤ baseline; headless screenshots of three details pages (Fathima, Meenakshi, Maragatham)
and the demo-day queue; idempotency shown by two runs' output; tenant left with the cast seeded (that is the
point) and no `ZZTest` leftovers.

---

## Codio report

_To be filled in by Codio._
