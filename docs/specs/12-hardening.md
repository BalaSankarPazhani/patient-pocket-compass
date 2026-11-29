# Spec 12 — Hardening for judging

Branch `stage12-hardening` from `github/main` (0.15.0). Written by Claudio, 27 Nov.

Feature freeze is 28 Nov and submission is 2 Dec (ET). **Judging may start before Demo Day**, so whatever a judge
sees on the first open must already be right.

The spec is in four parts, in priority order. **Finish a part, push, and report it before starting the next**, so
Bala can merge and publish each part on its own. Keep working on the same branch.

- **Part 0:** what every judge sees first.
- **Part A:** correctness and the register.
- **Part B:** speed.
- **Part C:** stretch. It's the first thing to drop if time runs out.

All the usual rules apply: CLAUDE.md, AGENTS.md, no new packages, test patients named `ZZTest`, clean up by
exact id, one Chromium at a time killed by PID. **Firefox** is Bala's browser, so check Part 0 and Part A in
Firefox as well as Chromium. Commits are `stage12(<task>)`.

---

## Part 0 — what every judge sees first

### 0.1 Demo clinic clock (D-048)

Judges open Phoenix at any hour from anywhere. The demo should always open on a working morning.

- **New server env `DEMO_CLOCK_START`** (e.g. `11:00`).
  - When it is set, a session's **clinic clock** starts at that clinic time on **today's clinic date** (IST) at
    the moment of sign-in, and runs at real speed.
  - When it is unset, the clock is real time. That is the real-clinic mode, and it must behave exactly as today.
- **The anchor travels with the session.** The anchor (the real instant of sign-in plus the clinic start) goes in
  the signed session payload. The server reads it from the cookie and `/api/session` returns it to the browser.
  A new sign-in starts a new clock. No other storage.
- **One `clinicNow()` (browser and server) replaces every direct `new Date()` / `Date.now()` that means "now in
  the clinic".** That covers:
  - the queue header, waits and "minutes ago";
  - check-in, vitals, call-in and finish times;
  - prescription signing (Provenance) and the slip's time;
  - consent periods and the OTP expiry;
  - `recorded` on AuditEvents;
  - booking ("today", the slots left today);
  - follow-up "overdue";
  - Practice's periods and "today";
  - the session's own expiry check (keep this on **real** time).

  Leave alone anything that isn't clinic time: cache staleness, debounce, token expiry, and the session TTL.
  List every call site you changed in the report.
- **Header, both roles:** `Clinic clock · 11:32 am · demo`. Use a small, quiet badge, shown only when
  `DEMO_CLOCK_START` is set. Add one help line explaining it.
- **Known and accepted:** two judges signed in at different times see different clocks on the same queue.
- **Tests:**
  - the clock maths, including a sign-in at real 02:00 IST and at real 23:30 IST;
  - the server and the browser agree;
  - with the env unset, behaviour is unchanged.

### 0.2 The nightly job (D-049)

