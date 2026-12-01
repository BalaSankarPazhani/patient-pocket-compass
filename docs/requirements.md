# Requirements

## 1. Context

**Business case.** A single-doctor outpatient clinic in a tier-2 Indian city (and similar settings, e.g. Liberia):
60+ patients a morning, about three minutes per patient, one front-desk person who also takes vitals, cheap
tablets on patchy Wi-Fi, and patients whose history sits at other facilities. Phoenix gives that clinic a queue,
appointments and an at-a-glance patient view on open standards (FHIR R4), so records can move between facilities.

**The clinic in the demo.** Swasthya Clinic, Pondicherry — Dr. Anu Darshini (doctor), Mr. Sheikh Rahman (front
desk). All patients and records are synthetic.

## 2. Users

| Role | Does | Device |
|---|---|---|
| Front desk (Mr. Sheikh Rahman) | Registers patients (without duplicates), books appointments and walk-ins, checks patients in, takes vitals, sends them to the doctor; checks patients out (prescription slip, follow-up booking, payment if the clinic records it) | Desktop or tablet at the desk |
| Doctor (Dr. Anu Darshini) | Sees the queue, calls patients in, reviews history and today's vitals, finishes visits (notes, diagnoses, medicines, follow-up) | Desktop or tablet in the room |
| Patient | Waits; sees their token called (planned waiting-room screen) | TV in the waiting room |
| Operator (Bala) | Seeds the clinic and demo data, deploys | CT110 / Lovable |

## 3. Challenge requirements (Medblocks FHIR challenge)

| ID | Requirement | Status | Delivered by |
|---|---|---|---|
| CH-1 | List patients with name, gender, date of birth | Done — the clinic's register (Swasthya's patients; the Synthea patients are another facility's, reached by consent, D-045) | 0.1.0; photos 0.4.0; 10 |
| CH-2 | Create patients with validated fields (DOB not in future, fixed gender set) | Done | 0.1.0 |
| CH-3 | Edit patients and save back to the server | Done | 0.1.0; safe edit 0.2.0 |
| CH-4 | Search patients by name (server-side, partial) | Done | 0.1.0 |
| CH-5 | Patient details: demographics at top | Done | 0.1.0 |
| CH-6 | Vital signs: BP, HR, temperature, RR, SpO₂, height, weight, BMI | Done | 0.1.0 |
| CH-7 | Active conditions and diagnoses | Done | 0.2.0, grouping 0.3.0 |
| CH-8 | Active medications | Done | 0.2.0 |
| CH-9 | Server-side proxy adds the Authorization header; browser calls the proxy | Done | 0.1.0 |

Judging (10 points each): basic requirements · performant FHIR use (network tab, perceived speed) · deployed and
accessible · visual design and UX · business use case. Submission includes a demo video.

## 4. Clinic requirements

