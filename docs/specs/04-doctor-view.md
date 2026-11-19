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

Branch `stage4-doctor-view` from `github/stage4-doctor-view`, `github/main` (0.6.0, which includes the Stage 3 merge)
merged in. No new dependencies; nothing installed.
Commits: `stage4(A,B,C,G)` data layer · `stage4(D)` rules · `stage4(F)` vitals correction · `stage4(E)` finish-visit
transaction · `stage4(A,B,C,D,E,G)` the page · `stage4(docs)` · `stage4(A)` phone-header fix · this report.
**Deviation in commit shape:** tasks share files (the page uses every panel; `visit-queries.ts` holds two tasks'
mutations), so the commits are grouped so that each one compiles on its own rather than strictly one per task.

**Checks:** `bun run test` **175 passed** (126 before: +27 clinical shaping, +22 reminders, +13 finish visit,
+5 vitals correction, +1 visit lookup, query tests updated). `tsc --noEmit` clean. `bun run build` OK. **Lint 34
errors / 6 warnings, baseline 40 / 6**. Every line I wrote is prettier-clean (I checked changed lines only). I
formatted `vitals-section.tsx` and `patient.$id.tsx` whole because I rewrote most of both; that cleared six baseline
errors. No other Lovable file was reformatted.

**Your decisions this session (2026-11-19):** rules are applied exactly as written (not tuned to the expected list);
a test never on record counts as overdue for R1/R3; Edit vitals: changed → amended, newly typed → new Observation,
cleared → entered-in-error; "still active" chips go into the note as "Reviewed, still active: …".