`scripts/nightly.mjs`, run by **cron on CT110 as `dev`** at **00:05 IST**, with an hourly retry (`5 * * * *`
calling `--if-needed`). It is idempotent: a second run on the same date changes nothing. It logs to
`~/phoenix-nightly/YYYY-MM-DD.log`, and `--status` prints one line ("2026-12-03 seeded 00:05, 13 visits, ABHAs
free 7/7"). Use `--dry-run` everywhere. In order:

1. **Close yesterday** (and any earlier open day it finds, up to 7 days back):
   - booked, never arrived → `noshow`;
   - arrived, waiting for vitals, ready or with the doctor → the Encounter is `finished` and the Appointment is
     `fulfilled`, ending at the last clinic hour of that session;
   - at checkout → paid and done, the way the desk's own checkout records it.

   Leave no visit open. **These days become history:** Practice's last 7 and 30 days keep filling through judging.
   Check this on the 7-day view after two runs.
2. **Free the demo ABHAs** (0.3).
3. **Restore the story.** The seeded cast (`SWC-01xx`), Clarinda O'Connell and Ezekiel Walter (`SWC-0901/0902`)
   and Claudio Ponti get back their seeded name, gender, birth date, mobile, address and photo if a judge edited
   them, compared field by field, with If-Match. Clarinda gets an **in-force** consent again if a judge withdrew
   it, or if hers ends within 7 days.
4. **Seed today** as a fixed scene at `DEMO_CLOCK_START` (default 11:00). Use the same plan as `seed-demo-day.mjs`
   (Fathima with the doctor, three ready, two waiting for vitals, the rest booked later), with arrival times
   relative to **11:00 clinic time, not the real clock**. Reuse the seed's code; don't fork it.
5. **Write the status line.**

In `docs/operations.md`, add the crontab lines, how to check `--status`, how to run a day by hand, and what
happens if CT110 is down (nothing gets seeded; run `--if-needed` once it's back).

**Bala installs the crontab after review. Don't install it yourself.** Put the exact lines in the report.

### 0.3 Demo ABHAs for judges (D-050)

- **Help (`/help` and `/tour`):** a "Try the health network yourself" box listing the **seven free demo ABHAs**:
  `jody.monahan@sbx`, `lindsay.zieme@sbx`, `shalanda.treutel@sbx`, `wilfredo.fritsch@sbx`, `rosario.ortiz@sbx`,
  `cristobal.montero@sbx`, `eunice.fay@sbx`.
  - Add one line each: sex and birth year, and which one has records marked sensitive, so the judge can see that
    they're left out. Find that patient from `network.json`'s sensitive codes against the tenant, and say which
    in the report.
  - Keep Eliseo as the tour's walk-through.
- **One ABHA, one patient.** When an ABHA being saved (on create or edit) already belongs to another local
  patient, refuse it and show that patient: "Already registered: Eliseo Nader · SWC-0612 — open". Use one
  `Patient?identifier=<ABHA system>|<value>` search, and check it again on the server side where the proxy sees
  the write.
  - The tour step says: "if he's already registered today, open him instead".
- **Nightly (0.2 step 2).** For every local patient with a demo ABHA, **except** `SWC-0901/0902`:
  - make every Consent `inactive`, with its period ending now;
  - remove `Patient.link`;
  - remove the ABHA identifier.

  Keep the patient (D-050: judges may come back to what they made). Afterwards, all 10 ABHAs should be either
  free or attached to their seeded patient, and `--status` counts them.

---

## Part A — correctness and the register

### A1 Every patient gets an MRN (D-051)

Patients registered in the app get the next `SWC-NNNN`, assigned on the server when the patient is created.
- **Unique under concurrency.** Two registrations in the same second must get different numbers. Prove it with a
  test, and with two parallel creates on the tenant (ZZTest, cleaned up afterwards). A counter resource updated
  with If-Match and a retry is fine; choose and record it.
- **Backfill.** Give an MRN to every local patient without one (a dry run first, listed in the report). The
  cleanup guard from Spec 11 can then go back to requiring an MRN as well.

### A2 Consent: show differences before linking (D-052)

- **Confirm step.** Compare the registered name, birth date and sex with the network profile. Show what differs
  side by side and highlighted, for example "Registered here: born 1990 · In the record: born 1973". Confirming
  despite a difference needs one extra tick ("I've checked it's the same person").
- **Copying details.** For each field that would change, show old → new. **Phone and address default to keeping
  the clinic's own.** Name, date of birth and sex default to the record's, as now, but are shown.
- **After a name change,** the avatar initials and the token initials update together.

### A3 Realistic names (data)

`scripts/lib/demo-history.mjs`:
- At least 60 first names per gender per style.
- A community-consistent pairing:
  - Tamil names with initials;
  - Kerala Hindu, Christian and Muslim names, each with its own surnames;
  - Pondicherry Tamil Christian, French-Tamil and Muslim names.
- Every person has a surname or initials.
- No exact duplicate full names.
- No first name used more than 4 times.

Then a `--rename` mode that recomputes each history patient's name deterministically from their MRN and PUTs
**only** `name` (and an `@example.com` email built from it), with If-Match, after a dry run that shows before → after.
- Skip the cast, `SWC-09xx` and Claudio Ponti.
- Report the before/after stats: distinct names, the most-used first name, how many bare names.

### A4 Prescription slip

- Next to `1-0-1`, the dose in plain words: "morning and night · after food". Cover every frequency pattern the
  prescribing panel offers, with tests.
- Under the signature: the doctor's qualifications and registration number from Settings ("MBBS · Reg. No.
  DEMO-0001"). The data is there already.

### A5 Records from other facilities

- Don't list Synthea social findings or situations (SNOMED semantic tags `(finding)` for employment, education,
  housing and the like, and `(situation)`) under Conditions, as D-008 did locally. Keep real findings that matter
  clinically, and list which tags you filter.
- A medicine held as `medicationReference`: resolve its name in the same batch (`_include`), or leave the row out.
  Never show "name not in the record".
- One date format: "resolved 11 Sept 2025".
- On the doctor's page, move the panel up to just under the visit header.

### A6 The register's columns

For both roles: **Patient** (photo, name, MRN underneath) · **Sex · age** ("F · 58 y") · **Mobile** · **Last
visit** ("12 Nov", or "—").
- The desk also gets a small **"follow-up due"** marker, if the follow-up-calls data can supply it without an
  extra request per row.
- Last visit comes in **one extra request for the page shown** (reuse `buildLastVisitsUrl`). Measure it and
  report it.
- Search stays as it is.
- On phones: name, sex · age and last visit.

### A7 "Show me" — demo videos on every page

Shown only when demo mode is on (`DEMO_SHOW_PASSWORDS=true`):
- A **Show me** button in the header opens a side panel (a full-height sheet on phones). It holds:
  - the video for the current page, with a poster image;
  - its steps from the tour;
  - "Open the full tour".
- **Which video goes with which page:**

  | Page | Video |
  |------|-------|
  | Queue (desk) | 01 |
  | Appointments | 02 |
  | Patient page (doctor) | 03, then 04 |
  | Checkout and slip | 05 |
  | Practice | 06 |
  | Patient page, network panel | 07a/07b (desk), 07c (doctor) |

  Pages without a video get the tour steps only.
- **Videos** go in `public/videos/` as web encodes: 1280×720, `-crf 26`, about 1–2 MB each, plus posters. Use
  `preload="none"`. **Nothing loads until the panel opens**: check the network tab and report it.
- **Captions** from the `.srt`, converted to WebVTT, **on by default.** The videos are silent until Bala's voice-over
  lands, and the captions carry the meaning; they're good for accessibility anyway.
- **Use the draft takes now.** Swapping in the final takes later is a file copy. Write down how in
  `scripts/video/README.md`.
- The proxy and the policy are unchanged; this is static content.

### A8 Help and tour

- "Counter screen" → **Show the patient's phone** in step 7.
- The demo-clock line (0.1), the ABHA box (0.3), and the register columns.
- Re-read every step against the app as it now is. `help.test.tsx` must pass.

---

## Part B — speed

- **B1 Patient page.** Fetch today's appointments once and the staff list once (they are fetched 3× and 2× now).
  Share them through React Query keys rather than refetching. Report the request count before and after, for the
  desk and the doctor.
- **B2 Practice.** Tiles render as their data arrives. Measure the 7 → 30 → 90 switch on the **live** site
  (Bala can run it, or use the network tab numbers from a published preview). Report it, and fix what's slow on
  our side.
- **B3** Remove the header and menu flicker while the page hydrates.

## Part C — stretch (drop first)

- **C1** Hide the vital-sign trend charts until there's at least one reading.
- **C2** Queue names cut off at narrow widths.
- **C3** Sort the register (name, age, last visit where the server can sort) and filter it (sex, age range) as
  FHIR search parameters (`gender=`, `birthdate=le/ge`).
  - It must stay one request per page.
  - Show the query in the address bar, so a judge can share the view.
- **C4** Check whether "Share recent records only" looks pre-selected before anyone clicks.

## Not doing (D-053)

**Patient-list export (CSV, password-protected or not).** No bulk export of patient data, by design (DPDP). Data
leaves one patient at a time, with an audit record. Add this to `security.md`.

## Decisions to record

- **D-048** The demo clinic clock (session-anchored, env-gated).
- **D-049** The nightly job: close, restore, reseed; closed days become history.
- **D-050** Demo ABHAs are freed nightly; judges' patients are kept and unlinked.
- **D-051** The MRN is assigned on the server, unique under concurrency.
- **D-052** Consent shows differences, and keeps the clinic's phone and address by default.
- **D-053** No bulk export.

## Done when (each part)

- Its items work as written, checked in **Firefox and Chromium**. Screenshots go in `docs/specs/12-screens/`.
- Network numbers are reported where asked.
- `bun run test`, `tsc` and `build` pass. Lint stays ≤ 22 errors, and new code is prettier-clean.
- Docs:
  - CHANGELOG under Unreleased;
  - `help.md`;
  - `requirements.md` / `architecture.md` / `fhir-api.md` / `security.md` / `operations.md` / `decisions.md`
    wherever the part makes them untrue.
- The tenant is clean (ZZTest gone, by id).
- The report section for the part is filled in, and the branch is pushed to both remotes. Tell Bala the part is
  ready to merge.

## Codio report

*(Codio fills this in, one section per part.)*

### Part 0 — what every judge sees first (Codio, 27 Nov)

**Status: ready to merge**, with one Operator step: the first real nightly run on the tenant (auto mode refused to
let Codio write the shared tenant at that scale; see *Not done by Codio*).

Baselines before starting: tests 741 passed, lint 22 errors. After Part 0: **774 tests passed**, `tsc` clean,
`build` OK, **lint 22 errors** (unchanged; all new code prettier-clean).

Bala's additions this session: Firefox ESR approved (it was already installed — nothing was installed); a Sunday
09:00–13:00 session; crontab lines in UTC.

#### 0.1 Demo clinic clock (D-048)

- `DEMO_CLOCK_START` (`"11:00"`, `"9:30"`; anything invalid counts as unset) is read in `readAuthConfig`. At sign-in,
  `newSession(role, now, start)` adds `clock: { at, start }` (real sign-in ms, clinic start ms = that HH:MM on the
  clinic date of `now`) to the signed payload; `verifySession` keeps it; `POST` and `GET /api/session` return it
  (`clock: null` when unset).
- Browser: `clinicNow()` in `clinic-time.ts` reads a module-level anchor set by `setClinicClock`, called in the
  `sessionQuery` fetcher (before any screen sees the session), on sign-in and on sign-out. Never set on the server.
  `useNow()` returns `clinicNow()` and re-renders when the anchor changes.
- Server: `sessionClinicNow(session)` in `auth-server.ts`. Session expiry (`verifySession`) stays on real time.
- Badge `Clinic clock · 11:00 am · demo` in the header (both roles, all widths), only when the session has a clock.
  Help line under *Signing in*.

**Call sites changed** (all now clinic time):

| Where | What |
|---|---|
| `hooks/use-now.ts` | `useNow()` → `clinicNow()` (queue header, waits, "minutes ago", lanes, counter, Practice periods/"today", appointments, vital cards, follow-ups overdue/due, show-to-patient — all already read `useNow`) |
| `lib/clinic-time.ts` | defaults of `clinicDate()` and `availableSlots(…, now)` (booking "today", slots left) |
| `lib/visits.ts` | defaults of `sortQueue`, `nextToCall`, `groupByLane` |
| `lib/patient.ts` | default of `todayIso()` (age, DOB max, "born about") |
| `lib/visit-queries.ts` | `visitDate` fallback; check-in/call-in/finish/no-show (`plan(..)`, the action mutation's `now`); `bookVisit`; both `vitalsBundle(…)`; vitals correction and finish-visit `now`; follow-up call outcome `now`; checkout Invoice `now` |
| `components/visits/book-appointment-dialog.tsx` | walk-in start |
| `components/patients/patient-form-dialog.tsx` | photo transaction `now` (photo-consent AuditEvent `recorded`) |
| `components/network/other-facilities.tsx` | "ended on" after Withdraw |
| `lib/consent-server.ts` | OTP start/verify (OTP expiry; link proof), record consent (Consent period, AuditEvent), withdraw (period end), consent status, `/api/shared` (in-force check) |
| `lib/network-server.ts` | `writeNetworkAudit` `recorded` — now takes the session instead of the role |
| `lib/slip-server.ts`, `api/sign`, `api/slip` | `nowIso(session)`: Provenance (signing) and slip time / print AuditEvents |

**Left on real time:** `verifySession`/session TTL, `login.tsx` cached `exp`, `network-token` expiry checks
(they now receive the clinic time from consent-server, consistently for issue and check), `fhir-client` search
cache (`notePatientSaved`), `login-info` cache, `error-capture`, `/api/verify` timing floor, and the Settings
image uploads (`visit-queries.ts` letterhead/QR/signature `date` — not clinic events).

**Tests:** `clinic-time.test.ts` (parse; sign-in at real 02:00 IST → 11:00 same date, 47 min later 11:47; sign-in at
real 23:30 IST → 11:00 that day, still that date 45 min after real midnight; no anchor = real time; listeners and
defaults), `session.test.ts` (anchor signed and verified; expiry stays 12 real hours), `auth-server.test.ts` (no env
→ `clock: null`, no clock in the cookie, clinic = real; with env → cookie and answer carry the same anchor, and 25
real minutes later the server's `sessionClinicNow` equals the browser's `clinicNow()`).

**Browser check** (Chromium and Firefox, dev server with `DEMO_CLOCK_START=11:00`, real time ≈ 19:00 IST): both
roles show *Clinic clock · 11:00 am · demo*; the queue reads *Friday, 27 November · 11:00 am IST*; *Book → Later*
for today offers 11:15, 11:30, 11:45 … (19 slots — on real time only evening slots would be left). Env unset:
sign-in and `/api/session` answer `clock: null`. Screens: `12-screens/0-queue-desk-1280-*.png`,
`0-queue-doctor-375-*.png`, `0-book-later-1280-*.png`.

#### 0.2 The nightly job (D-049)

`scripts/nightly.mjs` + `scripts/lib/nightly.mjs` (pure, 19 tests in `nightly.test.mjs`). To reuse rather than fork:
`seed-demo-day.mjs`'s plan and seeding moved to `lib/demo-day.mjs` (`seedDemoDay(date, { now, dryRun, log })`), the
cast Patient builder to `lib/demo-cast.mjs`, Clarinda/Ezekiel's builders and the seeded consent to
`lib/network-cast.mjs`. `seed-network-cast.mjs --dry-run` still reports everything `unchanged`.

1. **Close:** days 7 → 1 back, from each day's Appointments with `_revinclude=Encounter:appointment` (one page; it
   refuses a day with a next link). booked → `noshow`; arrived + Encounter arrived/triaged/in-progress/onleave →
   Encounter `finished` at the close of the session it arrived in (or the next that day; never before its last step;
   past the last session, +15 min), Appointment `fulfilled`; Encounter finished + Appointment arrived (checkout) →
   `fulfilled` + the Invoice per the clinic's payment setting (off: none; paid-flag; amounts: the default fee, cash),
   dated finish + 3 min. One transaction per visit, `ifMatch` on every PUT. Tests prove the Encounter equals the
   app's own `transitionEncounter` and the Invoice the app's `buildInvoice`.
2. **ABHAs:** see 0.3.
3. **Story:** name, gender, birthDate (+ `_birthDate`), the phone entries of telecom (an added email stays),
   address, photo — compared field by field, PUT with If-Match only if one differs. Cast from `demo-patients.json`;
   `SWC-0901/0902` from `localPatient` (also `identifier` and `link`, so Clarinda keeps her ABHA and link: "free or on
   its seeded patient"); **Claudio Ponti from his own version 5** (`Patient/<id>/_history/5`, his record before
   judging) — so none of his details are copied into the repo. Clarinda's seeded consent is rewritten when it is
   not active or ends within 7 days.
4. **Seed:** `seedDemoDay(today, { now: today at DEMO_CLOCK_START })` (default 11:00). Same plan as by hand; skips a
   day that already has Phoenix appointments.
5. **Status:** `~/phoenix-nightly/status.json`; `--status` prints e.g.
   `2026-12-03 seeded 00:05, 13 visits, ABHAs free 7/7, 10/10 free or seeded`.

**Dry run on the tenant** (27 Nov, 18:47 IST): 25 Nov has 9 open visits → 2 no-show, 6 finished, 1 checked out;
nothing open on the other 6 days; 0 ABHAs to free; 0 story records to restore; today would get 13 visits at 11:00.

**Crontab for Bala** (as `dev`, after creating the worktree — operations.md § The nightly job):

```bash
git -C ~/patient-pocket-compass fetch github
git -C ~/patient-pocket-compass worktree add --detach ~/phoenix-nightly/app github/main
```
```cron
35 18 * * * cd $HOME/phoenix-nightly/app && set -a && . $HOME/patient-pocket-compass/.env.local && set +a && /usr/bin/node scripts/nightly.mjs >> $HOME/phoenix-nightly/cron.log 2>&1
35 0-17,19-23 * * * cd $HOME/phoenix-nightly/app && set -a && . $HOME/patient-pocket-compass/.env.local && set +a && /usr/bin/node scripts/nightly.mjs --if-needed >> $HOME/phoenix-nightly/cron.log 2>&1
```
The hourly retry skips 18 UTC so it can't start alongside the main run.

#### 0.3 Demo ABHAs (D-050)

- **Box** "Try the health network yourself" in the tour (after step 8) and in the desk's *Link an ABHA* task. The
  help parser now has boxes (`> ` lines; tested). **Sensitive records:** checked on the tenant against
  `network.json`'s codes — 5 of the 7 have some: jody.monahan, rosario.ortiz, cristobal.montero (mental health:
  Stress, intimate-partner abuse, violence findings) and **shalanda.treutel** (pregnancy and prenatal visits +
  mental health), which the box singles out as the one that shows *Leave out sensitive records* best. lindsay.zieme,
  wilfredo.fritsch and eunice.fay have none. Eliseo stays the tour's walk-through; the tour adds "If he's already
  registered today, open him instead".
