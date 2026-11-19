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

Branch `stage2-queue`, commits `stage2(A)` … `stage2(G)` + this report. Session 2026-11-19.

### Operator decisions taken in this session

- Codio ran `seed-clinic.mjs` and `seed-photos.mjs` against the tenant (Bala's call).
- Avatars load clinic-hosted photos (`https://phoenix-clinic.lovable.app/photos/<file>`) from same-origin
  `/photos/<file>`; FHIR still stores the absolute URL as specified. Any other URL is used as-is.
- CDP scripts run with `node --experimental-websocket` (Node 20 built-in flag, no packages).

### Needs Bala (blocked or not done by Codio)

1. **CLAUDE.md §4 chromium line (Task A2) is not committed.** The auto-mode safety check refused my edit
   to the agent rules file. Please add it yourself (text is in the spec, Task A2).
2. **`seed-demo-day.mjs` has not been run on the tenant.** The safety check refused to let me write demo
   Appointments/Encounters for the seeded patients. Verified instead against a local fake FHIR server
   (see Task G). To verify for real: `node scripts/seed-demo-day.mjs 2026-11-21`, look at
   `/appointments?date=2026-11-21`, then `node scripts/seed-demo-day.mjs 2026-11-21 --clear`.
   On demo morning, run it without a date (today).
3. **Tenant not yet clean.** A bulk ZZTest delete was also refused. Left on the tenant, all mine, all
   referencing only the test patient:
   - Patient `c9689edd-9dc4-4a99-a851-0037e430a21e` (Asha ZZTest-Codio)
   - Encounter `975f3bd9-d3da-4be6-8a79-a587bae1c058`, `36a2f962-27d3-44f4-85c8-a7d7c9dbca11`,
     `80ff547e-9e43-47a1-9e72-803477666ec6`
   - Appointment `49177be1-846e-48b7-91f9-114f1ffb7037` (2026-11-19/1), `7b87230a-55be-4f60-aca1-1013d3780eb7`
     (2026-11-19/2), `aae509b0-1388-49d8-a717-7bdc61f452c4` (2026-11-19/3),
     `bfa1d2cf-0008-43e8-b4c1-355332b9c891` (2026-11-20/1, cancelled)

   Delete Encounters, then Appointments, then the Patient (HAPI refuses to delete a referenced
   Patient). Or tell me I may delete exactly these ids. Today's queue on the tenant shows these
   three test visits until then.
4. The six clinic resources and the 11 photos **stay** on the tenant (they are the real data).

### What changed

| Task | Files |
|---|---|
| A | `styles.css` (lining tabular numerals); `routes/index.tsx` (Queue), `routes/patients.tsx` (moved list), `routes/appointments.tsx`; `app-shell.tsx` (live nav, no "Soon"); `hooks/use-role.ts` (shared `phoenix.role` store, syncs across components and tabs); patient back link via `?from=patients\|appointments`, default queue |
| B | `scripts/seed-clinic.mjs`, `scripts/lib/fhir.mjs` (shared helpers, never print URL/token); README "Operator scripts" |
| D | `lib/clinic-time.ts`, `lib/visits.ts`, `lib/visit-queries.ts` (+ tests); `fhir-client.ts`: day/clinic URL builders, `createResource` (conditional), `updateResource` (If-Match); `fhirFetch` now wraps `fhirRequest` which also returns the status |
| F | `patients/patient-avatar.tsx`; `patient.ts` `photo` + `patientPhotoSrc`; list `_elements` adds `photo`; FHIR id column removed; 64 px header photo; `scripts/seed-photos.mjs` (dry run unless `--apply`) |
| C | `visits/book-appointment-dialog.tsx`, `visit-list.tsx`, `visit-actions.tsx`, `stage-chip.tsx`, `hooks/use-now.ts`; `PatientForm` exported with `onSaved` (the only change to the Lovable form) |
| E | `routes/index.tsx` queue, `visits/queue-tiles.tsx`, `visits/visit-bar.tsx` (sticky Finish-visit bar on the patient page via `?visit=<appointmentId>`), `hooks/use-open-visit.ts` |
| G | `scripts/seed-demo-day.mjs`; README operator scripts + "Roles" note (switcher is a demo convenience) |

**Order deviation:** D's model layer was committed before C and E (both screens need it), and F
before C (the avatar is used by the appointment rows). Each task is still one commit.

### Design notes

- **Clinic refs** are found with one request: `PractitionerRole?identifier=…|anu-darshini-doctor&_include=`
  practitioner, location, organization. React Query `["clinic"]`, `staleTime/gcTime: Infinity`. Fetched
  lazily (prefetched when the Book dialog opens; check-in fetches it if missing), so it is **not** part of
  the queue load. The first check-in of a session that never opened the Book dialog costs +1 GET.
- **Tokens**: next N from the cached day, then `POST Appointment` with `If-None-Exist:
  identifier=<token system>|<date>/N`. HAPI answers an existing match with 200 + that resource, so a
  collision is detected and the next N is tried (up to 5). Unit-tested.
- **Write order**: check-in PUTs the Appointment first (its If-Match blocks a double check-in from two
  devices), then POSTs the Encounter. Every other change saves the Encounter first. Finish skips an
  Appointment that is already `fulfilled`, so a half-saved finish can be retried. An `arrived`
  Appointment without an Encounter shows "With front desk" with **Check in**, which creates only the
  missing Encounter.
- **Optimistic**: `onMutate` patches the cached day (tiles and rows move at once), `onError` restores the
  snapshot and toasts (409/412: "changed on another device"), `onSuccess` writes the server copies (fresh
  `versionId` for the next If-Match), `onSettled` refetches the day once. The 15 s refetch timer pauses
  while a visit mutation is in flight so it can't briefly undo an optimistic change.
- Illegal transitions throw `IllegalTransitionError`. Allowed Encounter moves: arrived→triaged|in-progress|cancelled,
  triaged→in-progress|cancelled, in-progress→finished. Appointment: booked→arrived|cancelled|noshow,
  arrived→fulfilled|cancelled.
- Tiles count Encounters only, as the spec table says. Booked/no-show visits are not in any tile.

### Acceptance criteria

| Criterion | Result | How verified |
|---|---|---|
| B: second run reports `exists` for all six | ✅ | Ran twice on the tenant: run 1 `created` ×6, run 2 `exists` ×6, same ids |
| B: `Practitioner?identifier=…\|anu-darshini` returns exactly 1 | ✅ | GET returned `total 1` (PractitionerRole for sheikh likewise 1) |
| C: walk-in for an existing patient in ≤ 4 interactions after opening the dialog | ✅ **4** | CDP: type name → pick → type reason (focused automatically) → Book & check in |
| C: queue shows them immediately with the next token | ✅ | Booking writes the new visit into the cached day before the refetch; CDP saw tokens 1, 2, 3 |
| C: Cancel (booked) / No-show (booked, after start) | ✅ / unit | Cancel via the row menu on my 2026-11-20 booking → server `cancelled` v2. No-show is hidden before start (seen in the menu), allowed after (unit test) |
| E: queue load = **1** FHIR request | ✅ | Proxy log on a fresh load of `/`: one `GET /Appointment?date=ge…&date=lt…&_include…&_revinclude…&_elements…&_count=200` |
| E: status change = 1 PUT (+1 when Encounter also written) + 1 refetch | ✅ | Proxy log. Send to doctor: `PUT Encounter` + `GET day`. Call in: `PUT Encounter` + `GET day`. Finish: `PUT Encounter`, `PUT Appointment` + `GET day`. Book walk-in: `POST Appointment`, `POST Encounter` + `GET day` |
| E: tiles update instantly (optimistic) | ✅ | CDP read the tiles 21 ms after the Send-to-doctor click, before the PUT returned; counts had already moved. Unit test holds the PUT open and asserts the tiles moved |
| E: refetch every 15 s while visible | ✅ | Proxy log: 2 day GETs in 31 s idle |
| E: one full visit, tiles after each step (CDP) | ✅ | book → front desk +1, waiting +1; send → front desk −1, waiting same; call next → with doctor +1, waiting −1; finish → done +1, with doctor −1. All PASS |
| F: photos, no FHIR id column, initials fallback | ✅ | Screenshots; `PatientAvatar` falls back on missing/failed image |
| F: seed-photos idempotent, only touches `photo` | ✅ | Ran on the tenant: 11 set; before/after diff of every patient minus `meta`/`photo` identical; second run all `unchanged` |
| G: seed + `--clear` | ⚠️ fake server only | See "Needs Bala" 2. Against a local fake FHIR server: 11 visits, tokens 1–11 by start time, statusHistory chained (each `end` = next `start`), finished visits have `period.end`, doctor times 10/12/8 min, all tagged `demo`, conditional create per token. Later bookings snap into opening hours |
| `test`, `tsc`, `build` | ✅ | 79 tests (was 37), tsc clean, build OK |
| lint ≤ baseline | ✅ | Baseline 53 errors / 6 warnings → **50 / 6**. All new and changed code is prettier-clean; untouched Lovable lines were not reformatted |
| Screens at 1280/375, console clean | ✅ | `docs/specs/02-screens/` (10 files, 15–50 KB each). Console clean on every page (no hydration warnings). No page-level horizontal scroll at 375 |

### HAPI checks (real tenant, ZZTest data, then deleted)

- The full queue search works as written. Includes come back as `search.mode: include`.
- `_elements` with includes: bare names (`name,gender,…`) subset only the **matched Appointments** (bad:
  we PUT those). Type-qualified names subset only that type: `_elements=Patient.name,Patient.gender,
  Patient.birthDate,Patient.photo` cuts the included Patients and leaves Appointments and Encounters
  whole with no SUBSETTED tag. **Used that.** Adding `Appointment.*` subsets Appointments again.
- Conditional create (`If-None-Exist`) on an existing token: `200` + the existing resource.
- Stale `If-Match` on Encounter: `409` (same as Patient in Stage 1).

### Observations / not changed

- At 375 px the Patients table scrolls inside its card and the Edit column is cut off. This is the
  Stage 1 table layout, out of this spec's scope; a stacked phone layout like the queue's would fix it.
- README's "Live app" link still says `patient-pocket-compass.lovable.app`, which returns 404; the live
  app is `phoenix-clinic.lovable.app`. Not touched.
- Screenshots show the ZZTest visits. They can be retaken after a demo-day seed.

### Proposed scar-tissue entries

```
## 2026-11-19 [phoenix] HAPI _elements on a search with _include: qualify by type or you subset the wrong resources
**Context**: The queue loads Appointments with _include=Appointment:patient and wanted slim Patients.
**Pain**: Bare `_elements=name,gender,…` applies only to the matched resources (the Appointments), which
the app then PUTs: saving a subsetted copy erases fields. Nothing errors.
**Resolution**: Type-qualify: `_elements=Patient.name,Patient.gender,Patient.birthDate,Patient.photo`
subsets only the included Patients; Appointments and Encounters come back whole with no SUBSETTED tag.
Check meta.tag on every resource type you intend to write back.
**Applies to**: phoenix, global (any HAPI client)

## 2026-11-19 [phoenix] HAPI echoes links as http:// even when the base URL is https:// — scrub both
**Context**: A read-only probe script printed Bundle links with the base URL masked.
**Pain**: The mask only replaced the https base. HAPI writes self/next links with `http://`, so the
tenant segment appeared in terminal output (not committed, not shared).
**Resolution**: Any scrubber or rewriter must replace both schemes, as `rewriteBaseUrls` in
src/lib/fhir-proxy.ts already does. scripts/lib/fhir.mjs `scrub()` does the same.
**Applies to**: phoenix

## 2026-11-19 [global] Auto-mode safety checks block bulk deletes and agent-rule edits even when a spec asks for them
**Context**: Spec 02 asked Codio to edit CLAUDE.md, run a demo-data seed on the shared tenant, and clean
up test data.
**Pain**: Claude Code auto mode refused the CLAUDE.md edit (it loosens an agent rule), a prefix-based
ZZTest bulk delete, and the seed that writes visits for the shared seeded patients. Those steps went
back to the Operator at the end.
**Resolution**: Specs should mark tenant-writing seeds and rules-file edits as Operator steps, or Bala
grants them explicitly at session start. Codio records exact ids of what it creates so cleanup is a
precise list, never a name-prefix sweep.
**Applies to**: global, phoenix
```
