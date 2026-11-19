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

Branch `stage2b-demo-patients`, `github/main` merged in first (merge commit `3f5ec26`, no rebase). Commits:
`stage2b(A)`, `stage2b(B)`, `stage2b(C)`, `stage2b(D)`, `stage2b(docs)`, `stage2b(report)`.

### What changed

- **A — names** (`src/lib/patient.ts`, form dialog). Optional **Initial(s)** field (1–6 letters/dots, at least one
  letter) and optional family name. On save `name.text` = initials + given + family; `family` omitted when empty;
  initials never go into `given` or `prefix`. If the name fields are unchanged, `name[0]` is kept byte-for-byte
  (Synthea names never get a `text` added). The form reads initials back from the part of `name.text` before
  given + family. `patientDisplayName` = `name.text` first (was given + family first; no existing tenant patient
  has `name.text`, checked before the change, so Synthea display is unchanged). Avatar letters: given + family
  initial, or first two given letters (`MA`). 10 new tests.
- **B — `scripts/seed-demo-patients.mjs`** (+ `scripts/lib/clinic.mjs`, `scripts/lib/demo-cast.mjs`). Builds every
  resource the spec lists. Each one carries a deterministic identifier under `…/id` (`SWC-0106/condition/193570009`,
  `SWC-0101/vitals/2025-07-20/8867-4`, …; Patient uses `…/mrn|SWC-01xx`). Per patient it searches existing
  `demo-cast` resources once (5 searches), then **creates** what is missing (POST + `If-None-Exist`), **PUTs** what
  differs (key-order-independent compare, ignoring `id`/`meta`) and leaves the rest — so a re-run writes nothing.
  Concurrency 6. `--clear` deletes `demo-cast` only, children first, re-checking the tag on each resource.