| ID | Requirement | Status | Spec |
|---|---|---|---|
| CL-1 | Queue is the home page for every role | Done (0.4.0) | 02 |
| CL-2 | Queue tiles: Done, With front desk, With doctor, Total waiting; average and longest wait | Done (0.4.0) | 02 |
| CL-3 | Book an appointment with a reason for visit; walk-in or later slot; daily token numbers | Done (0.4.0) | 02 |
| CL-4 | Check in → send to doctor → call in → finish, recorded with timestamps | Done (0.4.0) | 02 |
| CL-5 | Role-appropriate actions for front desk and doctor | Done (0.4.0); enforced by the server since Stage 8 (CL-35) | 02, 08 |
| CL-6 | Patient photos with initials fallback | Done (0.4.0); taken in the app since 07 (CL-32) | 02 |
| CL-7 | Indian names: optional family name, initials | Done (unreleased) | 02b |
| CL-8 | Clinic's own demo patients with realistic local histories | Done (unreleased) | 02b |
| CL-9 | Front desk records vitals as FHIR Observations linked to the visit | Done (unreleased) | 03 |
| CL-10 | Doctor's at-a-glance view: today's vitals vs last visit, flags, problems, medications | Done (unreleased): visit header, today-vs-last tiles, labs panel, recent visits | 03, 04 |
| CL-11 | Waiting-room token screen | Planned (Stage 10) | — |
| CL-12 | Optional AI "check during this visit" suggestions (MedGemma), each linked to its source record, off by default | Planned | 06 |
| CL-13 | "Check during this visit": deterministic rule-based reminders (R1–R9), each linked to its source records, labelled illustrative | Done (unreleased) | 04 |
| CL-14 | Finish a visit with notes, diagnoses and medicines saved as FHIR (DocumentReference, Condition, MedicationRequest) in one transaction; front desk can correct vitals before call-in | Done (0.7.0) | 04 |
| CL-15 | Register without duplicates: possible existing patients by given-name prefix, mobile or email (a shared mobile/email is a hint, never an identity); optional mobile and email; Age only when the date of birth isn't known | Done (unreleased) | 05 |
| CL-16 | Checkout at the front desk: the visit is done only when checked out (summary, slip, follow-up, payment) in one transaction | Done (unreleased) | 05 |
| CL-17 | The doctor sets a follow-up; the desk books it in the requested window (at checkout or from "Follow-up calls"); once the window has passed, in the next 14 open days | Done (unreleased) | 05, 09c |
| CL-18 | A5 prescription slip printed by the front desk | Done (unreleased) | 05 |
| CL-19 | Payment recording is a clinic setting, off by default (off / paid flag / amounts) | Done (unreleased) | 05 |
| CL-20 | Dictation for the doctor's notes (browser speech service, level 1) | Done (unreleased) | 05 |
| CL-21 | Medicine catalogue: search-as-you-type over ~110 common OPD medicines by generic name (demo data, not a formulary); free text always works | Done (unreleased) | 06 |
| CL-22 | Structured dosage: amount + unit, pattern / every N hours / SOS / bedtime / weekly / once, food, eye-ear-nose site (required), days or Continue, saved as FHIR Dosage with a plain-words patient instruction; no example values inside inputs | Done (unreleased) | 06 |
| CL-23 | Reminders inside Finish visit with actions: add an investigation, a note to plan or advice — never a diagnosis or a medicine | Done (unreleased) | 06 |
| CL-24 | Investigations ordered at Finish visit (common OPD list + free text) as ServiceRequests in the same transaction; on the slip and Today's note | Done (unreleased) | 06 |
| CL-25 | Send out and recall: timed waits (nebulisation, observation, rapid test, dilation) with a countdown; due recalls go first | Done (unreleased) | 06 |
| CL-26 | Staff screens show the token with initials ("14 · FB"); the slip keeps token + full name | Done (0.9.0) | 06 |
| CL-27 | Front-desk swimlanes by stage (Booked → Done) with one next-step button per card (an arrived visit with no Encounter shows a red "Visit record missing" line above "Check in again", in lanes and list, instead of an ordinary Check in); a view over the same single queue request; the doctor keeps the list | Done (unreleased) | 07 |
| CL-28 | Patient-facing view ("Show to patient"): details as typed, what to pay, how to take the medicines — never the diagnosis; full-screen on one laptop, or a second-monitor counter screen fed over BroadcastChannel with no FHIR requests; the counter is for the patient at the desk, never a waiting-room display (a one-time notice per device on opening it; the idle screen says "For the patient at the desk") | Done (unreleased) | 07, 10a |
| CL-29 | Clinic letterhead entered once (standard FHIR elements first) and printed on the slip, with a blank signature line | Done (unreleased) | 07 |
| CL-30 | Opening hours (per weekday, up to two sessions, "also closed"); booking and follow-ups offer slots only within them | Done (unreleased) | 07 |
| CL-31 | Clinic payment QR at checkout and on the patient view, with "last changed" for fraud visibility; optional letterhead banner; images re-encoded in the browser (no SVG, EXIF stripped) and stored as `Binary` | Done (unreleased) | 07 |
| CL-32 | Patient photo at registration and edit (camera or file), with recorded consent, saved with the patient in one transaction | Done (unreleased) | 07 |
| CL-33 | Dictating medicines (level 2): what the doctor says becomes catalogue rows with structured dosage, as drafts that must each be confirmed or deleted before the visit can be finished | Done (unreleased) | 07 |
| CL-34 | Sign in: one standard form (username, password; the account decides the role: `anu` doctor, `sheikh` front desk), a signed 12-hour session, Sign out; no FHIR data before signing in except the clinic's name and letterhead line; demo accounts shown only when the server says so; fails closed when secrets are missing | Done (08b unreleased) | 08, 08b |
| CL-35 | Roles enforced by the server: the front desk sees and changes demographics, visits, vitals and payment only — never diagnoses, notes, medicines, allergies or history — and not Settings; no deletes; every transaction entry checked; responses filtered; the desk reprints only a patient's latest prescription (older ones go through the doctor) | Done (unreleased) | 08 |
| CL-36 | The doctor's prescriptions are signed after Finish visit (FHIR Provenance + server HMAC); the slip shows the signature image, who signed and when, and a verification code only while nothing has changed since; otherwise "Not signed" / "Changed after signing — re-sign required" and a wet-signature line; a failed signing never blocks finishing ("Not signed — tap to retry"); the doctor can re-sign | Done (unreleased) | 08 |
| CL-37 | Signature image uploaded by the doctor in Settings, stored restricted and never served to the front desk | Done (unreleased) | 08 |
| CL-38 | Every opening of a slip for printing is recorded (AuditEvent); later openings print "Copy · reprinted … by …" | Done (unreleased) | 08 |
| CL-39 | Anyone can check a printed prescription's code at `/verify` (valid / changed / unknown) without seeing anything clinical | Done (unreleased) | 08 |
| CL-40 | Practice dashboard for the doctor: last 7 / 30 / 90 days against the period before — visits, new patients, median wait and consult, no-show rate, follow-ups kept; visits per day, busiest hours, waiting time, top diagnoses, follow-ups with the overdue patients linked; every chart also as a table; aggregates only (names only in the overdue list) | Done (unreleased) | 09 |
| CL-41 | The dashboard shows money exactly as far as the payment setting records it: nothing when Off, visits marked paid for "Mark as paid only", collections, Cash vs UPI and waived visits for "Record amounts"; doctor only | Done (unreleased) | 09 |
| CL-42 | Follow-up calls for the front desk on Appointments: due and overdue follow-ups, one row per patient (several open ones: the newest is booked, the older ones superseded), with the patient (name, MRN), reason, window and full mobile; Book · No answer (noted on the follow-up, "Tried 23 Nov") · Declined (cancelled, its own outcome on the dashboard); overdue first, older than 60 days and later than 14 days behind buttons. The doctor's "To book" starts collapsed to a one-line summary | Done (unreleased) | 09c |
| CL-43 | Patients list: Patient · MRN · Gender · Date of birth with age, the whole row opens the patient, search by name, MRN or mobile (10 digits, or the last 4+; spec 10), only Swasthya's own patients, the register's count as subtitle, every patient exactly once however many pages are loaded; edit from the patient's profile | Done (unreleased) | 09c |
| CL-44 | One menu bar, every destination icon + label (Queue · Patients · Appointments · Practice · Counter screen · Settings · Help; Practice and Settings for the doctor); a Menu button below 1024 px | Done (unreleased) | 09c, 10a |
| CL-45 | In-app help for both roles (`/help`): task-based text from `docs/help/help.md`, the role's own section first, the other role's on request; a ? link beside each main page's title and in the Finish visit and Checkout panels opens the right task | Done (unreleased) | 10a |
| CL-46 | A public 10-minute tour for judges (`/tour`), linked from the sign-in page and the README | Done (unreleased) | 10a |
| CL-47 | The front desk reprints a patient's latest prescription from the patient page (**Print latest prescription**, with the visit's date), shown only when that latest finished visit is the clinic's own; recorded and labelled like any reprint (CL-38) | Done (unreleased) | 10b |
| CL-48 | Records from other facilities reach Phoenix only with the patient's consent, enforced by the server for both roles; the patient starts discovery with their ABHA (demo formats); every network step is audited | Done (unreleased) | 10 |
| CL-49 | The desk links a patient's ABHA: discover, confirm, a demo OTP shown only on the patient's side (3 tries, 5 minutes), then the patient's choice — Share all · recent (12 months) · details only · Don't share, or in detail (details, record types, sensitive left out, from, for how long, a guardian) — recorded in one transaction as a FHIR `Consent`, `Patient.link` and the ticked details | Done (unreleased) | 10 |
| CL-50 | The doctor sees "From other facilities" for a consenting patient: only the consented types, period and non-sensitive records, labelled with facility and date, separate from the clinic's record and statistics; withdrawal (desk or doctor), expiry ("Sharing ended … ask again") | Done (unreleased) | 10 |
| CL-51 | The demo always opens on a working morning: a session-anchored clinic clock (`DEMO_CLOCK_START`) and a nightly job that closes open days into history, frees the demo ABHAs, restores the cast and seeds the morning | Done (unreleased) | 12 |
| CL-52 | One ABHA belongs to one local patient, checked by the form and by the server; judges get seven free demo ABHAs in the help | Done (unreleased) | 12 |
| CL-53 | Every patient registered in the app gets the next clinic MRN, assigned by the server and unique under concurrency | Done (unreleased) | 12 |
| CL-54 | Before linking records from another facility the desk sees what differs (name, birth year, sex) and, after the code, each detail's old → new; the clinic's phone and address stay unless the patient asks | Done (unreleased) | 12 |
| CL-55 | The register shows each patient's MRN, sex · age, mobile and last visit (and, for the desk, a follow-up to call) | Done (unreleased) | 12 |
| CL-56 | In demo mode every page offers "Show me": its help video with captions and its tour steps | Done (unreleased) | 12 |
| CL-57 | The judges' tour plays the 4½-minute demo video beside the text, loading only its poster until played | Done (unreleased) | 14 |

