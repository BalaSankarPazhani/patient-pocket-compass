# Spec 10 — Records from other facilities, only with the patient's consent

| | |
|---|---|
| Author | Claudio (from Bala's questions, 21 Nov: "we should only be able to see patients we have seen and only those parts of the history explicitly shared with us") |
| Implementer | Codio (CT110) |
| Branch | `stage10-consent`, from `github/main` (after 10b is merged — `git merge --no-edit github/main` before starting; stop if 10b isn't on main) |
| Judging criteria served | 5 Business use case (patients' rights in India's health network) · 1 Basic requirements (kept) · 2 Performance (no regressions) |
| New dependencies | None |
| Status | Ready — Bala chose F3 (a) strict, the demo OTP and three presets (24 Nov) |

## Why

Today Dr. Anu opens a Synthea patient and sees years of visits, labs and conditions from **other hospitals**, just
because they are on the same server. In a real Indian network (ABDM) that history reaches her **only when the
patient agrees**, for a purpose and a period, and the patient can withdraw. This stage makes Phoenix behave that way,
with standard FHIR resources, and makes the server enforce it.

## Working assumption for the demo (Bala, 24 Nov) — state it in the README, the tour and security.md

> **The challenge's Synthea patients stand for records held at other facilities in India's health network (ABDM).**
> ABDM exchanges records as FHIR, so these resources are what Swasthya would receive. Swasthya sees them **only
> through the precise consent the patient gives**, for treatment, for a limited time. In real ABDM each facility keeps
> its own records and a gateway passes consented requests between them; our shared FHIR tenant stands in for that
> gateway.

## The model (read first)

- **Swasthya Clinic** keeps its own records: its own `Patient` (with `managingOrganization` = Swasthya), visits,
  notes. That is the clinic's data; it needs no consent to use it.
- **"Synthea General Hospital"** is another facility in a simulated network: the 10 Synthea patients and everything
  of theirs on the tenant. **We never modify them** (CLAUDE.md).
- **Discovery is patient-initiated.** The front desk can't search the network by name. The patient gives their
  **ABHA address** (demo format `name@sbx`, ABDM's sandbox suffix — obviously not real); only then does Phoenix ask the
  network "does this person have records elsewhere?".
- **Records are linked, never merged.** The local `Patient` gets `link` (type `seealso`) → the Synthea `Patient`.
  Swasthya keeps its own address (e.g. Auroville); Synthea keeps the US one.
- **A `Consent` resource** says what may be seen, by whom, for what purpose, until when. Phoenix shows external
  records **only through it**, and only to the doctor.
- **Shared records never count in practice statistics** (purpose limitation: the patient consented to *treatment at
  Swasthya*, not analysis). The dashboard is anchored on Swasthya's Appointments already; say so in the docs.

---

## Order of work

1. **Part 1 — A, B, C**: the network simulator, the seed migration, server enforcement, the patients list. Checkpoint
   (docs + report + push); Bala may release 0.15.0 alone.
2. **Part 2 — D, E**: linking an ABHA and the consent screen.
3. **Part 3 — F, G, H**: the shared-records view, withdrawal and expiry, audit, docs.

---

## Task A — The network simulator (server-side only)

1. `src/data/network.json` (committed; no secrets): the simulated network's index — facility name
   ("Synthea General Hospital"), and for each of the 10 Synthea patients: their FHIR id (already public in
   `public/photos/manifest.json`), a demo ABHA address (`firstname.lastname@sbx`, lower-case ASCII), a 14-digit demo
   ABHA number starting `91-0000-` (not a real range), and nothing else.
2. `src/lib/network.ts` (pure, tested): `discover(abha)` → the matching network patient's **minimal profile** (given
   name initial + family name, birth **year**, gender, facility name, and counts by record type: visits, conditions,
   medicines, labs, immunizations, allergies, with the date range) — read with the **server's** token, never the
   browser's. `isNetworkPatient(id)`, `networkPatientIds()`.
3. **`POST /api/network/discover`** (both roles): body `{ abha }` → the profile or 404 "No records found for this
   ABHA". Fixed 300 ms minimum answer time. Each call writes an `AuditEvent` (subtype "discover", agent = role).

## Task B — Seed migration: who is Swasthya's patient

1. **Clarinda O'Connell and Ezekiel Walter** visit Swasthya in demo days. Create **local Swasthya records** for them
   (new MRNs, `managingOrganization` = Swasthya, tag `demo-cast`, their photos, local Puducherry addresses), and update
   `seed-demo-day.mjs` to book the **local** records. Clarinda's local record is **linked** (Patient.link → her Synthea
   record) with a seeded **active Consent** (conditions + medicines + labs, 30 days from seed time, approved at the
   counter) so the doctor's shared view has something to show on demo day. Ezekiel's is **not linked** (he never gave
   an ABHA).
2. **Claudio Maria Ponti** is Swasthya's own patient: give the record `managingOrganization` = Swasthya **only if**
   it has none (it's the one Phoenix-created record on the original list; do not change anything else on it).
3. Idempotent, with `--dry-run`, tags only; never touches a Synthea resource. Existing demo days that referenced the
   Synthea records: clear them before re-seeding (dry run first).

## Task C — Server enforcement, and the patients list

1. **The proxy refuses direct reads of network patients' clinical data, for both roles** (403 "Records from other
   facilities are shared only with the patient's consent"): any search or read whose `patient` / `subject` /
   `_id`-path points at a network patient id, for every clinical type (Condition, Observation, MedicationRequest,
   Encounter, Immunization, AllergyIntolerance, Procedure, DiagnosticReport, DocumentReference, CarePlan, Claim,
   ExplanationOfBenefit, …). **Response filtering** too: drop any entry whose subject/patient is a network patient,
   in any Bundle, for both roles. Writes to network patients' resources: 403 for everyone.
2. **Network patients' `Patient` resource**: the front desk can't read it at all (403); the doctor can, but only via
   Task F3's decision.
3. **Patients list:** shows **Swasthya's patients** (`organization=Swasthya`, one search, still sorted `given,_id`,
   paged). Search adds **mobile** (10 digits or the last 4+) next to name and MRN. Synthea patients disappear from
   the register. (The Week 1 "list all patients" requirement is met by the register itself — Swasthya's patients are
   all the patients this clinic has.)
4. Tests: a table of allowed/refused requests for both roles, including `_include`/`_revinclude`/`_has` reaching a
   network patient, and a Bundle mixing local and network entries.

**Part 1 checkpoint here.**

## Task D — Link an ABHA

1. **New patient** and **Edit patient**: an optional **"ABHA address or number"** field (validates `name@sbx` or the
   14-digit demo number; real-looking `@abdm` addresses are refused with "Demo: use name@sbx"). Stored as an
   identifier with system `https://phoenix-clinic.lovable.app/id/abha-demo` (never the real ABDM system URI).
2. After saving an ABHA, the desk sees **"Look for records at other facilities"**, which calls discover.
   - **Not found:** "No records at other facilities for this ABHA." Nothing else happens.
   - **Found:** a card: *"Records found at Synthea General Hospital — E. Nader, born 1973, male. 14 visits, 6
     conditions, 9 medicines, 32 lab results, 2008–2026."* and **Confirm it's the patient** / **Not this person**.
     Confirming starts the **demo OTP** (D3); "Not this person" stops and logs it.
3. **Demo OTP — the patient proves the ABHA is theirs.** Phoenix generates a random 6-digit code (server-side, valid
   5 minutes, 3 tries) and shows it on the counter screen (or the same-screen view) in a panel labelled **"Patient's
   phone (demo — no SMS is sent)"**. The patient reads it out; the desk types it into **Enter the code the patient
   received**. Right code → the consent screen (E). Wrong 3 times or expired → start again. Never send a real SMS;
   the code never appears on the staff screen.

## Task E — The consent screen (the patient decides)

1. Opens on the **counter screen** if connected, else the **same-screen patient view** (Stage 7 B), with the
   **staff copy** alongside on the desk. **First, three big choices** (Bala's design — simple enough for an elderly
   patient; the desk presses what the patient says):
   1. **Share all my records**
   2. **Share recent records only** — records from the **last 12 months**
   3. **Share my details only** — name, date of birth, sex (never the address unless the patient asks)
   - plus **Don't share**, and a small **"Choose in detail…"** that opens the full screen below.
   In all three presets: **sensitive records are left out**, access lasts **30 days**, purpose is treatment, and the
   patient themself agrees (a guardian needs "Choose in detail…"). The detailed screen:
   - **Who asks:** "Dr. Anu Darshini, Swasthya Clinic, asks to see your records from Synthea General Hospital"
   - **Why:** "For your treatment at Swasthya Clinic" (fixed purpose)
   - **Your details (choose what to copy):** name, date of birth, sex — ticked; address, phone — **unticked**
     (the Auroville case: local details stay local)
   - **Records to share:** visits, conditions, medicines, lab results, allergies, immunizations — each a tick box,
     all ticked except none; **"Leave out sensitive records (mental health, sexual and reproductive health, HIV)"**
     ticked by default (a small curated code list in `network.json` — Codio checks which codes actually occur in the
     Synthea data and lists them in the report)
   - **From:** last 2 years · last 5 years · all
   - **For how long:** this visit only · 30 days · 1 year
   - **Who agrees:** the patient, or someone for them — relationship (parent, son/daughter, spouse, other) and name
   - Buttons on the **staff side**: **Patient agreed** · **Patient declined**. (The patient never touches the screen.)
2. **Patient agreed** → **`POST /api/consent`** (server token; both roles may call it; the proxy keeps refusing
   direct `Consent` writes) writes, in **one transaction**:
   - a **`Consent`** (R4): `status` active; `scope` patient-privacy; `category` LOINC 59284-0 Patient consent;
     `patient` → the local Patient; `dateTime`; `performer` → the Patient, or a **`RelatedPerson`** for a guardian
     (created in the transaction); `organization` → Swasthya; `policyRule` (a demo policy URI under
     `phoenix-clinic.lovable.app`, documented); `provision`: type permit, `period`, `purpose` v3-ActReason TREAT,
     `actor` → Swasthya Organization (role: recipient), `class` = the resource types ticked, `dataPeriod` = the
     "From" choice, and a nested **deny** provision with the sensitive `code`s when that box was ticked; a
     `verification` entry "approved at the clinic counter (assisted)" with the time;
   - **`Patient.link`** on the local Patient → the network Patient (`seealso`);
   - the **copied demographics** on the local Patient (only the ticked fields);
   - an `AuditEvent` (consent recorded, agent = role).
3. **Patient declined** → nothing written except an `AuditEvent`; the card says "Patient declined to share". Phoenix
   never shows that records exist again unless the patient asks (no nagging banner).

## Task F — What the doctor sees

1. On a linked patient with an **active, in-period** Consent, the doctor's patient page gets a **"From other
   facilities"** panel, **separate** from Swasthya's own sections: grouped by type, each item labelled with the source
   facility and date, a header *"Shared by the patient · for treatment · until 23 Dec 2026"*, and nothing outside the
   consent's classes, data period or deny codes. Served by **`GET /api/shared/<localPatientId>`** (doctor only) which
   re-checks the Consent on every call and filters server-side. Each call writes an `AuditEvent` (purpose TREAT).
2. Shared records are **not** merged into Swasthya's problem list, medicines, reminders, vitals charts, the slip or
   the dashboard. A one-line note in the panel: *"Not part of Swasthya's record. Copy anything you rely on into your
   note."* (What the doctor writes in her own note stays Swasthya's.)
3. **Decision for Bala — the challenge's "network" view.** The Week 1 brief asked to show the server's patients, and
   judges may open the 10 Synthea patients expecting their history and vitals charts. Choose one:
   - **(a) Strict:** network patients are unreachable except through consent. Judges see the consent story with
     Clarinda (seeded) and can link Eliseo Nader themselves at the desk. The brief's "list all patients" is met by
     Swasthya's register.
   - **(b) Labelled challenge view:** a doctor-only **"Network (challenge view)"** tab on Patients lists the 10 network
     patients and opens their full records under a persistent banner *"Challenge view — in a real network this needs
     the patient's consent"*, each opening logged as an `AuditEvent` ("challenge view"). Easy for judges; slightly
     weakens the story.
   **Bala chose (a)** (24 Nov). Build (a).

## Task G — Withdrawal and expiry

1. **Withdraw sharing** (desk or doctor, on the patient page, with confirmation): sets the Consent `status` inactive
   and ends `provision.period` now, via `POST /api/consent/<id>/withdraw`; the panel disappears at once. The
   `Patient.link` stays (it says the records are the same person, not that sharing is allowed).
2. **Expiry:** `/api/shared` refuses outside the period; the page shows *"Sharing ended on 23 Dec — ask the patient to
   share again"* to the doctor, and **Ask to share again** reopens Task E.
3. "This visit only" = the period ends at the end of that clinic day (Asia/Kolkata).

## Task H — Docs and the help

- **README** (top, before anything else): the working assumption above in two sentences, and *"Their records appear
  only with consent — the tour shows how (2 minutes)."*
- **help.md**: front desk — "Link an ABHA and ask to share records"; doctor — "Records from other facilities";
  privacy section updated; the **tour**: as the desk, link **Eliseo Nader** (`eliseo.nader@sbx`) — register him as a
  walk-in with an Auroville address, find his records, read the demo OTP off the counter view, choose **Share recent records only** (address
  not copied); as the doctor, see the panel; withdraw.
- **security.md**: the consent model, server enforcement, what the demo simulates (no real ABDM gateway, demo ABHA
  formats, consent captured at the counter instead of the patient's phone/OTP), purpose limitation (not in
  statistics); production steps: ABDM HIU/HIP integration, consent artefacts signed by the consent manager, OTP.
- **decisions.md**: D-045 network simulated server-side, records linked not merged; D-046 consent as FHIR `Consent`,
  enforced in the proxy and `/api/shared`; D-047 shared records excluded from statistics and from the clinic's own
  record.
- **fhir-api.md, architecture.md, requirements.md, roadmap.md** (after the challenge: real ABDM; sharing *out* to the
  patient's PHR app; emergency access is not part of ABDM and stays out), **CHANGELOG**.

## Out of scope (documented)

Real ABDM / ABHA APIs and OTP; emergency ("break-glass") access; sharing Swasthya's records **out** to other
facilities or PHR apps; per-visit (care-context) selection; consent on the patient's own phone.

## Verification

Tests, tsc, build; lint ≤ 22. Demo day **2026-11-26** (dry run first; clear afterwards). Headless, one Chromium:
1. As the desk, register `ZZTest-Nader` with ABHA `eliseo.nader@sbx`, Auroville address → discover → confirm → demo
   OTP (a wrong code first, then the right one; the code is absent from the staff screen's DOM) → **Share recent records
   only** → one transaction: Consent (12-month data period, 30-day access, sensitive deny) + link + demographics; the
   local address is still Auroville (assert). Then a second ZZTest patient through **Choose in detail…** with a guardian.
2. As the doctor: the panel shows only the ticked classes and data period; no sensitive code present (assert); one
   `/api/shared` call; one AuditEvent per opening.
3. Direct requests for the network patient's Conditions/Observations from either role → 403; a Bundle mixing local and
   network entries comes back without the network ones.
4. Withdraw → panel gone, Consent inactive; expiry simulated with the browser clock → "Sharing ended".
5. The patients list contains no Synthea patients; search by mobile works.
6. Queue, patient page, dashboard request counts unchanged (report them).
Clean up all `ZZTest` resources **including** Consents, RelatedPersons, AuditEvents and the link; leave Task B's seeded
Clarinda consent in place.

---

## Codio report

### Part 1 (A, B, C)

_To be filled in by Codio._

### Part 2 (D, E)

_To be filled in._

### Part 3 (F, G, H)

_To be filled in._
