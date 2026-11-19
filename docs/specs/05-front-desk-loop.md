# Spec 05 — Stage 5: the full front-desk loop — no duplicates, checkout, follow-up, Rx slip, dictation

| | |
|---|---|
| Author | Claudio (workflow by Bala) |
| Implementer | Codio (CT110) |
| Branch | `stage5-front-desk-loop` (from `github/main` at `7abcd89` / v0.7.0 or later) |
| Judging criteria served | 5 Business use case · 4 UX · 2 Performant FHIR · 1 |
| New dependencies | None |
| Status | Ready for implementation |

## Why — Bala's workflow

**Front desk:** register the patient (walk-in or later), **without creating duplicates** → check in → *waiting for
vitals* → record vitals → *ready for doctor*.
**Doctor:** call next → review the hitlist → diagnose → prescribe and set the **follow-up** → finish. The doctor's
time is for patients only.
**Front desk again — checkout:** read the note, **print the prescription slip**, **book the follow-up**, take payment
**if the clinic chooses to record it** → done.

Practitioners in India are often reluctant to let software know their income, so payment recording is a clinic
setting, **off by default**.

---

## The visit model, updated

| Stage (UI label) | Encounter | Appointment |
|---|---|---|
| Booked | — | `booked` |
| **Waiting for vitals** (was "With front desk") | `arrived` | `arrived` |
| Ready for doctor | `triaged` | `arrived` |
| With doctor | `in-progress` | `arrived` |
| **Checkout** (new) | `finished` | `arrived` |
| Done | `finished` | `fulfilled` |
| No-show / Cancelled | `cancelled` if any | `noshow` / `cancelled` |

Doctor's **Finish visit** now leaves the Appointment `arrived` (it no longer sets `fulfilled`); **checkout** sets it
`fulfilled`. Tiles: **Done** (fulfilled) · **Waiting for vitals** · **With doctor** · **Total waiting** (arrived +
triaged); the Done tile shows a small "N at checkout" line when any. Update `visits.ts` transitions + tests and the
status diagram in `fhir-api.md`.

## Task A — Contact details and duplicate check

1. Patient form: optional **Mobile** (India: 10 digits starting 6–9, `+91` prefix shown, stored as
   `telecom {system: phone, use: mobile, value: "+91XXXXXXXXXX"}`) and optional **Email** (simple format check,
   `telecom {system: email}`). Shown on the patient header.
2. **Possible matches** while registering (Book dialog → New patient, and the Patients → New patient form): after
   the given name has ≥ 3 characters, or a full mobile/email is entered, debounce 300 ms and show up to 5
   **"Possible existing patients"** — photo, display name, age · sex, mobile (masked except last 4), last visit
   date — each with **Use this patient**. Matching (all server-side, parallel, `_elements` trimmed):
   - `Patient?given=<first 4 letters of given>` (HAPI `given` is a prefix match) filtered client-side by sex when set
     and birth year ± 1 when a DOB is entered;
   - `Patient?phone=<+91…>` when a full mobile is entered; `Patient?email=<…>` when a full email is entered.
   A phone or email hit ranks first and is labelled "Same mobile" / "Same email".
   Choosing a match closes the new-patient form and continues the booking with that patient. Creating anyway is
   allowed ("None of these — create new").
3. **Shared numbers are normal** (families share one mobile or email, especially for elders). A phone/email hit
   is a **hint, not an identity**: label it "Same mobile — may be a family member's" / "Same email — may be shared",
   never auto-select or merge. Several patients may hold the same mobile; that is valid. Household linking
   (`RelatedPerson`, a master patient index) is **out of scope** — list it as a known limitation in
   `requirements.md` and the backlog in `roadmap.md`.
4. Ranking/filtering in `src/lib/patient-match.ts` with tests (Karthikeyan / Karthikeyen / R. Karthik share
   "Kart"; DOB ± 1 year; phone hit outranks name hit).
