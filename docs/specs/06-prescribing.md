# Spec 06 — Prescribing and the clinical flow

| | |
|---|---|
| Author | Claudio (from Bala's hands-on review, 20 Nov) |
| Implementer | Codio (CT110) |
| Branch | `stage6-prescribing` (from `github/main` at `9ab2b52` / v0.8.0 or later) |
| Judging criteria served | 5 Business use case · 4 UX · 1 · 2 (still one transaction per finish) |
| New dependencies | None |
| Status | Ready for implementation |

## Why

Bala clicked through v0.8.0 as both roles. The finish-visit panel is where a doctor's three minutes are won or
lost, and it has four problems: grey example values in empty medicine fields look like a real prescription (a
missed-medication risk); dosage is one free-text box that cannot say "before food", "every 6 hours", "SOS" or
"1 drop, left eye"; there is no medicine list to pick from; and the reminders panel — the part that knows an
HbA1c is due — is hidden behind the panel and cannot add anything to the plan. This stage fixes all four, adds the
GP version of an ophthalmologist's dilation wait ("send out and recall"), and two small items.

**Design rule from now on (Bala):** extra hardware (second monitor, webcam, printer) only ever *adds* usability.
Every feature works on a single screen with no peripherals.

---

## Task A — Medicine catalogue and search

`src/data/medicines.json` (written by Claudio; **do not edit the clinical content** — ask if something looks wrong):
110 common Indian OPD medicines by **generic name** with form, route, category and a typical **adult** default
dose. Fields are explained in its `_fields` block.

1. In Finish visit, the Medicine input becomes a **search-as-you-type combobox** (ARIA combobox pattern, full
   keyboard support): ≥ 2 characters, matches any word prefix in the name (case-insensitive; "amlo" → Amlodipine,
   "650" → Paracetamol 650 mg), up to 8 results showing name + category, ordered by prefix-of-first-word first.
2. Picking an item fills the dosage row with its `default` (Task B). The doctor can change anything.
3. **Free text always works**: typing a name not in the list and moving on keeps it as typed, with a generic dosage
   row (amount + "dose").
4. Search logic in `src/lib/medicines.ts` with tests.

## Task B — Structured dosage

Replace the single Dosage box with one compact row per medicine that adapts to the form:

| Part | Control | Notes |
|---|---|---|
| Amount | number (½ steps) + **unit** that follows the form: tablet, capsule, mL, drop, puff, spray, unit, application, sachet, respule | |
| How often | segmented: **Pattern** (morning–afternoon–night, three small inputs, ½ allowed, e.g. 1-0-1) · **Every N hours** (4/6/8/12) · **SOS** (as needed) · **Bedtime** · **Once a week** · **Once** | Pattern is the default |
| Food | chips: Before food · After food · Empty stomach · — | Hidden for non-oral routes |
| Site | Left eye · Right eye · Both eyes / Left ear · Right ear · Both ears / Nose | Only for eye/ear/nasal forms; **required** there |
| Duration | days, or **Continue** (long-term) | |

Saved as FHIR `MedicationRequest.dosageInstruction[0]`:
- `text` — the human sentence used everywhere (slip, patient page, counter later): e.g. "1 tablet · 1-0-1 · after food ·
  5 days", "1 drop · left eye · every 6 hours · 5 days", "2 puffs · when needed (SOS)".
- `patientInstruction` — the same in plainest words ("Take 1 tablet in the morning and 1 at night, after food, for 5 days").
- `timing.repeat`: Pattern → `when` with FHIR event-timing codes (after food: `PCM`/`PCD`/`PCV`; before food:
  `ACM`/`ACD`/`ACV`; empty stomach: `ACM` + additionalInstruction text; no food instruction: `MORN`/`AFT`/`EVE`;
  bedtime: `HS`), `frequency` = number of non-zero slots, `period` 1 `d`. Every N hours → `frequency 1, period N,
  periodUnit h`. Weekly → `frequency 1, period 1, periodUnit wk`. Once → `count 1`.
  Duration → `boundsDuration {value: days, unit: "d"}`; Continue → none.
- `asNeededBoolean: true` for SOS.
- `doseAndRate[0].doseQuantity {value, unit}` (UCUM `code` where it exists: `mL`, `[drp]`, `[iU]`/`U`; otherwise unit
  text only).
- `route` and `site`: SNOMED CT codes. Look the codes up on `https://tx.fhir.org/r4` (`CodeSystem/$lookup`, codes only —
  approved) before using them; if unsure, text only.
- Pure builders/formatters in `src/lib/dosage.ts` with tests (each "how often" type, ½ doses, site, continue, the text
  and patientInstruction strings).

Existing MedicationRequests (seeded ones with `dosageInstruction[0].text` only) keep displaying as now.

## Task C — The medicine row's example text

Remove grey example values from inputs entirely. One quiet helper line above the first medicine row:
*"e.g. Amlodipine 5 mg tablet · 1-0-0 · after food · 30 days"*. Inputs start **empty**.

## Task D — Reminders inside Finish visit, with actions

1. At the top of the Finish visit panel: **"From this visit's reminders"** — the same reminders as the panel on the
   page (titles + why line), each with its action buttons. Collapsible; open by default when there are any.
2. Actions (rules R1–R9 from Spec 04):

   | Reminder | Buttons |
   |---|---|
   | R1 HbA1c due · R2 HbA1c rising | **+ Investigation: HbA1c** |
   | R3 Kidney function due | **+ Investigation: Creatinine · + Investigation: eGFR** (or one "Renal function test") |
   | R4 BP above target | **+ Note to plan** |
   | R5 Low oxygen saturation | **+ Note to plan** |
   | R6 Fever on an NSAID | **+ Investigation: Dengue NS1 antigen · + Investigation: CBC with platelets · + Advice: avoid NSAIDs, paracetamol only** |
   | R7 Hypoglycaemia risk | **+ Investigation: Fasting blood glucose · + Note to plan** |
   | R8 Smoker | **+ Advice: smoking cessation** |
   | R9 Foot and eye check | **+ Investigation: Diabetic foot examination · + Investigation: Fundus examination** |

   *Note to plan* appends the reminder's title and why line to Plan / advice. *Advice* appends a plain sentence to Plan.
   Buttons turn into "Added ✓" (undo by removing the item). **No button ever adds a diagnosis or a medicine** — the rules
   suggest what to check; the doctor decides what it means and what to give.
3. **Investigations** also get their own section in the panel (below Diagnosis): a small searchable list of common OPD
   tests — CBC, platelet count, RBS, FBS, PPBS, HbA1c, lipid profile, creatinine, eGFR, urea, LFT, TSH, urine routine,
   dengue NS1 antigen, dengue IgM, malaria antigen/smear, ECG, chest X-ray, diabetic foot examination, fundus
   examination — plus free text.
4. Saved in the **same finish transaction** as `ServiceRequest`s: `status: active`, `intent: order`, `category` laboratory
   / imaging / procedure, `code` with LOINC (labs) or SNOMED (procedures, imaging) where confirmed on tx.fhir.org, else
   text only; `subject`, `encounter`, `requester` Dr. Anu, `authoredOn` now, `reasonReference` → the condition/observation
   that triggered the reminder when added from one.
5. The **prescription slip** (and "Today's note") gets an **Investigations** section between Diagnosis and ℞.
6. Rules → actions mapping in `src/lib/reminders.ts` (extend) with tests.

## Task E — Send out and recall (timed waits)

In a GP OPD a patient is often sent out and called back: nebulisation then reassess, watching 15–30 min after an
injection, a rapid test (NS1, urine dipstick, glucose, ECG), or dilation drops in an eye clinic.

1. Doctor, patient **With doctor**: **Send out** (in the sticky bar) → reason chips *Nebulisation · Observation after
   injection · Test · Dilation drops · Other* (+ optional text) and **recall in** *10 · 15 · 20 · 30 · 45 · 60 min*.
2. Saved as `PUT Encounter`: `status: onleave` (FHIR R4: "patient temporarily absent"), statusHistory appended, and
   one complex extension `https://phoenix-clinic.lovable.app/StructureDefinition/recall` with sub-extensions
   `recall-at` (`valueDateTime`) and `recall-reason` (`valueString`). Removed on Call in. `If-Match` as always.
3. Queue: new state **Sent out** (chip: dashed maroon outline) showing the reason and a **countdown** ("recall in 12 min").
   At zero it becomes **"Recall now"** (turmeric, bold) and sorts to the **top of Ready for doctor**. Doctor's
   **Call next** prefers due recalls. **Call in** moves it back to `in-progress` (history appended).
4. Tiles: **Total waiting** includes sent-out patients, with a small "N sent out" line. Average wait stays arrival →
   *first* in-progress.
5. Patient page header shows "Sent out for nebulisation · recall 3:40 pm".
6. Transitions + tests in `visits.ts`; state table and diagram in `fhir-api.md`.

## Task F — Token + initials on staff screens

Staff screens show the token as **"14 · FB"** (initials from the display name: first letters of up to three words,
counting single-letter initials, e.g. "M. Maragatham" → MM, "G. Subramania Iyer" → GSI). The prescription slip keeps
token number + full name. (The waiting-room TV, later, will show **numbers only** — privacy.)

## Task G — Small items

1. **ABHA, honestly:** under *Recent visits*, one muted line: *"Records from other facilities would arrive through
   ABHA consent (ABDM). Not connected in this demo."* Docs: an **Interoperability and consent** section in
   `architecture.md` (Phoenix as future ABDM **HIP** and **HIU**, ABHA linking at registration, consent manager, NRCeS
   FHIR R4 profiles; references to the NRCeS IG and ABDM HIE-CM / HIP-HIU guidelines), out of scope in
   `requirements.md`, and a consent paragraph in `security.md`.
2. **Midnight-flaky tests:** the Stage 3 tests that create a visit "10 minutes ago" under today's date fail between 00:00
   and 00:10 IST. Make them use a fixed clock (`vi.useFakeTimers` / `vi.setSystemTime`) like the rest of the suite.
3. **Scar-tissue proposals** from your Stage 5 report: list them again in this report so Claudio can file them.

## Task H — Docs and changelog

CHANGELOG; `fhir-api.md` (dosage mapping, ServiceRequest, onleave + recall extension, investigations on the slip);
`requirements.md` (new CL items: catalogue, structured dosage, reminder actions, investigations, send-out/recall,
token initials; ABHA out of scope); `decisions.md` (generic-name catalogue; rules add checks and advice, never
diagnoses or drugs; onleave for recall); `architecture.md` (interoperability and consent).

## Out of scope

Medicine stock/inventory, brand names, drug interaction checks, dose checks by weight/age, paediatric dosing, the
counter display and swimlanes (Spec 07), login (Spec 08).

## Verification

Tests, tsc, build; lint ≤ baseline. Headless at 1280 and 375 (Stage 3 screenshot method): Finish visit for **Shruthi**
(R6 → NS1 + CBC + advice added) and **Fathima** (R2/R9 investigations), the medicine combobox ("amlo", "650", "moxi" →
eye drops with site), the structured row for an eye drop and an SOS inhaler, the slip with Investigations, the queue
with a **Sent out** countdown and a due recall at the top. CDP on a `ZZTest` patient: walk-in → vitals → call in →
send out (10 min, fake clock) → recall → finish with two medicines (one catalogue, one free text), one investigation
from a reminder and one typed → assert **one** finish transaction and the stored Dosage/ServiceRequest shapes → clean
up. Demo day for checks: **2026-11-24** (seed and `--clear`). Leave the tenant clean.

---

## Codio report

**Branch** `stage6-prescribing` (from `9db3ffa`, on top of v0.8.0). Commits: `stage6(A)`, `stage6(B+C)` (C's
placeholder changes sit in the same panel file, so they went in together), `stage6(D)` ×2, `stage6(E)`, `stage6(F)`,
`stage6(G)`, `stage6(docs)`, this report. No new dependencies. Tests 232 → **286**, all pass; `tsc` clean; build
passes; lint **32 errors / 6 warnings = baseline** (all new and changed code prettier-clean; no Lovable file
reformatted).

### What changed

- **A** `src/lib/medicines.ts` (+ tests): search over `src/data/medicines.json` — ≥ 2 characters, every typed word
  must prefix a word of the name (case-insensitive; "60,000" reads as one number, "0.5" keeps its point), first-word
  matches first, then catalogue order, max 8. The Medicine input is an ARIA combobox (`role=combobox`, listbox,
  `aria-activedescendant`, ↓/↑/Enter/Escape; blur keeps free text, with a "Not on the list — kept as typed" status).
  **The JSON was not edited.**
- **B** `src/lib/dosage.ts` (+ 24 tests): draft → checked `Dosage` → `text`, `patientInstruction` and FHIR
  `dosageInstruction[0]`, exactly as the spec's table; new `src/components/patient-details/medicine-row.tsx` (amount
  + unit select; How often chips; pattern M-A-N inputs or 4/6/8/12 h; food chips for oral and free-text medicines
  only; site chips for eye/ear/nose; days or Continue; the line it will print beneath). Picking fills the row from
  the catalogue default. Old MedicationRequests (text only) display as before.