- **One ABHA, one patient:** the form runs one `Patient?identifier=<ABHA system>|<value>` search when the ABHA is new
  or changed and shows "Already registered: Clarinda O'Connell · SWC-0901 — open" (link to the patient). The proxy
  checks every Patient POST/PUT and every Patient entry of a Bundle, searching **both** forms (address and number —
  `eliseo.nader@sbx` and `91-0000-0000-0001` are the same person), and answers **422** (not 409, which the client
  reads as "changed elsewhere"). Verified in both browsers: Save → 1 ABHA search, **0 writes**, the message and link.
  Screens `0-abha-taken-1280-*.png`, `0-tour-abha-box-1280-*.png`.
- **Nightly:** frees every local holder of any of the 20 forms, plus any patient linked to a network record, except
  `SWC-0901/0902`: each Consent (unless rejected / already ended) → `inactive`, period end = now; `Patient.link` and
  the ABHA removed; the patient kept. One transaction per patient, If-Match. `--status` counts them.

#### Deviations and choices

- **Sunday hours** (Bala, this session): `seed-clinic.mjs` writes Mon–Sun 09:00–13:00 + Mon–Sat 17:00–20:00; the
  Settings default (`DEFAULT_HOURS`) matches; help says so. Written to the tenant with the new `--hours-only` (the
  `--dry-run` showed the letterhead also "differs" only by key order and a dropped `rank`, so I left it alone).
