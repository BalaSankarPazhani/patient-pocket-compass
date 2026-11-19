# Spec 04 — Stage 4: the doctor's view — at a glance, labs, reminders, finishing the visit

| | |
|---|---|
| Author | Claudio |
| Implementer | Codio (CT110) |
| Branch | `stage4-doctor-view`. It is cut from `stage3-vitals`; **before starting, `git merge github/main`** (merge, no rebase). If `main` does not yet contain the Stage 3 merge, stop and tell Bala |
| Judging criteria served | 5 Business use case · 4 UX · 2 Performant FHIR · 1 |
| New dependencies | None |
| Status | Ready for implementation |

## Why

Dr. Anu has about three minutes per patient. When she opens a patient she needs, in the first ten seconds: who
this is and why they came, today's vitals against last time, what is wrong with them and what they take, the labs
that matter, and anything overdue or alarming. Then she needs to finish the visit in a few taps, leaving a proper
record behind. Today the patient page is a good *data* page; this stage makes it a *consultation* page.

The demo cast was written for this stage: Fathima's rising HbA1c, Meenakshi's hypoglycaemia risk and stale kidney
tests, Subramania Iyer's overdue HbA1c, Shruthi's fever on an NSAID, Joseph's falling SpO₂.

Reminders in Task D are **deterministic rules**, not AI. They are the reliable layer the optional MedGemma stage
(6) would sit on top of. They are illustrative, written by Claudio for a demo, and must be labelled as such.

---

## Task A — Visit header (doctor and front desk)

When the patient has **today's Encounter**, the top of `/patient/$id` becomes a visit header:
- 64 px photo, display name (`name.text` first), age · sex, **token**, **reason for visit**, arrived at, waited
  (arrival → called in, or "waiting 23 min" live), status chip.
- **Allergies** line: from `AllergyIntolerance?patient={id}&clinical-status=active` — "No known allergies recorded"
  in muted text when empty (never imply "no allergies" as a fact).
- Doctor role, Encounter `in-progress`: a sticky bottom bar **Finish visit** (Task E). Encounter `triaged` or
  `arrived`: **Call in** in the header.
- Without a visit today, the header stays as now (demographics), plus the allergies line.
- Avatar initials (no photo) in Mukta Malar, not monospace (Stage 3 leftover).

## Task B — Today vs last visit

Directly under the header, a strip of **eight compact tiles** (BP, HR, Temp, RR, SpO₂, Weight, BMI, Height) from the
existing vitals query: today's value large with its flag (Stage 3 ranges), and **"last: 138/88 · 21 Aug"** beneath
with a small ▲/▼ delta. Temperature shown in the unit the device prefers (°F default, Stage 3 toggle), stored °C.
"Not taken today" when absent. The full charts stay below, collapsed by default on phone width.

## Task C — Labs panel

New query: `Observation?patient={id}&category=laboratory&_sort=-date&_count=100`.
- Group by LOINC; one row per test: name, **latest value + unit + flag**, date (and "14 months ago" when > 6 months),
  and a **sparkline** when there are ≥ 2 values. Order: HbA1c, fasting glucose, creatinine, eGFR, haemoglobin,
  ferritin, TSH, LDL, ALT, vitamin D, platelets, then anything else alphabetically.
- Clicking a row expands a small table of all values.
- Empty: "No lab results on record."
- Shaping (`groupLabs`, ordering, "ago" text) in `src/lib/clinical.ts` with tests.

## Task D — "Check during this visit" reminders (rules)

