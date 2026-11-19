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

_To be filled in by Codio._