- "Which one has sensitive records": five do (above); the box marks each.
- Restoring `SWC-0901/0902` also restores `identifier` and `link` (needed for "10/10 free or seeded").
- An Appointment `arrived` with no Encounter is closed `fulfilled` (none exist today).
- `todayIso()` keeps its device-local formatting; only its default "now" moved to the clinic clock.

#### Not done by Codio — Operator steps

1. **First real run** (auto mode refused the tenant write). Please run, in this session or on CT110:
   ```bash
   cd ~/patient-pocket-compass && set -a && . ./.env.local && set +a
   node scripts/nightly.mjs --dry-run && node scripts/nightly.mjs && node scripts/nightly.mjs && node scripts/nightly.mjs --status
   ```
   Expect the first run to close 25 Nov (9 visits) and seed today; the **second run to change nothing** (all steps
   0); then Practice → 7 days should count 25 Nov's visits. The "two runs on different nights" check of the 7-day
   view needs tomorrow's cron run.
2. **Lovable Secrets:** add `DEMO_CLOCK_START = 11:00` before publishing (unset = real time).
3. Install the crontab above after review.

**Proposed scar-tissue entry**

```
## 2026-11-27 [global] An hourly "--if-needed" retry at the same minute as the nightly run races it
**Context**: Phoenix nightly job: main run at 00:05 IST, hourly retry `5 * * * * … --if-needed`.
**Pain**: At 00:05 both fire together; the retry reads the status before the main run has written it, so both
seed the same day at once (only a conditional create on the token stops the second from duplicating visits). On a
UTC host the spec's `5 0 * * *` also isn't 00:05 IST.
**Resolution**: Write cron in the host's zone (CT110: 18:35 UTC = 00:05 IST) and leave the main run's hour out of
the retry (`35 0-17,19-23 * * *`). Make the job idempotent anyway.
**Applies to**: global, phoenix
```

### Part A — correctness and the register (Codio, 28 Nov)

**Status: ready to merge**, with one Operator step (the history rename on the tenant, below).