**How it was verified:** headless Debian Chromium over CDP (Node built-ins), against the dev server for UI work and
the **production bundle** for Task H. The demo day was seeded on **2026-11-22** with the browser clock shifted to
11:30 IST that day (the shift causes a hydration warning, because the server renders 19 Nov; with the real clock every
route's console is clean). Then I ran `--clear`. The end-to-end visit used a `ZZTest` patient and was cleaned up.
Every route was visited once first (Vite's first-import reload). Screens are in `04-screens/`.

### Task A — Visit header
`PatientHeader` replaces the old top visit bar. With today's Encounter: 64 px photo, `name.text`, age · sex, token,
reason, "Arrived 10:40 am · waiting 50 min" (live) or "waited 58 min" (arrival → called in), status chip. Doctor +
triaged/arrived: **Call in** in the header. Doctor + in-progress: a sticky bottom **Finish visit** bar. Without a visit
the header shows demographics as before. The allergies line uses `AllergyIntolerance?patient=&clinical-status=active`
and shows "No known allergies recorded" in muted text when there are none (no tenant patient has an allergy). The
visit comes from today's queue query (shared, usually cached), preferring `?visit=` when it is set. Avatar initials
are now in Mukta Malar. *Small additions:* a "Tobacco: …" line when recorded, because R8 needs somewhere to link to;
dosage under each medication name.

### Task B — Today vs last
Eight tiles (`vitalTiles` in `clinical.ts`, tested): today's value large with the Stage 3 flag, temperature in the
device unit (stored °C), "last 140/86 · 21 Aug" (year only when it isn't this year) with ▲/▼ change, and "Not taken
today" when absent. Charts are collapsed by default under 768 px ("Show charts"). Note: Stage 3 stores °C to one
decimal, so a typed 101.4 °F reads back as 101.5 °F.

### Task C — Labs
`labsQuery` uses exactly the spec's search. `groupLabs` groups by LOINC, newest first, in the spec's order. I added
aliases for codes Synthea uses (creatinine 38483-4, eGFR 33914-3/62238-1…, LDL 13457-7). Each row shows the latest
value, unit and flag (from `interpretation`, else from `referenceRange`), the date plus "N months ago" when older than
six months, and an inline-SVG sparkline when there are ≥ 2 numeric values. Click a row to see every value. Coded and
text results are kept. "No lab results on record." when empty. Only one page of 100 is loaded (Synthea patients have
up to 231 results; the panel shows the newest 100).

### Task D — Reminders
`reminders.ts`: pure rules over the loaded data, at most five, in the order R5 R6 R7 R4 R2 R1 R3 R8 R9, with R9 as a
quiet line. There is one fires/doesn't test per rule. Each source link scrolls to its condition row, medication row,
lab row (and expands it) or vital tile, and flashes it. The panel is labelled "Rule-based reminders · verify before
acting" and "Illustrative rules written for the Phoenix demo, not clinical guidance". If any input query fails, the
panel says so instead of "Nothing flagged".

**Cast on 2026-11-22.** Rules as written (your call), compared with the spec's expected list:

| Patient | Expected | Actual | Why the difference |
|---|---|---|---|
| Fathima | R2, R4, R9 | **R4, R2, R9** ✅ | — (listed safety-first) |
| Meenakshi | R7, R3 | R7, R3, **R9** | active diabetes, no foot/eye exam |
| Subramania Iyer | R1, R4 | R4, R1, **R3** | hypertension; last creatinine 30 Aug 2025 (> 12 months) |
| Shruthi | R6 | **R6** ✅ | |
| Joseph | R5 | R5, **R3** | hypertension, no creatinine/eGFR on record |
| Karthikeyan | R8, R9 | **R1**, **R3**, R8, R9 | diabetic, last HbA1c 15 Apr 2026 (> 6 months); no creatinine on record |
| Nikhil | none | **none** ✅ | |
| (not in spec) Maragatham R4, R3 · Aditya, Aishwarya none | | | |

The UI showed exactly these for Fathima, Meenakshi, Shruthi, Subramania, Karthikeyan and Nikhil
(`fathima/meenakshi/shruthi-*`). **Joseph** is "With front desk" in the seeded day, so he has no vitals today and the
UI shows only R3 (`joseph-*`). I did not record vitals on a cast patient. To check R5, a script ran the app's own
`reminders.ts` over the live tenant data plus the cast's `todaysVitals` (SpO₂ 91): R5 and R3. R5 also fired in the UI
on the ZZTest patient (SpO₂ 91; `zztest-with-doctor-1280`).
R9 can't see a foot or eye exam on any patient, because the page loads no Procedures (as the spec anticipated).

### Task E — Finish visit
The sticky bar opens a side panel (a bottom sheet on phones). It has: notes (Complaint prefilled from the reason);
diagnosis search over **33** OPD diagnoses with SNOMED codes, with aliases (URTI, AGE, DM…), Arrow/Enter keys, free
text and a "Suspected" toggle (dengue, typhoid and malaria start as suspected); problems already on the list shown as
chips to confirm, and searching for one confirms it instead of duplicating it; medicine rows (drug, 1-0-1 dosage,
days). One transaction, built by `buildFinishVisitTransaction` (tested). "Not yet" keeps everything typed while the
page stays open. After saving: the Queue, the row shows Done, the note goes into the cache, and conditions,
medications and encounters are marked stale. **SNOMED codes:** 15 of 33 are confirmed on the tenant (they appear on
cast or Synthea Conditions). The other 18 are well-known concept ids written from memory and not checked against a
terminology server, which would mean an external call. Please spot-check them, or ask me to.

### Task F — Correct vitals
Front desk + Ready for doctor (with vitals recorded): **Edit vitals** reopens the Stage 3 form prefilled
("Correct vitals", "Save corrections"). `buildVitalsCorrection` is tested. Before relying on the Encounter guard I
checked it on the tenant: HAPI keeps the version on an unchanged PUT and answers 409 to a stale `ifMatch`. So the
Encounter is sent unchanged with `ifMatch`, and a correction saved after call-in is refused whole. If nothing
changed, no request is sent. **Bug found and fixed while verifying:** in edit mode, clearing the weight also marked
the height entered-in-error. Recording had cached the latest height, and the form treated it as the prefill. The
height prefill now runs only when recording.

### Task G — Recent visits
`Encounter?patient=&_sort=-date&_count=5`: date, place (Swasthya Clinic in bold), type (falls back to "Outpatient
visit" for our class-only Encounters) and practitioner. Synthea patients show their Boston facilities
(`rosario-*`).

### Task H — Loading strategy (production bundle)
The default build targets Cloudflare Workers, which needs `wrangler` (not installed). So I measured a
`NITRO_PRESET=node-server` build of the same bundle served by Node on CT110, against the real tenant, with cache
disabled, using Fathima's page.

| Measurement | Parallel GETs (a) | One `batch` (b) |
|---|---|---|
| App cold load, time-to-content (reminders + labs drawn), 7 runs | **879 ms** median (827–1429) | — |
| Same 8 searches, in the page (HTTP/1.1, 6 connections/host), 10 alternating rounds | 541 ms | **326 ms** |
| Same 8 searches, no connection cap (≈ HTTP/2), 10 rounds | **279 ms** (slowest single GET: 279) | 283 ms |

Requests per cold load: 9 (8 page searches + the day query). **Decision: (a) parallel GETs.** On Lovable's HTTP/2
they tie, because the batch is bounded by the same slowest search. Parallel GETs also draw the header and tiles as
soon as their own search returns, and keep one cache entry per query, so hover prefetch, the history toggles and
errors still work per section and nothing is fetched twice. Recorded as decisions.md **D-021**. **Caveat:** if the
app were ever served over HTTP/1.1, the batch would be ~200 ms faster. I took HTTP/2 from scar-tissue (2026-11-19)
and did not probe the live site.

**Network checks (CDP log):**

| Action | FHIR requests |
|---|---|
| Record vitals (ZZTest) | `POST /api/fhir` (transaction) + day refetch |
| Save corrections | `POST /api/fhir` 200 + day refetch. Bundle: `PUT Observation amended` (HR), `POST Observation` (RR), `PUT … entered-in-error` ×2 (weight, BMI), `PUT Encounter` unchanged with ifMatch |
| Finish visit, forced conflict (Appointment changed behind the panel) | `POST /api/fhir` **409** + day refetch. Message shown, everything typed still there, **0** notes on the server |
| Finish visit | `POST /api/fhir` 200 + day refetch. `transaction`: `POST DocumentReference`, `POST Condition`, `POST MedicationRequest`, `PUT Encounter ifMatch W/"3"`, `PUT Appointment ifMatch W/"2"` |

**Read-back after finishing:** Encounter `finished` with `period.end` and history arrived→triaged→in-progress→finished;
Appointment `fulfilled`; one DocumentReference (34108-1, Dr. Anu Darshini, the three notes plus "Reviewed, still
active: Essential hypertension"); Condition "Dengue fever" `encounter-diagnosis`/`provisional` on the Encounter;
MedicationRequest "Paracetamol 650 mg tablet / 1-0-1 after food / 3 d / Dr. Anu Darshini"; Observations HR
`amended`, weight and BMI `entered-in-error`, the rest `final`. The patient page then showed **Today's note**,
Dengue fever under Conditions and Paracetamol under Medications (`todays-note-1280`). The queue row showed Done.

**Screens (`04-screens/`):** fathima, meenakshi, shruthi, joseph and rosario at 1280 and 375. Every 375 page is
exactly 375 wide. Fixed along the way: a long patient id widened the phone grid, and the token squeezed the name.
Also finish-panel-1280, finish-conflict-1280, edit-vitals-1280, zztest-with-doctor-1280, todays-note-1280.
**Console:** no errors or warnings with the real clock.

**Tenant state:** as I found it. 0 `ZZTest` patients, 21 patients, nothing on 2026-11-22, no 34108-1 notes, the cast
unchanged. The ZZTest run deleted 15 resources; `--clear` deleted 78 (twice: I re-seeded once to retake the phone
shots). One visit today isn't mine: a walk-in for **Aditya Varma** on 19 Nov (token 1, created by someone using the
app). I left it alone.

**For you to decide / follow up:**
1. The queue row's doctor **Finish visit** button still finishes without notes (the Stage 2 quick path). Should it
   open the patient page's panel instead?
2. `seed-demo-day --clear` can't clear a day where visits were finished, or vitals recorded or corrected, through the
   app. Those records are untagged and reference the day's Encounters. I documented this in operations.md and did
   not change the script. Worth tagging, or clearing by Encounter, before demo rehearsals.
3. Spot-check the 18 SNOMED codes that aren't on the tenant (Task E).

**Proposed scar-tissue entries** (not edited):

```
## 2026-11-19 [phoenix] HAPI keeps the version on a no-op PUT — an unchanged resource with ifMatch is a free guard
**Context**: Spec 04 F: front-desk vitals corrections must be refused once the doctor has called the patient in.
**Pain**: The Observations being corrected don't change when the Encounter moves on, so their own If-Match can't
detect "called in meanwhile"; a second request to check first would race.
**Resolution**: Verified on the tenant: PUT of an identical resource returns 200 and keeps meta.versionId; a stale
ifMatch on it answers 409 and fails the whole transaction. Put the unchanged Encounter in the Bundle with ifMatch —
it guards without creating a version.
**Applies to**: phoenix

## 2026-11-19 [phoenix] Locally, 8 parallel GETs look slow only because of HTTP/1.1's 6-connection cap
**Context**: Spec 04 H: parallel GETs vs one FHIR batch on the production bundle.
**Pain**: In Chromium against the local server the batch won 326 vs 541 ms — the 7th and 8th GET waited for a
connection. Without the cap (HTTP/2 in production) they tied at ~280 ms.
**Resolution**: Measure parallelism without the per-host cap (Node fetch, or HTTP/2) before choosing batch.
The default build is Cloudflare-only (needs wrangler): `NITRO_PRESET=node-server bun run build` +
`node .output/server/index.mjs` gives a production bundle on CT110 without new packages.
**Applies to**: phoenix, global

## 2026-11-19 [phoenix] CDP: returnByValue on a DOM node fails silently inside a wait loop
**Context**: Headless verification helper `waitFor(expr)` polling Runtime.evaluate.
**Pain**: `document.querySelector(...)` returns a node; with returnByValue it can't be serialized, the evaluate
throws, the loop swallows it and times out while the element is plainly on screen.
**Resolution**: Wait on `!!(expr)`.
**Applies to**: phoenix, global
```