- **C** no grey placeholders anywhere in Finish visit; the helper line above medicine 1; the diagnosis-search and
  follow-up hints moved into their labels (muted).
- **D** `src/hooks/use-reminders.ts` (shared with the page panel, same query keys); "From this visit's reminders"
  (collapsible, open when any) with the R1–R9 buttons via `reminderActions()` in `reminders.ts`; "Added ✓" derives
  from the draft (investigation present / text in Plan), so removing the item undoes it. `src/lib/investigations.ts`
  (+ tests): the 20 tests, search, free text, `buildServiceRequest`. ServiceRequests go in the finish transaction
  (between Conditions and MedicationRequests); the slip reads them as a 7th search in the same visit-record batch;
  Today's note lists them through an "Investigations:" section in the note text (no extra request).
- **E** `visits.ts`: `in-progress ⇄ onleave`, `sendOutEncounter` (extension `recall` with `recall-at`/`recall-reason`),
  stage `sent-out`, `isRecallDue`, queue order, `nextToCall(…, now)`, `queueStats.sentOut`; the recall extension is
  stripped on Call in. `useVisitActions().run("send-out", visit, out)` — one optimistic `PUT Encounter` with
  If-Match. Send out button + dialog in the doctor's sticky bar; header line; chip "Sent out" (dashed maroon) /
  "Recall now" (turmeric, bold); "Sent out: Test: NS1 rapid test · recall in 9 min" under the reason; "N sent out"
  under Total waiting; Call next shows "Recall · Token 8 · PS · P. Shruthi".