5. Demo cast: no mobile numbers (India has no fictional range; never invent real-looking numbers). Add emails
   only on the `@example.com` domain (reserved) to two cast members in `demo-patients.json` (e.g.
   `aishwarya.nair@example.com`, `nikhil.kumar@example.com`) and re-run `seed-demo-patients.mjs`.

6. **Date of birth may be unknown** (common among elderly patients). The patient form gets a toggle **Exact date /
   Age only**. *Age only* takes whole years (0–120) and stores a **partial `birthDate` of the year only**
   (FHIR allows `YYYY`), plus the extension `https://phoenix-clinic.lovable.app/StructureDefinition/birthdate-estimated`
   (`valueBoolean: true`) on `Patient.birthDate`'s element (`_birthDate.extension`). Display: **"~75 y"** and "Born
   about 1951"; age-from-birthDate everywhere must cope with `YYYY` and `YYYY-MM` (Synthea and Lovable code assumed
   full dates — find and fix every place). The duplicate check uses birth year ± 2 when either side is estimated.
   Tests: partial dates in age, display, sorting, matching and the form round-trip. Editing an exact-DOB patient never
   turns it into an estimate unless the user switches the toggle.

**Accept when** typing "Karth" with sex Male shows R. Karthikeyan; entering `aishwarya.nair@example.com` shows
Aishwarya Nair as "Same email"; picking a match books the existing patient; a
new patient registered with "Age only: 75" is stored as `birthDate: "1951"` (in 2026) with the estimate flag and
shows "~75 y" everywhere.

## Task B — Follow-up set by the doctor

In **Finish visit** add **Follow-up**: chips *None · 3 days · 1 week · 2 weeks · 1 month · 3 months* + an optional
"for" text (e.g. "BP review"). When not *None*, the same finish transaction adds an `Appointment` with
`status: proposed`, `requestedPeriod` = [today + period − 2 days, today + period + 2 days] (clinic dates; for 3 days:
± 1 day), `reasonCode[0].text` = the "for" text or "Follow-up", participants Patient + Dr. Anu (both `needs-action`), and
`supportingInformation` → the Encounter, and the Phoenix token system **not** set (a
token is assigned only when booked).

## Task C — Checkout (front desk)

1. A finished visit shows on the Queue as **Checkout** (chip: cream with maroon outline), front desk action
   **Checkout**. It opens a checkout panel (sheet on phone):
   - **Visit summary**: diagnoses, medicines (1-0-1), plan/advice, the doctor's follow-up request.
   - **Print prescription** (Task D).
   - **Follow-up**: if proposed — a slot picker limited to the requested period and clinic sessions (reuse the
     booking slot logic, 15-min steps, 09:00–13:00 and 17:00–20:00); **Book follow-up** turns the proposed
     Appointment into `booked` with `start`/`end`, token not yet assigned (tokens are per visit day — assign on the
     day at check-in, as today). "Not now" leaves it proposed.
   - **Payment** — per the clinic setting (Task E): nothing / "Paid" toggle / fee + Cash·UPI + Paid.
   - **Complete checkout** → one transaction: Appointment `fulfilled` (+ the follow-up booking and the Invoice when
     applicable).
2. **Appointments** page: proposed follow-ups not yet booked appear in a "To book" list (patient, requested
   window, reason) with **Book**.
3. Front desk sees a quiet "**Follow-ups to book: N**" line on the Queue when any are pending today.

## Task D — Prescription slip (A5, printed by the front desk)

Route `/visit/$encounterId/print` (opens in a new tab from checkout; also reachable from the patient page's
"Today's note"). Print stylesheet for **A5 portrait**, also fine on A4; nothing but the slip prints.

- **Header:** Swasthya Clinic, address line, "Dr. Anu Darshini, MBBS" and **"Reg. No. DEMO-0001"** (an obviously
  fake registration number — never a real-looking one).