## 5. Non-functional requirements

| ID | Requirement |
|---|---|
| NF-1 | Performance: each screen loads with the fewest FHIR requests (queue: 1 per refresh, as lanes or list, up to ~80 visits with full vitals; a day that overflows that page adds 2 rounds of plain searches — the first load adds the clinic profile (once per session) and, front desk in "Record amounts" mode, today's Invoices; the counter screen: 0; patient details: 8, in parallel, plus the shared queue query; checkout and the prescription slip: 1 request to the slip endpoint, which runs one batch server-side; a signed-in page load sends no `GET /api/session` (the server read the session when it rendered the page; spec 12 B3); the patient page refreshes today's visits every 15 s only while the visit is waiting, with the doctor, sent out or at checkout; the front desk's patient page: the Patient, vitals and the latest finished visit (for **Print latest prescription**); the practice dashboard: 8 searches for the 30-day view (≈ 280 KB gzipped), first chart ≈ 2 s, cached 5 minutes; the patients list: 1 request per page of 50 plus 1 for that page's last visits (the desk's **Follow-up due** reuses the follow-up calls search), the follow-up calls: 1 search (plus one by id only if the server cut included patients), each call outcome 1 PUT, or 1 transaction for a patient with several follow-ups; the help and the tour: 0); no duplicate requests; perceived instant navigation (prefetch, caching, optimistic updates) |
| NF-2 | Usability: body text ≥ 16 px, touch targets ≥ 44 px, contrast ≥ 4.5:1, works at 375 px wide with no sideways scroll |
| NF-3 | Availability: the judged app (Lovable) never depends on the homelab |
| NF-4 | Data integrity: no blind overwrites (`If-Match`), never save partial resources, server-side filtering |
| NF-5 | Standards: FHIR R4 resources with SNOMED CT and LOINC codes where available |
| NF-6 | Security: secrets server-side only; sign-in required, roles enforced by the server (allow-list, response filtering, no deletes), fails closed; supply-chain policy (see security.md) |
| NF-7 | No internal identifiers on clinic-facing screens: no FHIR ids, request lines or codes outside the vital-sign chart captions; patients are identified by name and MRN |

## 6. Out of scope (for the challenge)

- **Bulk export of patient data** (CSV or otherwise, password-protected or not): not doing it, by design (DPDP,
  D-053). Data leaves one patient at a time, with an audit record.

Per-user accounts, password changes in the app, MFA and a nurse role (Phoenix has one doctor and one front-desk
sign-in), billing beyond an optional "paid" / amount record (no receipts, GST,
partial payments or refunds), sending orders to a lab and entering results (investigations are recorded as
ServiceRequests on the visit only), electronic prescriptions (the slip is printed; its digital signature is the clinic's own HMAC, not Aadhaar eSign or a
DSC), medicine stock, brand names,
drug-interaction and dose checks (by weight, age or kidney function), paediatric dosing, SMS/WhatsApp reminders,
multi-clinic, offline mode, Tamil and other localisation (planned later; the UI font already supports Tamil).
**Real ABHA / ABDM** is not connected: Phoenix simulates the network on its own server (D-045) — demo ABHAs
(`…@sbx`), a demo OTP shown on the patient's side instead of an SMS, consent captured at the counter instead of the
patient's consent manager. Emergency ("break-glass") access, sharing Swasthya's records out, and per-visit
(care-context) selection are out of scope (roadmap.md).

### Known limitations

- **No household linking.** Families often share one mobile or email; the duplicate check shows such matches as
  hints only. Phoenix does not link family members (`RelatedPerson`) or run a master patient index, so the desk
  decides. (Backlog: roadmap.md.)
- **"New patient" means first Appointment at Swasthya.** Visits recorded without an Appointment (the cast's
  authored history, Synthea records) don't count, so a long-standing cast patient's first Phoenix visit counts as new.
- **Analytics in the browser** (D-036) suit one clinic; the 90-day view loads ~4.5 MB of JSON (≈ 340 KB gzipped)
  and grows with the clinic. Past ~20k visits a quarter, or many clinics, it needs a store built for analytics.
- **Approximate ages** are stored as a year (`birthDate` YYYY, flagged estimated); the age shown can be a year off
  around the birthday.

## 7. Original Week 1 brief (as given to Lovable)

List patients (name, gender, DOB); create with validation (given + family, gender from male/female/other/unknown,
DOB) and POST a valid Patient; edit and PUT by id; search with the FHIR `name` parameter (partial); a backend proxy
that adds `Authorization: Bearer`; loading states and clear errors; `name[0].given` / `name[0].family`, `gender`,
`birthDate` (YYYY-MM-DD). Week 2: patient details page with demographics, the eight vital signs, active
conditions and active medications; presentation is free and can be domain-specific.
