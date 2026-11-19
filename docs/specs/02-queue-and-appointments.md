# Spec 02 — Stage 2: clinic seed, appointments, check-in and the queue

| | |
|---|---|
| Author | Claudio |
| Implementer | Codio (CT110) |
| Branch | `stage2-queue` (from `github/main` at `b38d0b2` or later) |
| Judging criteria served | 5 Business use case · 2 Performant FHIR · 4 UX · 1 (writes real FHIR) |
| New dependencies | **None** (npm/bun). Debian `chromium` is installed for verification — see Task A |
| Status | Ready for implementation |

## Why

Phoenix becomes a working outpatient clinic: Mr. Sheikh Rahman (front desk) books and checks patients in;
Dr. Anu Darshini sees who is waiting and works through them. **The queue is the home page for everyone.**
This is the first stage that **writes** clinical-workflow FHIR (Appointment, Encounter) — most challenge
submissions are read-only, so doing this correctly is the differentiator.

Decisions already made by Bala:
- `/` is the **Queue** for both roles. The patient list moves to `/patients`.
- Queue top row: **four large tiles — Done · With front desk · With doctor · Total waiting**.
- The patient list drops the FHIR id column and shows **patient photos** (Bala supplies AI-generated images).

---

## The model (read this before coding)

**Clinic resources** (created once by the seed, Task B), each with
`identifier.system = "https://phoenix-clinic.lovable.app/id"`:

| Resource | identifier.value | Content |
|---|---|---|
| Organization | `swasthya-clinic` | name "Swasthya Clinic", address Pondicherry, India |
| Location | `swasthya-opd` | name "Swasthya Clinic OPD", managingOrganization → the Organization |
| Practitioner | `anu-darshini` | name Dr. Anu Darshini (prefix "Dr.", given "Anu", family "Darshini"), gender female |
| Practitioner | `sheikh-rahman` | name Mr. Sheikh Rahman (prefix "Mr.", given "Sheikh", family "Rahman"), gender male |
| PractitionerRole | `anu-darshini-doctor` | practitioner → Anu, organization → clinic, location → OPD, `code` = `http://terminology.hl7.org/CodeSystem/practitioner-role` `doctor` |
| PractitionerRole | `sheikh-rahman-frontdesk` | practitioner → Sheikh, organization, location, `code.text` = "Front desk" (no coding) |

The app finds them by identifier (`?identifier=<system>|<value>`), caches them for the session
(React Query, `staleTime: Infinity`), and **never creates them** — only the seed does.

**A visit** = one `Appointment` + (after check-in) one `Encounter`:

| Step | Who | Appointment | Encounter |
|---|---|---|---|
| Booked (walk-in now, or a slot later) | Front desk | `booked`, `start`/`end`, `appointmentType` (v2-0276 `WALKIN` or `ROUTINE`), `reasonCode[0].text` = reason for visit, `participant`: Patient + Dr. Anu Practitioner + OPD Location, `identifier` token (below) | — |
| Checked in | Front desk | → `arrived` | **created**: `status: arrived`, `class` AMB, `subject`, `appointment` → Appointment, `participant` Dr. Anu, `serviceProvider` clinic, `location` OPD, `period.start` = now |
| Sent to doctor (vitals done) | Front desk | — | → `triaged` |
| Called in | Doctor | — | → `in-progress` |
| Finished | Doctor | → `fulfilled` | → `finished`, `period.end` = now |
| No-show / cancelled | Either | → `noshow` / `cancelled` | if one exists → `cancelled` |