- **Patient:** name (`name.text`), age · sex, date, token, mobile if present.
- **Today:** vitals line (BP, pulse, temp °F, SpO₂, weight).
- **Diagnosis:** today's diagnoses.
- **℞:** numbered medicines — drug (generic name as typed), dosage (1-0-1 + text), duration.
- **Advice / plan**, **Follow-up:** booked date and time, or the requested window ("in about 2 weeks").
- Footer: signature line, "Generated by Phoenix — synthetic demo data" in small print.
- Black on white for print (no cream backgrounds), Mukta Malar, body ≥ 11 pt.
- Data: from the Encounter + its DocumentReference, Conditions, MedicationRequests, vitals, follow-up Appointment.
  Use **one batch request** (`Bundle.type = batch` of GETs) for the print view — it is a one-shot page.

## Task E — Clinic settings (privacy by default)

1. **Settings** page (`/settings`, gear icon in the shell; both roles can open it — no auth, see security.md).
2. **Payments**: *Off* (default) · *Mark as paid only* · *Record amounts*; **Default consultation fee (₹)** shown
   only for *Record amounts*.
3. Stored on the clinic `Organization` as extensions, system base `https://phoenix-clinic.lovable.app/StructureDefinition/`:
   `payment-recording` (`valueCode`: `off` | `paid-flag` | `amounts`) and `default-fee` (`valueMoney`, INR). Saved with
   `If-Match`. A short explanation under the setting: *"Phoenix does not need to know what the clinic earns. Choose
   what to record."*
4. Payment record (checkout): `Invoice` — `status: balanced`, `subject` Patient, `participant` Sheikh Rahman,
   `issuer` clinic, `date` now, `note` "Encounter/<id>" reference via `extension` or `lineItem.chargeItemCodeableConcept.text`
   = "Consultation"; **`totalGross` only in *amounts* mode**, plus payment mode (Cash/UPI) as a `note`. Nothing
   created in *off* mode.