- **F** `tokenInitials` / `tokenWithInitials` in `patient.ts` (+ tests): queue and appointments rows (initials under
  the number), patient header, sticky bar, Finish visit, Record vitals, Checkout, Call next. Slip unchanged.
- **G** ABHA line under Recent visits; `visit-queries.test.tsx` pins `Date` (`vi.useFakeTimers({ toFake: ["Date"] })`
  at 2026-11-24 11:30 IST — timers stay real for `waitFor`). Verified the fix: pinning 00:05 IST makes 2 tests fail,
  11:30 passes.
- **H** CHANGELOG (Unreleased), fhir-api.md (recall extension, reads, ServiceRequest, investigation codes, Dosage
  table, status model + diagram, tiles/order), requirements.md (CL-21…26; ABHA, lab interface, stock/brands/checks
  out of scope), decisions.md (D-025 catalogue, D-026 actions never diagnose or prescribe, D-027 onleave + recall),
  architecture.md (§7 Interoperability and consent; lib table; batch of seven), security.md (consent paragraph,
  suggestions stay suggestions), operations.md (`--clear` now also deletes ServiceRequests).

### Codes (tx.fhir.org `CodeSystem/$lookup`, codes only)

All routes, sites and investigation codes in fhir-api.md were looked up. **Left/right eye structure 8966001 and
18944008 are inactive** in current SNOMED CT (the display still comes back, only the `inactive` property says so);
I used 1290031003 / 1290032005 "Structure of left/right eye proper". Fundus examination → 53524009 Ophthalmoscopy.
Malaria antigen / smear is text only (no single code for both). ServiceRequest categories: 108252007 Laboratory
procedure, 363679005 Imaging, 71388002 Procedure (103693007 Diagnostic procedure is inactive).