Every Encounter status change **appends to `Encounter.statusHistory`** (`{status, period:{start}}` for the new
status and closes the previous entry's `period.end`). Wait times are computed from these timestamps.

**Token**: `Appointment.identifier` with system `https://phoenix-clinic.lovable.app/token` and value
`YYYY-MM-DD/N` (clinic-local date). N = 1 + the highest N already used that day. Display just `N`. Single
front-desk user, so a race is unlikely; if two saves collide, the second simply takes the next number on retry.

**Time**: the clinic's time zone is **Asia/Kolkata**. "Today" = the clinic-local calendar day. Store FHIR
instants with offsets; **compare instants, never strings** (the server echoes `+05:30` offsets — see Stage 1
notes). Put the time-zone helpers in `src/lib/clinic-time.ts` with tests (include a booking at 23:50 IST).

**Writes**: all PUTs use the Stage 1 version check (`If-Match`, 409/412 = conflict → refetch and tell the user).
Status transitions are **optimistic** in the UI and roll back on error.

---

## Task A — Housekeeping

1. `body { font-variant-numeric: lining-nums tabular-nums; }` in base styles (Mukta Malar's default old-style
   numerals made years look smaller than days). Check dates, vitals and token numbers look even.
2. `CLAUDE.md` §4: add "Debian `chromium` (apt) is installed and approved for headless verification:
   screenshots, console output, and CDP scripts using only Node built-ins. `--no-sandbox` only against
   localhost."
3. Routes: `/` → Queue (Task E), `/patients` → current list, `/appointments` → Task C, `/patient/$id` unchanged.
   Shell nav: Queue, Patients, Appointments all live; "Soon" tags go. Update titles
   (`Queue · Phoenix`, `Patients · Phoenix`, `Appointments · Phoenix`). Back links on the patient page go to
   where the user came from (queue or patients), default the queue.
4. The role switcher becomes meaningful: `useRole()` hook (same `phoenix.role` storage). Front desk sees
   booking/check-in actions; Doctor sees call-in/finish actions. Both see everything else.

## Task B — Clinic seed (idempotent)

`scripts/seed-clinic.mjs` (Node built-ins only; reads `FHIR_BASE_URL`/`FHIR_AUTH_TOKEN` from env; never prints
them). For each resource in the model table: **conditional create** with
`If-None-Exist: identifier=<system>|<value>` (create order: Organization, Location, Practitioners, Roles).
Running it twice changes nothing. Print one line per resource: `created` / `exists` + id.

Document it in README under "Operator scripts". Bala runs it once against the tenant (the live app shares it).

**Accept when** a second run reports `exists` for all six, and `Practitioner?identifier=…|anu-darshini` returns exactly 1.

## Task C — Appointments (front desk)

1. `/appointments`: a date picker (default today), the day's appointments ordered by start time, each with
   token, time, patient (photo/initials + name), reason, type (Walk-in / Booked), status chip.
2. **Book appointment** dialog (front desk): find patient (search by name, reusing the Patients search) or
   "New patient" (reuses the existing create form, then continues); reason for visit (required, ≤ 200 chars);
   **Walk-in now** (default: start = now, end = +15 min, type WALKIN) or **Later** (date + time in 15-min steps
   within 09:00–13:00 and 17:00–20:00 clinic time, type ROUTINE). Cannot book in the past.
3. Walk-ins are **checked in immediately** on save (Appointment `arrived` + Encounter created), since the patient
   is standing at the desk. Booked-later appointments get a **Check in** button on the day.
4. Cancel (booked only) and No-show (booked, after its start time) actions.

**Accept when** Sheikh can book a walk-in for an existing patient in ≤ 4 interactions after opening the dialog,
and the queue shows them immediately with the next token.

## Task D — Status transitions

Implement the model's transitions as functions in `src/lib/visits.ts` (pure builders + tests) and mutations in
`src/lib/visit-queries.ts`. Role-gated buttons:
- Front desk: **Check in**, **Send to doctor** (arrived → triaged; Stage 3 replaces this with the vitals form),
  **No-show**, **Cancel**.
- Doctor: **Call in** (triaged or arrived → in-progress; opens the patient page with a "Finish visit" bar),
  **Finish visit** (→ finished + Appointment fulfilled).
- Unit tests: statusHistory is appended and the previous entry closed; finishing sets `period.end`; illegal
  transitions (e.g. finished → in-progress) throw.

## Task E — The Queue (home)

1. **Four large tiles** across the top (display-font numbers ≥ 48 px, labels ≥ 16 px; 2×2 at phone width):

   | Tile | Counts today's Encounters with status |
   |---|---|
   | **Done** | `finished` |
   | **With front desk** | `arrived` (checked in, vitals not done) |
   | **With doctor** | `in-progress` |
   | **Total waiting** | `arrived` + `triaged` (everyone in the clinic not yet seen) |

   Beneath them, one quieter line: **Average wait** (arrival → called in, over today's Encounters that reached
   in-progress) and **Longest current wait** (now − arrival, over those still waiting). Show "—" when none.
2. The list: today's visits, ordered: with doctor → ready for doctor (triaged) → with front desk (arrived, by
   arrival) → booked (by time) → done → no-show/cancelled (collapsed). Columns: token (display font), photo +
   name + age/sex, reason, arrived at, waiting (live minutes), status chip, the role's action button.
   Status chips (distinct by lightness): Booked (outline), With front desk (cream-tan), Ready for doctor
   (turmeric), With doctor (maroon), Done (light green), No-show (dashed).