5. *amounts* mode only: Queue shows "**Collected today ₹N**" (sum of today's balanced Invoices) — **front desk role
   only**, never on the doctor's view or the TV.

## Task F — Dictation for the doctor's notes (level 1)

A 🎤 button on Complaint, Findings and Plan in Finish visit, using the browser's built-in `SpeechRecognition`
(`webkitSpeechRecognition`), `lang = "en-IN"`, interim results shown greyed, final text appended at the cursor;
tap again to stop. Hidden when the browser lacks it (Firefox); a tooltip says "Dictation uses your browser's speech
service". No other dictation (medicine rows stay typed). Add the privacy note to `security.md` (audio goes to the
browser vendor's speech service — demo data only).

## Task G — Fix-ups from Stage 4

1. **Queue-row Finish visit** (doctor) opens the patient page with the Finish panel open — never a note-less finish.
2. **Duplicate requests on the patient page:** on a cold load the live app fetched Patient, Condition and
   MedicationRequest twice (~70 ms apart), then the rest once. Reproduce on a production build first; fix the cause
   (key mismatch between header and sections? hydration refetch?). If it does not reproduce, say so with evidence.
3. **`seed-demo-day.mjs --clear`** deletes everything that **references** that day's demo Encounters or Appointments,
   tagged or not (Observations, DocumentReferences, Conditions, MedicationRequests, Invoices, proposed follow-up
   Appointments), children first — so a rehearsal day can always be reset. Keep it refusing to touch anything not
   linked to a demo-tagged visit.
4. **Diagnosis codes:** Bala approves looking up the 18 unchecked SNOMED codes on the public terminology server
   `https://tx.fhir.org/r4` (`CodeSystem/$lookup?system=http://snomed.info/sct&code=…`) — codes only, no patient data,
   nothing installed. Fix wrong ones; list results in the report.

## Task H — Docs and changelog

CHANGELOG; `requirements.md` (CL-15 duplicate check, CL-16 checkout, CL-17 follow-up, CL-18 Rx slip, CL-19 payment
setting, CL-20 dictation); `fhir-api.md` (telecom, matching searches, proposed Appointment, Invoice, Organization
extensions, batch for print, new state model); `security.md` (dictation audio, settings without auth, masked
mobile); `decisions.md` (follow-up as proposed Appointment; payments off by default; checkout before fulfilled);
`operations.md` (`--clear` scope).

## Out of scope

The waiting-room TV (Stage 6), level-2/3 dictation, receipts, GST, partial payments, refunds, SMS/WhatsApp
reminders, real authentication.

## Verification

Tests, tsc, build; lint ≤ baseline. Headless at 1280 and 375: duplicate matches for "Karth" and the example.com
email; Finish visit with follow-up chips and the mic button (Chromium); checkout in each payment mode; the Rx slip
rendered with print media emulation (`Emulation.setEmulatedMedia {media:"print"}`), A5. CDP on a `ZZTest` patient:
register (with a duplicate prompt) → book walk-in → vitals → call in → finish with a diagnosis, a medicine and a
2-week follow-up → checkout (book the follow-up, mark paid) → assert the records and request counts → clean up
(`seed-demo-day --clear` on a future demo day must remove everything the run wrote there). Set payments back to
**Off** at the end. Leave the tenant clean.

---

## Codio report

**Branch** `stage5-front-desk-loop`, 11 commits on top of the spec (A, B, C, D, E, F, G ×2, C fixes, docs, A fix).
**Checks:** `bun run test` 232/232 · `tsc --noEmit` clean · `bun run build` passes · lint **32 errors / 6 warnings**
(baseline 34 / 6; every new or changed line is prettier-clean). No dependencies added. Verified end to end in
headless Chromium (CDP, Node built-ins) against a **production build** (Nitro `node-server`) on the real tenant.

### How the run was set up
Only today's visits can be worked on, so the run used demo day **2026-11-23** (seeded, approved) with the browser
clock shifted to 11:30 IST that day (`Date` offset injected before page scripts; the server and proxy untouched).
The shifted clock causes a React #418 hydration warning (server renders the 19th); a separate pass with the real
clock over `/`, `/patients`, `/appointments`, `/settings` and the print page had a **clean console**.

### Task A — Contact details and duplicate check
Mobile (+91, 10 digits 6–9) and email (stored lower-cased: HAPI's `email` search is case-sensitive, checked on the
tenant) as `telecom`; other contact points are kept. **Possible existing patients** (`patient-match.ts`, 13 tests):
parallel `given`-prefix / `phone` / `email` searches, 300 ms debounce, each cached per term, filtered by sex and
birth year (±1, ±2 when either side is an estimate or a year-only date), phone/email hits first and labelled as
hints, at most five, then one Encounter search for the matches' last visits. **Age only** stores `birthDate`
`"1951"` + `_birthDate` `birthdate-estimated`; ages/dates cope with `YYYY` and `YYYY-MM` (list, cards, header, queue,
booking picker, reminders, matching); an exact date never turns into an estimate (tests for age, display, sorting,
matching and the form round-trip).
- "Karth" + Male → **R. Karthikeyan** (1280, 375). `aishwarya.nair@example.com` → **Aishwarya Nair, "Same email —
  may be shared"**. "Use this patient" in the Book dialog continued the booking with her (`POST Appointment`).
- "Karthik ZZTest-Elder", Male: prompt showed R. Karthikeyan; with **Age only 75** he dropped out (±2 y), with 49 he
  came back. Stored `birthDate: "1951"` + flag (read back); shows **~75y** in the list, cards ("Born about 1951"),
  queue row, header and slip.
- Cast: `example.com` emails on Aishwarya Nair and S. Nikhil Kumar; `seed-demo-patients.mjs` reported 2 updated,
  256 unchanged.
- **Not done through the UI:** typing a mobile (no fictional Indian range; I didn't want a real-looking number in the
  tenant). `Patient?phone=+91…` was checked once on the tenant with a ZZTest probe patient, then deleted.

### Task B — Follow-up
Chips + "For" text; the finish transaction gained `POST Appointment` (proposed, FOLLOWUP, `requestedPeriod` ±2/±1 d,
`reasonCode`, `description` "Follow-up in about 2 weeks", Patient + Dr. Anu `needs-action`, `supportingInformation`
→ Encounter, no start, no token). 1 month = 30 days, 3 months = 90. Read back: window 5–9 Dec for 2 weeks from 23 Nov.

### Task C — Checkout
New stage model as specified (`visits.ts` + tests): Finish leaves the Appointment `arrived` → **Checkout** chip
(cream, maroon outline) → **Complete checkout** = one transaction (`PUT Appointment` fulfilled + `PUT` follow-up
booked, both If-Match, + `POST Invoice`). The day query adds `_revinclude:iterate=Appointment:supporting-info`, so
follow-ups ride in the same one request. "Follow-ups to book: N" (desk), **To book** list + Book on Appointments.
Booked follow-ups have no token; **check-in gives the day's next token** — verified on 28 Nov: token `2026-11-28/1`.
- Done tile "2 at checkout"; paid-flag checkout booked Sun 6 Dec 10:15 and wrote an Invoice with **no amount**;
  amounts checkout (Fathima, ₹300 prefilled, UPI) wrote `totalGross` 300 INR + "Paid by UPI"; queue showed
  **Collected today ₹300** to the desk; switching to the doctor hid it.

### Task D — Prescription slip
`/visit/$encounterId/print`: **one request** (a `batch` of six GETs), print CSS A5 portrait, black on white, only the
slip. `Page.printToPDF` (preferCSSPageSize): **1 page, 420 × 595 pt (A5)**. Also linked from Today's note.

### Task E — Settings
`/settings` (gear, both roles), saved with If-Match against the loaded version. Off → Mark as paid only → Record
amounts (₹300) → **Off**, each `PUT Organization` 200. I then removed the leftover test `default-fee`; the
Organization now holds only `payment-recording: off` (before the run it had no extension — both read as Off).

### Task F — Dictation
🎤 on Complaint, Findings, Plan (`webkitSpeechRecognition` exists in headless Chromium; buttons present, tooltip).
Audio itself can't be exercised headless; `insertDictation` (caret insert) has tests. security.md updated.

### Task G — Fix-ups
1. Queue-row Finish visit → patient page with the panel open, **no writes** until the doctor saves (landed in the C
   commit, since removing the note-less finish was part of the new model).
2. **Duplicates did not reproduce** on the production build: 9 FHIR requests per cold load, each exactly once, over 3
   doctor runs, a front-desk run, Patients list hover → click, and queue → patient. Differences from the live app
   I couldn't rule out without loading it (I didn't): Cloudflare Workers runtime, Lovable's injected scripts.
   **Found instead:** `AllergyIntolerance` started ~850 ms late (the allergies line mounts after the Patient
   arrives); now at +1 ms with the others.