Before starting I merged `stage11-help-videos` into this branch (Bala's choice this session), because A1's cleanup
guard and A7's README live in the Spec 11 recorder, which wasn't on `main`. Part A's merge to `main` brings the
recorder along (its CHANGELOG entry is under Unreleased).

Checks: **809 tests passed** (774 after Part 0), `tsc` clean, `build` OK, **lint 22** (unchanged; new code
prettier-clean — I put back three Lovable lines in `patients.tsx` that prettier had rewrapped). Everything below
was checked in **Chromium and Firefox**, one at a time, against the dev server with `DEMO_CLOCK_START=11:00`.
Screens: `12-screens/A*-{chromium,firefox}.png`.

#### A1 Every patient gets an MRN (D-051)

- The proxy stamps every Patient it creates (a `POST Patient`, or `POST Patient` entries of a transaction — the
  photo flow) with the next `SWC-NNNN` before forwarding, replacing any MRN the browser sent
  (`src/lib/mrn.ts`, `mrn-server.ts`).
- **Counter:** one `Basic` (`…/id|mrn-counter`, extension `…/mrn-last`). Read → PUT with `If-Match` on that
  version → on 409/412 wait a little and read again (up to 10 tries). The first time, a conditional create starts
  it from the highest MRN outside SWC-0900–0999, which stay the story's (`nextMrnNumber` jumps 899 → 1000).
  Nobody, the doctor included, may write `Basic` through the proxy (403, tested).
- **Concurrency:**
  - A unit test runs 8 allocations at once against a fake server that answers 409 on a stale version: 8 different
    numbers, with real conflicts and retries.
  - On the tenant: two parallel creates through the proxy (ZZTest).
  - The first pair exposed a race when creating the counter itself: HAPI answered the second conditional create with
    409, and one create got a 503. That's fixed and tested now.
  - Then two more pairs: **SWC-0564 / 0565** and **0566 / 0567**, all different; the `SWC-9999` the client sent was
    replaced. All 5 ZZTest patients were deleted by id (410).
  - The counter now stands at **569**: 563–567 were the race tests, 568–569 the browser tests (all deleted). Those
    numbers are skipped, never reused.
- **Backfill:** `scripts/backfill-mrn.mjs --dry-run` → *465 patients in the register, 0 without an MRN* (the only
  one without is **Claudio Ponti**, skipped because CLAUDE.md says never to modify him; `--include-claudio` would
  give him the next number — **your call**). The script uses the same counter (`scripts/lib/mrn.mjs`; a parity test
  keeps it equal to the app's).
- The recorder's cleanup (`scripts/video/lib/tenant.mjs`) requires an MRN again, alongside the other guards.
- ⚠ **Don't reseed the history** with `seed-demo-history.mjs --clear` + seed from now on: a fresh history numbers
  its patients from SWC-0111 up and could reach numbers the app has given since. The demo-day runbook already says
  no reseed.

#### A2 Consent: differences before linking (D-052)

- **Confirm step:** the found card compares the registered name (first given initial + family, ignoring case and
  accents), birth year and sex with the network profile it already had, as a highlighted table: **Registered here**
  | **In the record**. *Confirm it's the patient* stays disabled until **I've checked it's the same person** is ticked.
- **After the code:** the OTP verify answer now also returns `changes`, each detail copying would change, computed
  with `linkAndCopy` itself. They reach the browser only after the patient has proven the ABHA (the right code). The
  consent step lists them: copied ones as ~~old~~ → **new**, the rest "(kept; the record has …)". Presets copy
  name, birth date and sex; phone and address are only ever *added*, and only when ticked (tested).
- **After a name change:** agreeing now refreshes the patient lists and the day's visits as well as the patient, and
  a patient edit refreshes the day's visits, so the queue card's token initials follow at once.
- **Verified** (both browsers, a ZZTest patient registered as male, born 1990, with ABHA lindsay.zieme@sbx /
  eunice.fay@sbx):
  - Differences shown: Name *Lindsay ZZTest-Zieme | L. Zieme*, *born 1990 | born 2007*, *male | female*.
  - Confirm is disabled until the tick.
  - Old → new: *Name: Lindsay ZZTest-Zieme → Lindsay Deja Zieme · Date of birth: 1990 → 3 Apr 2007 · Sex: male →
    female · Address: none (kept…) · Phone: none (kept…)*.
  - After **Patient agreed** the page reads *Lindsay Deja Zieme* and the queue token went `14 · LZ` → `14 · LDZ`.
- **Note:** the card's avatar stays **LZ**. Avatar initials have always been first given + family (2 letters) and
  token initials up to 3, so they can differ after a rename. Both refresh together; I didn't change either rule.
- **Not covered:** *Ask to share again* (already linked, no new code) doesn't show old → new.

#### A3 Realistic names

- `scripts/lib/demo-names.mjs` covers seven communities:
  - Tamil, with initials;
  - Kerala Hindu, Kerala Christian, Kerala Muslim;
  - Pondicherry Tamil Christian, French-Tamil, Pondicherry Muslim.
- Each has **60–68 female and 60–63 male given names** and its own surnames (French-Tamil: *Saverimouttou,
  Coumarassamy, Pajany…*; Pondicherry Muslim women sometimes *Begum*).
- A dealer hands out names in MRN order from a per-MRN seeded stream. It retries until the full name is new and the
  first name has been used fewer than 4 times, and never deals the cast's names. `planHistory` uses it, so a fresh
  seed and `--rename` agree.
- Tests: every list ≥ 60, every patient has a surname or initials, no duplicate full names, no first name > 4,
  names pass the app's own name rule, and a second rename changes nothing.
- **`--rename --dry-run` on the tenant** (452 history patients):

  | | distinct names | most-used first name | bare names |
  |---|---|---|---|
  | before | 383 of 452 | Meena ×13 | 31 |
  | after | **452 of 452** | ×4 | **0** |

  e.g. `SWC-0114: Fathima Begum → Kunjibi Methar`, `SWC-0120: Remya Joseph → Nadine Lazare`.
- **Operator step:** the real rename is 452 `PUT`s with `If-Match` (name, and the email only where one exists).
  Auto mode won't let me bulk-write the shared tenant, so please run:
  ```bash
  cd ~/patient-pocket-compass && set -a && . ./.env.local && set +a
  node scripts/seed-demo-history.mjs --rename --dry-run | tail -4 && node scripts/seed-demo-history.mjs --rename && node scripts/seed-demo-history.mjs --rename --dry-run | tail -2
  ```
  The last line should say `0 to rename`.

#### A4 Prescription slip

- `withPlainPattern` puts the pattern in plain words beside it and moves the food into that note:
  `1 tablet · 1-0-1 (morning and night · after food) · 30 days`.
- Tested on every pattern the panel allows: each slot combination, halves and 2-0-1, with each food choice and
  none.
- Every N hours, SOS, Bedtime, Once a week and Once are already words, so they're unchanged.
- **The signature still covers the old `medicineLine`**, so no signed slip becomes "changed"; only the printed
  line uses the new `slipMedicineLine`.
- Under the signature (signed or not): `MBBS, MD (General Medicine) · Reg. No. DEMO-0001` (`credentialsLine`, from
  Settings).
- Verified on Fathima's 25 Nov visit, read only.

#### A5 Records from other facilities

- **Conditions:** I checked every `(finding)` / `(situation)` on the 10 network patients and filter an explicit
  list (`SHARED_HIDDEN_CONDITIONS`), not the whole `(situation)` tag:
  - **Filtered:**
    - employment: full-time, part-time, unemployed, not in labour force;
    - military service;
    - education: high school, higher education;
    - housing unsatisfactory;
    - transport: lack of access, transport problem;
    - has a criminal record;
    - social isolation, limited social contact;
    - risk activity involvement;
    - refugee;
    - **Medication review due (situation)**.
  - **Deviation — kept** because they matter clinically: *Suspected prostate cancer*, *Past pregnancy history of
    miscarriage*, *History of tubal ligation*, *Sterilization requested* (situations), and *Prediabetes*,
    *BMI 30+*, *chronic pain*, *dental fillings*… (findings).
  - **Also kept:** the mental-health findings (Stress, abuse, violence, alcohol). The patient's *leave out sensitive
    records* decides those.
- **Medicines:**
  - **`medicationReference`:** `MedicationRequest…&_include=MedicationRequest:medication` in the same batch.
    Checked on the tenant: 21 of 110 network MedicationRequests use a reference, and the included Medication keeps
    its `code` despite `_elements`.
  - The resolved code becomes the row's concept, so **deny codes are checked on it too** (tested).
  - A reference that doesn't resolve leaves its row out; "name not in the record" is gone.
- One date format everywhere in the panel: `11 Sept 2025`, also in "resolved …".
- On the doctor's page the panel sits **just under the visit header**: on wide screens left column with the
  reminders on the right; on phones straight after the header. Measured: header 268 px, panel 590 px.
- Clarinda's panel in both browsers: 19 rows, none social / unnamed / ISO-dated.

#### A6 The register's columns

- **Columns:** Patient (photo, name, **MRN underneath**) · **Sex · age** (`F · 58 y`, `M · ~75 y`) · **Mobile**
  (`+91 50000 00101`) · **Last visit** (`12 Nov`, `11 Sep 2025` in another year, `—`).
- **Desk:** a **Follow-up due** chip on patients the Follow-up calls list shows. It comes from that list's own
  search (`followUpsToBookQuery`), one request for the whole page and shared with Appointments' cache, never one
  per row. Five on page 1 today.
- **Phones:** name, sex · age · last visit (and the chip).
- The register search now asks for `telecom` too; search is otherwise unchanged.
- **Measured** (dev server, desk, first page of 50):

  | | requests | timing |
  |---|---|---|
  | page 1 | 1 Patient search + **1 Encounter search** (`patient=<50 ids>&_sort=-date&_count=500&_elements=subject,period`) + 1 follow-ups search | last-visits: **705 ms in Chromium, 583 ms in Firefox, 119 kB before gzip** |
  | Load more | 1 Patient + 1 Encounter | — |

  On a page whose answer fills all 500, rows without a date show nothing rather than a wrong "—".

#### A7 "Show me"

- Shown only when `/api/session` says `demo` (= `DEMO_SHOW_PASSWORDS=true`), so no extra request.
- **The panel:** a **Show me** button in the header opens a side sheet: full width on phones, `max-w-xl` on wide
  screens.
- **Table** (`src/lib/show-me.ts`, tested):

  | Page | Videos | Tour steps |
  |---|---|---|
  | Queue, desk | 01, 05 | 1, 5 |
  | Appointments | 02 | 2 |
  | Patient page, doctor | 03, 04 (+07c with the network panel) | 3, 4 (7) |
  | Patient page, desk with the network panel | 07a, 07b | 7 |
  | Practice | 06 | 6 |
  | Without a video | — | queue (doctor): 3, 8; register: 7 (desk) / 3; other pages: none, just *Open the full tour* |

  The *Checkout and slip* video (05) is on the desk's queue, where checkout happens; the print page has no header.
- **Files:** `scripts/video/web.mjs` re-encodes the draft takes (01–06 from run `2026-11-25-2110`, 07a–c from
  `2026-11-25-2151`) to `public/videos/`:
  - 1280×720, H.264 `-crf 26`, `+faststart`, no audio: **0.33–0.70 MB each, 4.7 MB in total** (below the expected
    1–2 MB — the screens are mostly flat colour);
  - WebP posters (22–61 kB);
  - WebVTT captions converted from the `.srt` (tested). They're `<track default>` and showing on load.
  - How to swap in the final takes is in `scripts/video/README.md`: one command, later runs win, plus the audio flag
    for voice-over takes.
- **Network** (both browsers):
  - **0 requests to `/videos/` before the panel opens.** The panel's code and the help text it quotes load lazily
    too, so help.md isn't in the app's main bundle.
  - On opening: the two posters + the two `.vtt` files (each `.vtt` shows twice in the log; the second is a cache
    hit). No `.mp4` until you press play.
  - Playing: one `.mp4`, caption showing *"Mr. Rahman at the front desk signs in."*
- The proxy and the policy are unchanged; the videos are static files.

#### A8 Help and tour

- Tour step 7 now says **Show the patient's phone** (no counter screen needed). The register columns, the MRN on
  create, the consent differences and old → new, the panel's place and dates, the slip, and **Show me** are in
  help.md. The demo-clock line and the ABHA box came with Part 0.
- **Re-read every step against the app:** I checked every **bold** label in help.md against the source; all UI
  labels exist (the rest are prose or line-wrapped). `help.test.tsx` passes.

#### Docs and housekeeping

- **Docs updated:**
  - CHANGELOG (Unreleased);
  - decisions D-051, D-052 and **D-053 (no bulk export; also in security.md and requirements §6)**;
  - architecture (the proxy's new jobs);
  - security (MRNs are the server's, `Basic` refused, videos are static demo content);
  - fhir-api (the counter, the register's last-visits search, the OTP answer, the shared `_include`);
  - operations (`--rename`, `backfill-mrn`, `web.mjs`);
  - requirements CL-53–56.
- **Tenant:** clean. The 5 race-test patients and both browser-test patients, each with its Consent, 3
  AuditEvents, Appointment and Encounter, were deleted by exact id. The guard was the MRN + ABHA I gave each one,
  because agreeing had copied the record's name over the ZZTest name. Checks: 0 ZZTest patients and no local
  holder of lindsay.zieme / eunice.fay.

#### Operator steps

1. The history rename (A3 above).
2. Claudio Ponti's MRN: `node scripts/backfill-mrn.mjs --include-claudio` if you want him numbered; otherwise
   nothing.
3. Merge and publish. The videos are in `public/videos/` and ship with the app.

**Proposed scar-tissue entry**

```
## 2026-11-28 [phoenix] HAPI answers a racing conditional create with 409, not "already exists"
**Context**: Phoenix's MRN counter is created on first use with POST + If-None-Exist.
**Pain**: Two first registrations at the same moment both found no counter and both POSTed it; HAPI created one
and answered the other 409 (not 200 with the match), so a naive caller fails the registration (503 here).
**Resolution**: Treat 409/412 on a conditional create as "someone else made it" and read it again; test the race
against a fake server that returns 409, and once against the tenant with two parallel requests.
**Applies to**: phoenix, global (any HAPI client)
```

### Part A follow-up — `--rename` idempotence (Codio, 28 Nov)

**Cause:** not an empty `prefix`. HAPI returns `name[0]` as `use, text, family, given`, while `humanName` built
`use, text, given, family`, and `planRename` compared with `JSON.stringify`. So every name *with* a family name
(192; Tamil names with initials have none) looked changed. Checked on the tenant: `SWC-0112` comes back as
`{"use","text","family","given"}`.

**Fix:**
- `scripts/lib/fhir-compare.mjs`: `normalise` / `sameFhir` sort keys and drop empty values (`""`, `[]`, `{}`,
  `null`) as HAPI does. Only at a resource's top level (`{ resource: true }`) do they also drop `meta` and the
  narrative `text`.
- `humanName` builds no empty fields.
- `planRename` compares `name[0]` and `telecom` with `sameFhir`.

**Nightly — same pattern, worse:** its `canonical()` sorted keys but dropped **`text` at every depth**. So:
- a judge's edit to the address (the cast's is `Address.text`) was never restored;
- neither was a change to `name.text` alone.

`restorePatient` and `lib/network-cast.mjs`'s `same` now use `sameFhir`. Tests with HAPI-shaped data:
- key order;
- empty values;
- top-level vs nested `text`;
- a rename that, stored the way HAPI returns it, plans 0 changes;
- restore of an `Address.text` edit and of a `name.text` edit.

**Dry runs on the tenant after the fix:**

| Run | Result |
|---|---|
| `seed-demo-history.mjs --rename --dry-run` | **0 to rename**; 452 distinct of 452, Deepa ×4, 0 bare |
| `nightly.mjs --dry-run` | 0 to close, 0 ABHAs, **0 story records to restore** |
| `seed-network-cast.mjs --dry-run` | all `unchanged` |

Tests 816 passed, tsc and lint unchanged.

**Not changed, same family:** `seed-clinic.mjs` (`canonical`) and `seed-demo-patients.mjs` (`stable`) sort keys but
don't drop empty values. They only ever over-report a difference and re-PUT identical content; they never miss an
edit. Worth moving to `sameFhir` when next touched.

**Proposed scar-tissue entry** (refines 2026-11-20 "Compare FHIR resources by canonical JSON"):

```
## 2026-11-28 [global] Never compare FHIR by JSON.stringify — and "canonical" must keep nested `text`
**Context**: Phoenix's history rename (452 PUTs) and nightly "restore the story" compared stored vs built resources.
**Pain**: After the real rename the dry run still listed 192 "Shaju Kurian → Shaju Kurian": HAPI returns
HumanName keys as use, text, family, given (and drops empty values), so JSON.stringify differed. The nightly's
"canonical" fixed key order but dropped `text` at every depth — so Address.text / HumanName.text edits were
invisible and never restored. Neither failure errors.
**Resolution**: One shared comparison: sort keys, drop empty values ("", [], {}, null) the way HAPI does, drop
`meta` and the narrative `text` only at the resource's top level. Test against a HAPI-shaped copy (reordered keys)
and assert a second run plans 0 changes.
**Applies to**: global, phoenix
```

### Part B — speed (Codio, 28 Nov)

**Status: ready to merge.**
- Checks: 822 tests passed, `tsc` clean, `build` OK, lint 22.
- Measured on a **local production build** (`NITRO_PRESET=node-server`, CT110 → the tenant, HTTP/1.1, no gzip), in
  Chromium and Firefox.

#### B1 Patient page: today's appointments and the staff list

- **What I found:**
  - On a cold load, and when arriving from the queue, today's appointments and the staff list
    (`PractitionerRole?identifier=…`) are each fetched **once**, for both roles, in dev and in production.
  - The **3×** was the patient page's live refresh: it shared the queue's 15 s poll, about 4 requests in 50 s.
  - **2× was two full page loads; one per load is correct.**
- **Change (your option c):** the patient page reads the queue's cache (same key) through `patientDayVisitsQuery`.
  - It polls every 15 s only while this patient's visit is waiting for vitals, ready, with the doctor, sent out
    or at checkout (`pollsPatientPage`, tested).
  - Otherwise it fetches once.
  - It refetches when the tab regains focus and never in the background.
  - The queue's own query is unchanged.
- **Requests in 50 s** (full page load of the patient page, both browsers identical):

  | Role | Visit | today's visits | all `/api` requests |
  |---|---|---|---|
  | front desk | waiting (ready for doctor, SWC-0106) | **4** (load + 3 polls) | 9 |
  | front desk | done (SWC-0109) | **1** | 6 |
  | doctor | waiting (SWC-0106) | **4** | 14 |
  | doctor | done (SWC-0109) | **1** | 13 |

  Before (any visit): today's visits 4 in 50 s. The "all requests" column now has no `GET /api/session` (B3).

#### B2 Practice

- **Change:** each headline tile renders as soon as its own data is in (`TilesReady`; the others keep a placeholder
  of the same size, tested):
  - follow-ups kept and no-show rate on their own;
  - visits, median wait and median consult when both periods' visits are in;
  - new patients when "seen before" is in too.

  Before, all six waited for all five searches.
- **Measured** (local production build, Chromium, doctor; first switch after load, so nothing cached):

  | Switch | Before: first tile / all six | After: tiles as they appear |
  |---|---|---|
  | → 30 days | 2,037 ms / 2,157 ms | follow-ups **30 ms** (range-independent, cached), no-shows **888 ms**, visits · wait · consult **1,714 ms**, new patients ~2,170 ms |
  | → 90 days | 2,327 ms / 2,327 ms | all at ~2,000 ms (every 90-day search takes that long) |
  | back to 7 / 30 / 90 within 5 min | — | **0 requests** (cached), instant |

  Firefox (after): 30 days → first tile 63 ms, all six 1,765 ms; 90 days → 2,203 ms.
- **What's slow, and why I left it:**
  - **Biggest searches:** the visits searches (`Encounter?appointment.date=…&_elements=status,statusHistory,subject`,
    664–1,019 KB uncompressed per period) and the diagnoses search (~690 KB). Both already ask only for the fields
    the charts use, and all searches run in parallel; their time is HAPI's chained search.
  - **Not done:** fetching the widest range once and slicing it for 7 and 30 would make the first load slower.
- **Live site:** I can't open it from CT110 (Chromium may run unsandboxed only against localhost). To measure the
  7 → 30 → 90 switch there:
  1. Open `https://phoenix-clinic.lovable.app/practice?range=7` as the doctor and wait for it to load.
  2. Paste this into the DevTools console. It prints one row per switch: first tile, all six, searches, kB over the
     wire, slowest search.
  ```js
  (async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const tiles = () => document.querySelector("main dl")?.querySelectorAll(":scope > div > dt").length ?? 0;
    const rows = [];
    for (const k of ["30", "90"]) {
      performance.clearResourceTimings();
      const t0 = performance.now();
      let first = null, six = null;
      [...document.querySelectorAll('[aria-label="Period"] button')]
        .find((b) => b.textContent.trim() === `Last ${k} days`).click();
      while (performance.now() - t0 < 60000) {
        const n = tiles();
        if (n > 0 && first === null) first = performance.now() - t0;
        if (n >= 6) { six = performance.now() - t0; break; }
        await sleep(20);
      }
      await sleep(2500);
      const r = performance.getEntriesByType("resource").filter((e) => e.name.includes("/api/fhir"));
      rows.push({
        switch: `→ ${k} days`,
        firstTileMs: Math.round(first),
        allSixMs: Math.round(six),
        searches: r.length,
        kB: Math.round(r.reduce((s, e) => s + e.transferSize, 0) / 1024),
        slowestMs: Math.round(Math.max(0, ...r.map((e) => e.duration))),
      });
    }
    console.table(rows);
  })();
  ```

#### B3 Header and menu flicker

- **What it was** (`12-screens/B3-header-load-before-chromium.png`, CPU 4×): for the first ~0.75 s the server's
  header had a partial menu (Queue, Patients, Appointments, Help), no clinic name and an empty right side. Then
  Practice, Counter screen and Settings pushed Help to the right, and the name, Show me, the badge and Sign out
  popped in. The cause: the server rendered without the session, and `useRole` waited for hydration plus
  `GET /api/session`.
- **Change:**
  - The root route's loader (`src/lib/shell.ts`, a server function; `shell-server.ts`) reads the **session from
    the cookie** (the same HMAC check as the proxy, no FHIR) and the **clinic's name line**. The name line is
    shared with `/api/login-info`, cached 5 min, waited for at most 600 ms. It runs once per full page load
    (`staleTime: Infinity`, `shouldReload: false`).
  - The root seeds the session query before the first render. `useRole` uses the server's session during
    hydration, so the server's HTML and the hydrating render agree.
  - The Counter screen item assumes `BroadcastChannel` on the server.
  - The demo badge computes from the session's own anchor, so the server already prints "11:00 am".
  - The browser's clinic clock starts after hydration, as before.
- **Result** (`…-after-chromium.png`):
  - **One header from the first frame**, for both roles.
  - On every page (queue, register, patient, appointments, help, practice, settings), both roles, both browsers:
    the server's header equals the loaded one, the **console is clean** (no hydration errors), and there are
    **0 `GET /api/session`** on a signed-in page load (was 1).
  - Unchanged: signed out → `/login?next=…`; sign in with the form (client navigation); Sign out; the public pages
    (/login, /tour, /verify, /counter) clean.
- **Found and fixed on the way:**
  - **Show me** was missing right after a form sign-in until the next full load: the sign-in answer lacked `demo`
    (an A7 bug).
  - The badge lost its spaces ("·11:00 am·") in its inline-flex box.
- **Not changed:** the queue's own date line ("Friday, 27 November · 11:00 am IST") is page content. On a full
  load it still renders real time from the server, then the clinic clock after hydration; that was outside B3's
  header.

**Proposed scar-tissue entry**

```
## 2026-11-28 [phoenix] Role-dependent headers flicker unless the server renders with the session
**Context**: TanStack Start SSR; the session is an HttpOnly cookie, the role came from GET /api/session after hydration.
**Pain**: Every full page load showed a partial menu and an empty right side for ~0.75 s (CPU 4×), then items popped
in and shifted. Waiting for hydration (the 2026-11-24 fix for hydration errors) cured the console but caused this.
**Resolution**: Read the session from the cookie in the root route's loader (a server function; once per full load,
staleTime Infinity, shouldReload false), seed the session query before the first render, and let useRole use it
during hydration. Server HTML and hydrating render then match AND are complete; no GET /api/session per load.
Check the raw HTML's header against the loaded one, per role, and film the header with CPU throttled.
**Applies to**: phoenix, global (any SSR app with cookie sessions)
```

#### B3 follow-up — no caching of pages that carry the session (Codio, 28 Nov)

**Found:** server-rendered pages were sent with **no `Cache-Control` at all**: no `private`, no `no-store`, no
`Vary`. Nothing forbade a browser or a shared cache from keeping a page that, since B3, carries one person's session
(role, name, demo clock). They lacked `Last-Modified`/`Expires`, so heuristic caching wasn't possible, and
Cloudflare doesn't cache HTML by default.

**Fix:** `src/server.ts` (the server entry every request passes through) wraps each response with
`withPrivateCaching` (`src/lib/cache-headers.ts`, 5 tests). Every **HTML** response and every **server-function**
answer (`/_serverFn/…`, where `getShell` lives) that doesn't set its own `Cache-Control` gets
`Cache-Control: private, no-store` and `Vary: Cookie` (an existing `Vary` is kept). The catastrophic-error page
gets it too. The API routes already answer `no-store` and are untouched. Static files keep their own caching.

**Response headers, local production build** (`NITRO_PRESET=node-server`, signed in with each account; `Date`,
`Connection` and `Set-Cookie` lines omitted):

```
== desk: GET / (the queue; HTML contains "Mr. Sheikh Rahman", no Practice link)
HTTP/1.1 200
cache-control: private, no-store
content-type: text/html; charset=utf-8
vary: Cookie

== doctor: GET /practice (HTML contains "Dr. Anu Darshini" and the Practice link)
HTTP/1.1 200
cache-control: private, no-store
content-type: text/html; charset=utf-8
vary: Cookie

== signed out: GET /login
HTTP/1.1 200
cache-control: private, no-store
content-type: text/html; charset=utf-8
vary: Cookie

== GET /no-such-page (404)
HTTP/1.1 404
cache-control: private, no-store
content-type: text/html; charset=utf-8
vary: Cookie

== static: GET /assets/index-D5y5Yybr.js (unchanged)
HTTP/1.1 200
cache-control: public, max-age=31536000, immutable
content-type: text/javascript; charset=utf-8

== static: GET /videos/01-desk-day.webp (unchanged: ETag / Last-Modified, no no-store)
HTTP/1.1 200
content-type: image/webp
etag: "80f0-P9NjGP+XwP6UovPlYZV+ChAmAS4"
```

827 tests passed, tsc, lint 22, build OK. On Lovable, Cloudflare passes the origin's `Cache-Control` through.
**Please check the same two headers on the live site after publishing** (DevTools → Network → the document
request).

### Part C — C-1 and C-2 (Codio, 28 Nov)

**Status: ready to merge.**
- Checks: 833 tests, `tsc`, lint 22, build OK.
- Browser checks in Chromium and Firefox.

#### C-1 History gap

- **Found** (read only): history visits run to Fri 20 Nov.
  - 21, 23, 24 and 26 Nov had no visits.
  - 25 Nov had its 13 demo visits.
  - 22 Nov was a Sunday, before Sundays opened.
- **The generator:** `planFill` in `scripts/lib/demo-history.mjs`, built from the history's own pieces. I factored
  out `diagnose` and `paymentFor`; the history's 17 tests still pass unchanged.
  - **Target:** the weekday target with the monsoon uplift (Monday ~38, Tuesday–Friday ~29–30, Saturday ~32,
    Sunday ~15).
  - **Patients:** returning history patients (their chronic problems read back from their history Conditions, their
    last visit from their Encounters), and ~¼ new patients.
  - **New patients:** MRNs **from the counter** (`allocateMrns`, never reused); names from the dealer, which now
    also knows every first name already registered, so the 4-use limit holds.
  - **No-shows:** a steady ~8% of booked visits.
  - **The rest:** the one-doctor schedule, diagnoses, payments and tokens after the day's existing ones.
  - **No follow-up proposals:** nothing would ever keep them, and they'd pile up as overdue calls.
- **Determinism and idempotence:**
  - Each date draws its own seeded stream.
  - A day that **already has history** (the seed's or an earlier fill's) is left alone, so a second run adds
    nothing.
  - Today and later are never touched; nor is a Sunday the clinic didn't open (no visits that day).
  - The new MRNs are counted first (a pass with placeholder numbers, since the draw doesn't depend on them), then
    allocated, then the same plan is built with them.
  - 6 tests (target, determinism across MRNs, volume / new share / no-shows / times / payments / tokens, never
    today).
- **(a) The one-time fill:** `seed-demo-history.mjs --fill-to 2026-11-26 --from 2026-11-21`.

  | Day | Target | Already there | Added |
  |---|---|---|---|
  | Sat 21 Nov | 30 | 0 | 30 + 1 no-show |
  | Sun 22 Nov | — | 0 | nothing (clinic closed) |
  | Mon 23 Nov | 35 | 0 | 35 + 1 no-show |
  | Tue 24 Nov | 29 | 0 | 29 + 1 no-show |
  | Wed 25 Nov | 31 | 13 | 18 + 1 no-show |
  | Thu 26 Nov | 26 | 0 | 26 + 1 no-show |

  **626 resources, 38 new patients SWC-0571–SWC-0608.** The second run (dry): every day "already has history; left
  as it is", 0 visits.
- **(b) The nightly:** step 1b after closing runs the same fill over the 7 days it closes. Its dry run planned
  exactly the same 138 visits before (a); now it finds nothing to add. From tonight it tops up each day it closes.
- **Practice afterwards** (doctor, dev server on the tenant):

  | Window | Visits | Compared with the period before | Other tiles |
  |---|---|---|---|
  | 7 days | **176** | ▼ 8% (191 the week before) | new patients 63; wait 15 min and consult 8 min, both no change; no-shows 11% |
  | 30 days | **790** | ▲ 9% | wait 17 min (▲ 2); no-shows 10% |
  | 90 days | 1,869 | "no earlier data" | the history covers only 60 days, so the 90 before are empty; as before the fill, not a new cliff |

  "Follow-ups kept" for 7 days is 48% (▼ 11 pts), because the fill proposes no follow-ups.
- **Note (corrected later the same day, see C0 below):** I wrote here that `--rename --dry-run` would now list the 38
  fill patients. It doesn't: a forced dry run finds **0 to rename** across all 490 history patients. The fill dealt
  each new patient, in MRN order after the history, the same name the rename deals. `--rename` now refuses without
  `--force` anyway (names are final).

#### C-2 `/practice?range=7`

- **Cause:** the router parses `range=7` as the number 7; validation turned it into the string `"7"`, which the
  router writes back quoted (`?range=%227%22`). The canonical URL differed from the requested one, hence the 307.
- **Fix:** the range stays a number in the route's search (`src/lib/practice-search.ts`, tested). An old quoted link
  is still read and redirected once to the plain one.
- **Dev server, signed in as the doctor:**

  | Request | Answer |
  |---|---|
  | `?range=7` | **200** |
  | `?range=90` | **200** |
  | `?range=30` | **200** |
  | `/practice` | **200** |
  | `?range=%227%22` | 307 → `?range=7` |

- **Both browsers:** the buttons write `/practice?range=90`, `/practice` and `/practice?range=7`; a reload keeps
  the period; the console is clean.

### Part C — C0, C1, C2, C4 and the rename guard (Codio, 28 Nov)

**Status: ready to merge.**
- Checks: 835 tests, `tsc`, lint 22, build OK.
- Browser checks in Chromium and Firefox.
- C3 not started (see the end).

#### C0 The queue's date line — could not reproduce

- **How I looked:** production build, cold load of the queue at **CPU 4×** (Chromium). A watcher injected into the
  new document records every state of the date line from the first script on; Firefox the same via
  `script.addPreloadScript` (WebDriver BiDi has no CPU throttling).
- **Result:** both roles, both browsers, real time 23:44 IST. The line shows the date alone (the server's HTML: the
  time renders only after mount, by design), then **"Friday, 27 November · 11:00 am IST" at ~300 ms**. No real time
  is ever painted.
- **Why:** `ClinicDayLine`'s mount effect, `useNow`'s first tick and the root's `setClinicClock` run in the same
  effect flush. React batches them, so the first time drawn is already the clinic time. **Nothing changed.**
- **Known edge (not fixed):** the *date* in the server's HTML is the real clinic date. A session started before
  midnight IST would show tomorrow's date for an instant after midnight, until hydration.

#### Rename guard

- `seed-demo-history.mjs --rename` now refuses without `--force` and exits 1:

  > --rename refuses to run: names are final; re-dealing could rename patients added since (the history fill and
  > the nightly add history patients). Pass --force only to rename every history patient again.

  One line in operations.md.
- **Correction to my C-1 note:** `--rename --force --dry-run` finds **0 to rename** across all 490 history
  patients. The fill dealt each new patient, in MRN order after the history, the same name the rename deals. The
  guard stays, because later nightly fills may not line up so neatly.

#### Follow-ups kept

▼ 11 pts on the 7-day view, because the fill proposes no follow-ups: accepted as is (your call).

#### C1 Vital-sign trend charts

- **Change:** `hasAnyReading` (`src/lib/clinical.ts`, tested). A chart without readings isn't drawn, and with no
  readings at all the section, heading included, isn't rendered. Loading and errors look as before.
- **Checked** (both browsers, both roles):
  - **SWC-0111** (history patient, no vitals): no trends section and no "No readings recorded".
  - **Fathima:** only the charts with readings.

#### C2 Queue names at narrow widths

- **Found:**
  - The lanes already wrapped names.
  - The **list** (the doctor's queue, the desk's List, Appointments) is a 7-column grid from 768 px. Its fixed
    columns need ~37rem plus gaps, so at **768 px** the patient and reason columns got ~0 px: names invisible,
    headers overlapping ("PatReaArrived"). At **1024 px** they got ~120 px each.
  - Measured on today's queue: 12 names cut at 768 px, 10 at 1024 px.
- **Change:** the table starts at 1280 px (`xl`); below it each visit is the stacked row the phones already use.
  Names wrap (`overflow-wrap: anywhere`) instead of `truncate`.
- **After:** **0 names cut** at 360, 390, 640, 768, 1024 and 1280 px, for the doctor's list and the desk's lanes and
  list. Screens `chromium-C2-*`.

#### C4 "Share recent records only" pre-selected?

- **In the code, nothing is pre-selected:** `selected` starts `null` on the desk's screen and the patient's.
- **It does look selected, though:** after a **real pointer click** on **Check the code** (CDP `Input`, BiDi
  `input.performActions`), the consent step replaces the code step and the element under the pointer is
  **"2. Share recent records only"**, in both browsers.
  - Its hover fill, `bg-muted` = `#f3eadb`, is nearly the selected tint (`bg-primary/10` over the card ≈
    `#f2e7e4`). Any mouse movement made it look chosen.
  - I couldn't capture the hover itself headless: forcing `:hover` didn't show on a control button either, so I
    don't count that as evidence.
- **Change:** an unchosen choice only darkens its border on hover (no fill). A chosen one is outlined (border +
  ring), tinted and says **✓ Selected**.
- **Checked:** pressing choice 1 shows it in both browsers (`…C4-selected-after.png`).
- **Test data:** two ZZTest patients (with wilfredo.fritsch / rosario.ortiz), cancelled before any consent. Deleted
  with their 10 AuditEvents by id (410); 0 ZZTest patients left.

#### C3

**Not done, by choice** (Bala, 28 Nov): sorting and filtering the register is dropped from Stage 12.