3. Doctor role: a prominent **Call next** button = the longest-waiting `triaged` visit (else longest `arrived`).
4. **One request** loads the queue:
   `Appointment?date=ge<startOfDay>&date=lt<startOfNextDay>&_include=Appointment:patient&_revinclude=Encounter:appointment&_count=200`
   (clinic-local day boundaries as instants). If HAPI rejects any part, stop and tell Bala before working around it.
   Patients need only name/gender/birthDate/photo — check whether `_elements` can be combined; if not, accept the
   full Patient in this bundle and note it.
5. Refresh: `refetchInterval` 15 s while the tab is visible (front desk and doctor are on different devices),
   plus immediate invalidation after any mutation. "Waiting" minutes tick every 30 s client-side without refetch.
6. Empty day: a friendly empty state with the front desk's **Book appointment** button.

**Accept when** (network log): queue load = **1** FHIR request; a status change = 1 PUT (+1 when an Encounter is
also written) + 1 refetch; tiles update instantly (optimistic).

## Task F — Patients list: photos, no FHIR id

1. Remove the FHIR id column (keep the id in the row's link and the patient page header).
2. Photos: `Patient.photo[0].url` = absolute URL `https://phoenix-clinic.lovable.app/photos/<file>` (images live in
   `public/photos/`). List search uses `_elements=name,gender,birthDate,photo`. Render a 40 px round image
   (`loading="lazy"`, `alt` = patient name, explicit width/height to avoid layout shift); initials fallback
   when there is no photo or it fails to load. Same component on the queue, appointments and patient header (64 px).
3. `scripts/seed-photos.mjs`: reads `public/photos/manifest.json` (`[{ "patientId": "…", "file": "…" }]`), and for
   each patient GETs → sets `photo` → PUTs with `If-Match`. Idempotent. Only touches `photo`.
4. Bala supplies the images (square, ≥ 256 px, `.webp` or `.jpg`, ≤ 60 KB each) and the manifest; until then,
   initials only. Never commit an image larger than 100 KB.

## Task G — Demo-day seed

`scripts/seed-demo-day.mjs [YYYY-MM-DD]` (default: today, clinic time): if the day has no Phoenix appointments,
creates a realistic morning for the 10 seeded patients + Claudio Ponti: 3 done (with doctor durations 8–15 min),
1 with doctor, 2 ready for doctor, 2 with front desk, 2 booked later today, 1 no-show — with arrival times and
statusHistory spread over the past ~2 h so the tiles and average wait look real. Every created resource carries
`meta.tag` `{system:"https://phoenix-clinic.lovable.app/tag", code:"demo"}`. A `--clear` flag deletes only
resources with that tag for that day. Never touches non-demo data.

## Out of scope

Vitals entry (Stage 3), the doctor board extras (Stage 4), the waiting-room TV (Stage 5), MedGemma, Tamil,
real authentication (the role switcher is a demo convenience — say so in README).

## Verification

- `test`, `tsc`, `build` pass; lint ≤ baseline.
- Headless Chromium on CT110: screenshots of Queue (both roles), Appointments, Book dialog, Patients — at
  1280 and 375 px; console clean (no hydration warnings). A CDP script runs one full visit: book walk-in →
  send to doctor → call in → finish, asserting tile counts after each step. Attach screenshots to the report
  (`docs/specs/02-screens/`, each ≤ 300 KB) and summarise.
- Proxy request log for the Task E acceptance numbers.
- Leave the tenant clean: delete any `ZZTest` patients and run `seed-demo-day.mjs --clear` for test days.

---

## Codio report

_To be filled in by Codio._