### How each criterion was verified

Headless Debian Chromium over CDP (Node built-ins only), dev server on CT110, real tenant, demo day **2026-11-24**
seeded and browser clock shifted to it (Stage 5 method); every route visited once before counting requests.
Screenshots in `docs/specs/06-screens/` (full-page shots by growing the viewport, no `captureBeyondViewport`).

| Criterion | Evidence |
|---|---|
| Combobox "amlo", "650", "moxi" | `medicine-search-amlo-375`, `medicine-search-650-375`; "moxi" → Moxifloxacin 0.5% eye drops only; keyboard ↓ Enter picks (scripted) |
| Eye drop with site; SOS inhaler | `medicine-eye-drop-375` ("1 drop · left eye · every 6 hours · 5 days"), `medicine-sos-inhaler-375` ("2 puffs · when needed (SOS) · continue"); finishing without a site shows "Choose the eye." |
| Shruthi R6 → NS1 + CBC + advice | `finish-reminders-shruthi-before-1280` / `-added-1280`: three "Added ✓"; Plan got the advice sentence; Investigations list both "(from a reminder)" |
| Fathima R2/R9 investigations | `finish-reminders-fathima-1280`, `finish-fathima-investigations-medicines-1280` (HbA1c, foot, fundus added; R4 note in Plan; catalogue + eye drop + free-text rows) |
| Slip with Investigations | `slip-investigations` (print media): Diagnosis → **Investigations** "HbA1c, Urine microalbumin" → ℞ with structured lines |
| Queue Sent out countdown; due recall at top | `queue-sent-out-1280` ("recall in 10 min", "1 sent out"), `queue-recall-now-1280` / `-375` (Recall now first among waiting, Call next "Recall · Token 8 · PS"); `patient-header-sent-out-1280` ("Sent out for test: NS1 rapid test · recall 12:18 pm"); `send-out-dialog-1280`, `patient-bar-send-out-1280` / `-375` |
| Token initials | visible in all queue / panel / bar shots ("8 · PS", "12 · CSO", "1 · SNK") |
| **CDP ZZTest flow** | Patient `Asha ZZTest-Prescribe` + an active T2DM Condition (so R1 offers HbA1c). Front desk: Book → walk-in → Record vitals (one transaction, as before). Doctor 11:52: Call in → Send out (Test "glucometer", 10 min) → **1 write: `PUT Encounter`**, `onleave` + recall extension. Clock 12:03: row "Recall now", Call in → Finish: + Investigation HbA1c (reminder), "Urine microalbumin" typed + Enter, "650" → Paracetamol 650 (catalogue), "Benfotiamine 150 mg" free text 1 · 1-0-0 · after food · 30 days → **1 write: `POST /api/fhir`** (transaction: DocumentReference, 2 ServiceRequest, 2 MedicationRequest, PUT Encounter). Read back from the server: HbA1c `ServiceRequest` with LOINC 4548-4, laboratory category, `reasonReference` → the Condition; the typed one text-only; both MedicationRequests with the Dosage shapes in fhir-api.md; Encounter history `arrived>triaged>in-progress>onleave>in-progress>finished`, recall extension gone |
| No extra requests from the panel's reminders | Opening Finish visit 70 s after the page loaded: only `GET PractitionerRole` (the existing once-per-session clinic lookup for the save). Without the fix (`refetchOnMount: false`, commit `c38edfe`) the six reminder sources would refetch once stale (default `staleTime` 60 s); the panel's Stage-4 conditions query had the same issue and got the same fix |
| Tenant clean | ZZTest resources deleted by exact ids (12, listed by the cleanup script); demo day `--clear`ed twice; afterwards 0 appointments on 2026-11-24, 0 ServiceRequests on the tenant, 0 ZZTest patients. Seeded patients and Claudio Ponti untouched |