3. `--clear` walks from the day's demo-tagged visits through everything that references them, tagged or not, children
   first. On the run: **82 deleted** (14 Appointments incl. a follow-up, 10 Encounters incl. one checked in from
   that follow-up on 28 Nov, 56 vitals, a note, an Invoice); the ZZTest visit and a test booking, not linked to a
   demo visit, were left alone. Second run: 80 deleted, day empty.
4. **SNOMED:** all 33 codes looked up with `CodeSystem/$lookup` on tx.fhir.org — **all exist and are active; none
   wrong.** The 18 not on the tenant: 386661006 Fever · 34014006 *Viral disease* · 25374005 *Gastroenteritis* ·
   62315008 *Diarrhea* · 4834000 Typhoid fever · 61462000 Malaria · 68566005 *Urinary tract infectious disease* ·
   230572002 *Neuropathy due to diabetes mellitus* · 302866003 *Hypoglycemia* · 281239006 *Acute asthma* ·
   195951007 *Acute exacerbation of COPD* · 25064002 Headache · 404640003 Dizziness · 4556007 Gastritis ·
   235595009 *Gastroesophageal reflux disease* · 9826008 Conjunctivitis · 128869009 *Infestation by Sarcoptes
   scabiei var hominis* · 47382004 *Dermatophytosis* · 197480006 Anxiety disorder · 54150009 *Upper respiratory
   infection* (italics: SNOMED's term differs from our label). Change made: `coding.display` now carries SNOMED's
   preferred term; the doctor's label stays `code.text`.

### Network (production build)
| Action | FHIR requests |
|---|---|
| Queue, doctor | 1 (day) |
| Queue, front desk | 2 (day + settings, cached 5 min); 3 in amounts mode (+ Invoices) |
| Patient page cold | 9 (8 parallel + day), no duplicates |
| Duplicate check | given / phone / email in parallel (one each per term) + 1 last-visits search |
| Finish visit | 1 transaction + day refetch |
| Open checkout | 1 batch (+ the session-cached clinic lookup, warmed) |
| Complete checkout | **1 transaction** + day refetch (after the fixes commit; the first run also refetched the record and Invoices — fixed) |
| Book from "To book" | 1 PUT + the To-book list refetch |
| Prescription slip | 1 batch |
| Save settings | 1 PUT |

### Deviations / for you to decide
1. **Patients page → "Use this patient"** opens that patient's page (there is no booking to continue there).
2. **Invoice → Encounter link** is an extension (`invoice-encounter`), the spec's first option.
3. **Follow-up token at check-in** is a PUT, not a conditional create like booking: two devices checking in two
   token-less follow-ups in the same second could get the same number. Rare; say if you want it hardened.
4. **Extra fixes not in the spec:** the allergies waterfall (G2 area); "No visits on record" only when the last-visit
   search was complete (a Synthea patient with many visits can fill its 50-row page) — this last one is covered by
   tsc/lint/tests only, not re-run in the browser.
5. **Pre-existing test flake** (not changed): two `visit-queries.test.tsx` tests seed a visit "10 minutes ago" under
   today's key, so between 00:00 and 00:10 IST they fail (seen at 00:07; 232/232 at 00:10). Bala's merge command runs
   the tests — avoid that window or ask me to pin the fixtures' time.
6. CL-11 (TV) now says "Planned (Stage 6)" in requirements.md, per this spec's out-of-scope line.

### Tenant state
As found: 21 patients, 0 `ZZTest`, nothing on or after 20 Nov, no proposed follow-ups, no Invoices, no visit notes,
cast unchanged apart from the two emails. Payments **Off**. 19 Nov still has one visit that isn't mine (Aditya Varma
walk-in, token 1), left alone.