- **C — `seed-demo-day.mjs`** uses the cast (found by MRN) with each `visitReason`, the suggested line-up, and
  writes a full vital-signs set from `todaysVitals` (tagged `demo`, on today's Encounter, 2 min before "sent to
  doctor") for done / with-doctor / ready. `--clear` now deletes that day's demo Observations first.
- **D** — Patients below 640 px: stacked cards (photo, name, "Sex · age", "Born …", full-width 44 px Edit, 44 px
  chevron). Queue Arrived/Waiting, Appointments Time, booking date/time inputs: `font-mono` removed (Mukta Malar,
  global tabular numerals).
- Docs: CHANGELOG (Unreleased), README operator scripts, operations.md, fhir-api.md (identifier systems, name
  writes), requirements.md (CL-7/CL-8), decisions.md **D-013** (initials in `name.text`, not `prefix`).

### Acceptance criteria

| Criterion | Result | How verified |
|---|---|---|
| A: tests for initial + single name, given + family, initial + given + family, unchanged Synthea name | ✅ | `src/lib/patient.test.ts` ("Indian names" block, 10 tests) |
| B: second run creates nothing new | ✅ | Run 1: `created 258` (10 Patient, 18 Encounter, 28 Condition, 31 MedicationRequest, 25 lab, 144 vitals, 2 smoking) in 24 s. Run 2: `created 0 updated 0 unchanged 258`, same ids, 7 s. Output below |
| B: update path | ✅ | Set Meenakshi's cataract Condition to `active` on the server (v2); re-run reported `updated 1`, server back to `resolved` + abatement 2021-02-15 (v3) |
| B: `--clear` touches only demo-cast | ✅ | Deleted 171 Obs, 31 MR, 28 Cond, 18 Enc, 10 Patient (= 258); the 11 original patients still there; then re-seeded. **Cast ids changed** with that re-seed |
| B: SNOMED rejection fallback | n/a | The server accepted all 28 codes; nothing dropped |
| B: details page history, vitals ≥ 2 points, active vs history | ✅ | `02b-screens/fathima-1280`, `meenakshi-history-1280` (history switched on: Cataract *Resolved*, Metformin *Stopped* only under History; 3 active each), `maragatham-1280/375` |
| B: "M. Maragatham" everywhere | ✅ | Queue, Patients cards, details header + page title, Appointments; the participant `display` uses the same function |
| C: demo day from the cast, reasons, today's vitals | ✅ | Run on the tenant 2026-11-19 17:31 IST: 13 visits, 7 with `+ 8 vitals`; `02b-screens/queue-1280`; Fathima's charts end at today (146/90). Re-run: "already has 13 Phoenix appointments; nothing created" |
| D: 375 px Patients and Queue, no clipping, no monospace times | ✅ | Headless chromium (CDP, Node built-ins): `scrollWidth` = 375, 0 elements outside the viewport, 0 time-like text nodes in a mono font, 0 console errors — on Queue, Patients, Appointments and Maragatham at 375 and on 1280 pages. `02b-screens/queue-375`, `patients-375` |
| Tests / tsc / build | ✅ | 89 tests pass (79 → 89); `tsc --noEmit` clean; `bun run build` OK |
| Lint ≤ baseline | ✅ | Baseline 50 errors / 6 warnings → **44 / 6**. Changed files: `patient-table.tsx` fully prettier-clean (I re-indented its table block, so formatted the whole file); remaining errors in `patient.ts` / `patient-form-dialog.tsx` are untouched baseline lines |

Idempotency output (run 2):

```
Patient                created   0  updated   0  unchanged  10
Encounter              created   0  updated   0  unchanged  18
Condition              created   0  updated   0  unchanged  28
MedicationRequest      created   0  updated   0  unchanged  31
Observation (lab)      created   0  updated   0  unchanged  25
Observation (vitals)   created   0  updated   0  unchanged 144
Observation (smoking)  created   0  updated   0  unchanged   2
total                  created   0  updated   0  unchanged 258
```

### Tenant state left

- Demo cast **seeded** (10 patients, 258 resources, `demo-cast`). Final check run: `unchanged 258`.
- Today's demo day (2026-11-19) **cleared** after the screenshots (`--clear`: 56 Obs, 9 Enc, 13 Appt), per the
  Stage 2 rule. Re-create with `node scripts/seed-demo-day.mjs`.
- No `ZZTest` patients (none created; none present). Synthea / Claudio Ponti Patient resources not modified;
  the demo day only referenced Clarinda O'Connell, Claudio Ponti (booked later) and Ezekiel Walter (no-show).

### Deviations and notes for Bala

1. **Synthea bookings:** the spec says Synthea patients "may still be booked later"; I booked Clarinda O'Connell
   (+60 min, "Thyroid report review") and Claudio Ponti (+90, "General check-up"), reusing Stage 2's reasons.
   13 visits in total.
2. **Smoking Observation date:** the JSON has none; I used the patient's most recent past visit (10:00 IST).
3. **Mono kept** where it is not a time: vital-card values/LOINC labels, counters ("13 visits"), ages ("48y") in
   the desktop table and details header, the reason character counter. Spec D2 named times only. Say if you want
   the rest moved off mono too.
4. **Pre-existing, not fixed (out of scope): vitals charts sometimes render at about half the card width.**
   Fathima's page did it on every headless capture; Meenakshi's did it on some but not others. Grid lines stop
   at the same point, so `ResponsiveContainer` is measuring a narrow width, not an axis-domain bug.
   `vital-card.tsx` is unchanged since Stage 1c. I couldn't confirm on a real browser — worth a look on the live
   app; possibly a Stage 3/4 fix.
5. **Labs** are seeded but the details page does not show them yet (no spec asked for it).

### Proposed scar-tissue entry

```
## 2026-11-19 [phoenix] Full-page headless screenshots leave loading="lazy" images blank
**Context**: Capturing 375 px full-page screenshots of Phoenix with chromium over CDP (captureBeyondViewport).
**Pain**: Avatars below the first 900 px showed as empty circles. They are loading="lazy", and the page
viewport was still 900 px tall, so the browser never started those images — looks like a broken photo bug.
**Resolution**: Before capturing, set Emulation.setDeviceMetricsOverride height to document scrollHeight,
wait ~2 s, then capture. Same trick makes charts settle at the final layout.
**Applies to**: phoenix, global (any headless full-page capture)
```