Console: no errors except React's hydration warning on the queue's day line — expected with the shifted browser
clock (SSR renders the real date), as in Stage 5.

### Deviations and judgement calls (please check)

1. **Nasal site**: the spec lists only "Nose", so it is preselected for nasal forms (still saved as a SNOMED site).
2. **Empty stomach** with a pattern maps each slot to `ACM`/`ACD`/`ACV` + `additionalInstruction` "On an empty
   stomach" (the spec names `ACM`, the 1-0-0 case). Food that timing can't carry (every N hours, weekly, SOS…) also
   goes to `additionalInstruction`.
3. **Pattern with different numbers** (1-0-½): `doseAndRate` is omitted (one Dosage can't hold two doses); the text
   and patient instruction carry it. Equal numbers: dose = amount × number (3 drops · 1-1-1 → 3 drops).
4. **Continue** prints as "· continue" in the line and "until the doctor tells you to stop" for the patient.
5. New MedicationRequests no longer write `dispenseRequest.expectedSupplyDuration` (duration lives in
   `boundsDuration`; avoids "5 days" twice on the slip).
6. Button labels follow the spec; the added items keep the button's wording ("CBC with platelets", "Creatinine",
   "Fasting blood glucose") while the search list says "CBC", "Serum creatinine", "Fasting blood sugar (FBS)". R3 has
   two buttons (creatinine, eGFR).