A panel at the top right (stacked under the header at phone width), turmeric surface like the mockup, titled
**Check during this visit** with the subtitle **"Rule-based reminders · verify before acting"**. Each reminder: a
short title, one line of why with the actual values and dates, and **links to the source records** (the condition,
observation or medication). Rules live in `src/lib/reminders.ts` as pure functions over the already-loaded data
(problems, medications, labs, vitals incl. today, smoking status, age) with one test per rule (fires / doesn't).

| # | Fires when | Title | Why line (example) |
|---|---|---|---|
| R1 | Active diabetes and no HbA1c in 6 months, or active prediabetes and none in 12 months | HbA1c due | Prediabetes since Mar 2021; last HbA1c 6.2 % on 18 Feb 2023 |
| R2 | Last three HbA1c values each higher than the one before | HbA1c rising | 7.6 → 8.1 → 8.6 % (Nov 2025 – Aug 2026) |
| R3 | Active diabetes, CKD or hypertension and no creatinine/eGFR in 12 months | Kidney function due | Last eGFR 41 on 19 Feb 2024 |
| R4 | Active hypertension and today's BP ≥ 140/90 | BP above target | Today 148/92; last 138/86 |
| R5 | Today's SpO₂ < 94 % | Low oxygen saturation | Today 91 %; 94 % in June |
| R6 | Today's temperature ≥ 38.0 °C and an active NSAID (ibuprofen, diclofenac, naproxen, aceclofenac, aspirin > 75 mg) | Fever while on an NSAID | 39.2 °C today; naproxen on the list — consider dengue season |
| R7 | Age ≥ 65, an active sulfonylurea (glimepiride, gliclazide, glibenclamide), and HbA1c < 7 % or fasting glucose < 80 mg/dL | Hypoglycaemia risk | 77 y on glimepiride twice daily; fasting glucose 74 on 3 Jul |
| R8 | Smoking status "current" | Smoker | Current every-day smoker — offer cessation advice |
| R9 | Active diabetes and no foot or eye examination recorded (no Procedure/Observation for either) — **show only as a quiet line**, since our data never records them | Annual foot and eye check | None on record |

At most **five** reminders, ordered R5, R6, R7, R4, R2, R1, R3, R8, R9 (safety first). None → "Nothing flagged".
Expected on the cast (check in the report): Fathima R2, R4, R9; Meenakshi R7, R3; Subramania Iyer R1, R4;
Shruthi R6; Joseph R5; Karthikeyan R8, R9; Nikhil none.

## Task E — Finish visit (doctor)

The sticky **Finish visit** opens a panel with:
1. **Notes**: "Complaint" (prefilled from the reason for visit), "Findings", "Plan / advice" — plain text.
2. **Diagnosis today** (optional, several): a search-as-you-type over a short local list of ~30 common OPD
   diagnoses with SNOMED codes (fever, URTI, acute gastroenteritis, dengue fever (suspected), hypertension,
   type 2 diabetes, hypothyroidism, asthma exacerbation, COPD exacerbation, low back pain, osteoarthritis knee,
   iron deficiency anaemia, UTI, migraine, gastritis, allergic rhinitis, hypoglycaemia, …) plus free text when not
   listed. Already-active problems are shown as chips to confirm ("still active") rather than re-entered.
3. **Medicines today** (optional rows): drug (free text), dosage in the 1-0-1 style (free text), duration
   (days, optional).
4. **Finish visit** saves **one FHIR transaction**:
   - `DocumentReference` (status current, `type` LOINC **34108-1** Outpatient Note, `subject`, `context.encounter`,
     `author` Dr. Anu, `date` now, `content[0].attachment` `text/plain` base64 of the three notes);
   - one `Condition` per new diagnosis (category `encounter-diagnosis`, clinicalStatus active, verification
     confirmed — or *provisional* when marked "suspected", `encounter`, `recorder` Dr. Anu, onset today);
   - one `MedicationRequest` per medicine (status active, intent order, `encounter`, `requester` Dr. Anu,
     `dosageInstruction[0].text`, `dispenseRequest.expectedSupplyDuration` when days given);
   - Encounter `finished` + `period.end` + statusHistory, and Appointment `fulfilled` (both with `ifMatch`).
   All or nothing; a version conflict keeps the panel open with everything typed.
5. After finishing: back to the Queue, the row shows Done, "Call next" moves on.

The details page shows a **"Today's note"** card (from the DocumentReference) on a finished visit, and new
diagnoses/medicines appear in the Problems/Medications lists.

## Task F — Correct vitals (front desk, before the doctor calls in)

Queue row in **Ready for doctor**: front desk **Edit vitals** reopens the Stage 3 form prefilled; saving updates the
changed Observations (`status: amended`) in one transaction. Not available once the visit is `in-progress`.

## Task G — Recent visits

Under the reminders: **Recent visits** — the last 5 Encounters (`Encounter?patient={id}&_sort=-date&_count=5`)
with date, place (`serviceProvider.display`, "Swasthya Clinic" bold when ours), type and practitioner. This shows
"history from other facilities" for the Synthea patients without extra work.

## Task H — Loading strategy

The page now needs Patient, vitals, conditions, medications, labs, allergies, encounters (+ smoking from labs or
its own code). Measure two options on the **live-like build** (`bun run build` + preview, not the dev server), cold
load, Fathima:
- (a) parallel GETs (current approach, now ~7 requests);
- (b) one FHIR **batch** `POST /api/fhir` (`Bundle.type = batch` of GET entries), split into the same React Query
  cache entries.
Pick the faster on time-to-content and say why in the report and `decisions.md`. Either way, hover-prefetch and
history toggles keep working, and no query is fetched twice.

## Task I — Docs and changelog

CHANGELOG (Unreleased); `fhir-api.md` (allergies, labs, encounters, DocumentReference, transactions, batch if
chosen); `requirements.md` (CL-10 done, add CL-13 reminders, CL-14 visit notes); `decisions.md` (rules before AI;
note type; loading strategy); `security.md` (notes are clinical free text: still synthetic only).

## Out of scope

Printing a prescription (backlog), stopping/changing existing medications, referrals, lab ordering, MedGemma.

## Verification

Tests, tsc, build; lint ≤ baseline. Headless (with the Stage 3 screenshot method) at 1280 and 375: the patient page
for Fathima, Meenakshi, Shruthi and Joseph **during a seeded demo day** (use a future date:
`seed-demo-day.mjs 2026-11-22`, then `--clear`) showing header, tiles, labs and the expected reminders; the
Finish visit panel; a finished visit's note. CDP: on a `ZZTest` patient, walk-in → vitals → call in → finish with
one diagnosis and one medicine → assert one transaction and the records created → clean up. Report the
network numbers for Task H. Leave the tenant clean.

---

## Codio report

_To be filled in by Codio._