### Screens (`05-screens/`, WebP)
dup-karth-1280, dup-email-1280/375, register-dup-prompt-1280, patients-estimated-1280/375,
zztest-patient-estimated-1280, zztest-header-1280, finish-followup-1280/375, finish-mic-375,
queue-checkout(-row)-1280/375, checkout-off-1280, checkout-paid-flag-1280, checkout-amounts-375,
queue-collected-375, settings-amounts-375, settings-off-375, to-book-1280, book-follow-up-1280, rx-slip-screen,
rx-slip-print-a5. (Patient photos are blank in some full-page captures: lazy images, as in Stage 4.)

### Proposed scar-tissue entries
- **[phoenix] To test another clinic day, shift the browser clock, not the server.** The queue and check-in only
  work on "today". `Page.addScriptToEvaluateOnNewDocument` with a `Date` subclass offset by (target − now) lets a
  headless run work a seeded future demo day; expect a hydration warning (#418) because SSR used the real date.
- **[global] `innerText` follows CSS `text-transform`.** A headless wait for "Reason for visit" never matched the
  `uppercase` eyebrow ("REASON FOR VISIT"). Wait on data text, or compare case-insensitively.
- **[phoenix] Tests that build "today" from `Date.now() − N min` fail for N minutes after IST midnight.** Seen at
  00:07 IST. Pin the clock (`vi.setSystemTime`) in time-of-day-sensitive fixtures.