7. **Advice sentences** (my wording, appended to Plan): R6 "Avoid painkillers like ibuprofen and diclofenac; take
   only paracetamol for fever or pain." R8 "Stop smoking. Ask the clinic for help to quit." Change if Claudio prefers.
8. **Not in the spec, needed for E to be usable:** after Send out the doctor is taken to the queue, and what was typed
   in Finish visit is kept in memory per visit until finish (a reload loses it). Send-out reason is required ("Other"
   needs text); recall defaults to 15 min. The countdown sits under the reason (the "Waiting" column stays waiting).
9. `clinical.ts` readings now carry the Observation `id` (so R4/R5/R6 can cite the vital as `reasonReference`);
   `frequencyText` (R7) also reads the new dosage text ("1 tablet · 1-0-½ · …").
10. `seed-demo-day.mjs --clear` deletes ServiceRequests (needed, or the Encounters can't be deleted).
11. Catalogue observation, not edited: Amlodipine's default has no food instruction, while the helper line the spec
    asked for reads "…· 1-0-0 · after food · 30 days". Harmless, but the example and the default differ.

### Scar-tissue proposals

From Stage 5 (still to file):
- **[phoenix] To test another clinic day, shift the browser clock, not the server.** `Page.addScriptToEvaluateOnNewDocument`
  with a `Date` subclass offset by (target − now); expect a hydration warning (#418) because SSR used the real date.
- **[global] `innerText` follows CSS `text-transform`.** Hit again this stage: the slip's "INVESTIGATIONS" heading.
  Wait on data text, or compare case-insensitively.
- **[phoenix] Tests that build "today" from `Date.now() − N min` fail for N minutes after IST midnight.** Pin the
  clock; with React Query + `waitFor`, fake only `Date` (`vi.useFakeTimers({ toFake: ["Date"] })`).

New:
- **[global] SNOMED `$lookup` returns a display for inactive concepts.** Left/right eye structure (8966001,
  18944008) look fine but are inactive; check the `inactive` property (`&property=*`), and prefer the current
  "… proper" body-structure concepts (1290031003 / 1290032005).
- **[phoenix] React Query's 60 s default `staleTime` turns a panel that "reuses" page queries into a refetch.** A new
  observer mounting on stale data refetches; for drawers that must add no requests, pass `refetchOnMount: false`
  and count requests after waiting > 60 s, not right after load.
- **[phoenix] Headless runs share the tenant's day state.** A due recall left by an earlier run is (correctly) taken
  first by Call next; click the specific row, or `--clear` and reseed between runs.
