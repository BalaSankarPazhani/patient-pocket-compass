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
