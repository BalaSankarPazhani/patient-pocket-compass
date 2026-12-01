# Changelog

All notable changes to Phoenix. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
Versions are per stage (0.x while in the challenge). Dates are IST.

## [Unreleased]

## [0.21.0] — 2026-12-01 — Demo video on /tour, README

Stage 14 (spec 14): the demo video on /tour.

### Added
- **The demo video on /tour**: the 4½-minute demo beside the written tour (two columns from 1024 px, the video
  on the right and sticky; above the tour below that). `preload="none"`, so a fresh load adds only its poster;
  English captions are opt-in. `public/videos/demo.mp4` (H.264 + AAC, `+faststart`, ≤ 20 MB), `demo.webp`,
  `demo.vtt`.

### Changed
- **Withdraw sharing dialog wording**: "Details already copied to the patient's record, and anything the doctor
  wrote in her notes, stay." — no longer suggests a feature that copies records into the clinic's notes.
- **README front page** (judges may open the repo): who Phoenix is for, what it does per role, how it uses FHIR,
  the stack and lockfile-only development, with links to the live app, the tour and demo video, the docs and the
  changelog. Lovable's boilerplate, `npm i` and the old "Pondicherry" / "2 minutes" wording are gone.

## [0.20.1] — 2026-11-29 — Demo clock across sign-in, consent fix

Stage 13 (spec 13): final videos.

### Added
- **Show me videos with voice-over** (in progress): `scripts/video/voice.mjs` splits Bala's recordings at their line
  breaks (pauses ≥ 0.7 s; exactly one fewer than the video's lines, or it stops) into one file per line, never
  stretched; `record.mjs` holds each step, action included, for its line + 0.3 s and writes `<id>.voiced.mp4`
  (H.264 + AAC) next to the silent take. Captions keep the real spellings from `flows.mjs`.
- `seed-demo-day.mjs --at HH:MM`: a fixed scene time (the recorder now seeds the nightly's 11:00 scene).

### Changed
- **Past demo scenes are removed, not kept** (nightly step 1a): kept, the cast gained an identical visit every day,
  so the doctor's "today vs last visit" showed no change and Recent visits filled with copies. Judges' own visits
  are still closed as history, and the fill tops each day from 21 Nov up to its target. One-off on 29 Nov: the
  scenes of 25, 27 and 28 Nov removed (250 resources) and the days topped up (+36 visits).
- `seed-demo-day.mjs --clear` also deletes the visits' signatures and slip AuditEvents.
- operations.md: never re-seed the history.

### Fixed (for 0.20.1)
- **Desk → doctor on one browser no longer says "Sharing ended"** for a consent just recorded: the demo clock's
  anchor now survives sign-out and sign-in in the same browser (sign-out leaves a signed-out `phoenix_session`
  holding only the anchor, no role; the next sign-in that clinic day reuses it; one `Set-Cookie` per response), so
  the doctor's clock continues the desk's. Across devices, a consent whose
  period starts later the same clinic day counts as in force, and Practice's waits and consult lengths never go
  below 0 (D-048a). Without `DEMO_CLOCK_START`: real time, unchanged.
- The voiced take's mux is bounded (ffprobe length, `-t`, no `-shortest`) and watched (killed by PID past 60 s or
  3× the silent file): an unbounded `apad` filled the disk and memory on CT110.

## [0.20.0] — 2026-11-29 — Hardening: polish

Stage 12 Part C (spec 12): C1, C2, C4 and the rename guard.

### Changed
- **Vital-sign trend charts show once they have a reading** (C1): a chart without readings isn't drawn, and a
  patient with none at all has no trends section (was a wall of "No readings recorded").
- **No queue name is cut** (C2): the queue and appointment lists keep the table from 1280 px; below that each visit
  is a stacked row (at 768–1279 px the fixed columns left the name and reason ~0–120 px), and names wrap.
- **Consent choices don't look chosen before anyone chooses** (C4): right after **Check the code** the pointer
  rests on "Share recent records only", whose hover fill (`#f3eadb`) was nearly the selected tint (`#f2e7e4`). Hover
  now only darkens the border; a choice made is outlined and says **Selected**.
- `seed-demo-history.mjs --rename` refuses without `--force` (names are final).

## [0.19.0] — 2026-11-27 — Practice history without gaps

Stage 12 Part C (spec 12): C-1, C-2.

### Added
- **No history gap** (C-1): `planFill` (`scripts/lib/demo-history.mjs`) tops closed clinic days up to a
  history-like volume with the history's own generator: the weekday target (with the monsoon uplift; a Sunday
  morning ~15), returning history patients with their chronic problems, ~a quarter new patients (MRNs from the
  counter, names dealt to avoid everyone registered), ~8% no-shows, the one-doctor schedule, diagnoses and
  payments; no follow-up proposals. Deterministic per date; a day that already has history is left alone, so a
  second run adds nothing. `seed-demo-history.mjs --fill-to <date> [--from <date>] [--dry-run]` filled 21–26 Nov
  once (143 visits, 38 patients, SWC-0571–0608); **the nightly job tops up each day it closes** (step 1b).

### Fixed
- **`/practice?range=7`** loads without a redirect (C-2): it answered 307 to `?range=%227%22`. The range is a
  number in the address now and written back unquoted; an old quoted link redirects once to the plain one.

## [0.18.0] — 2026-11-27 — Hardening: speed

Stage 12 Part B — speed (spec 12).

### Changed
- **The patient page polls today's visits only while it matters** (B1): every 15 s while this patient's visit is
  waiting for vitals, ready, with the doctor, sent out or at checkout; otherwise it is fetched once. It refetches
  when the tab regains focus and never polls in the background. The queue's own 15 s refresh is unchanged.
- **Practice's headline tiles appear as their data arrives** (B2): follow-ups and no-shows no longer wait for the
  visits searches; visits, waits and consults come together, new patients once "seen before" is in.
- **No header flicker while a page loads** (B3): the root route reads the session from the cookie (and the clinic's
  name line, cached) on the server once per full page load and seeds the first render, so the server's HTML already
  has the right menu, the name and Sign out, the demo badge and **Show me**. A signed-in page load no longer sends
  `GET /api/session`. The Counter screen item no longer appears after load.

### Fixed
- **Show me** now appears right after signing in with the form (the sign-in answer carries the demo flag).
- The demo clock badge keeps its spaces ("Clinic clock · 11:00 am · demo").
- **Pages are never cached**: every server-rendered page (and server-function answer) is sent
  `Cache-Control: private, no-store` with `Vary: Cookie` — they carry the signed-in person's session since B3.
  Before, pages had no `Cache-Control` at all. Static files keep their own caching.

## [0.17.1] — 2026-11-27 — Nightly restore and rename comparison fix

### Fixed
- **`seed-demo-history.mjs --rename` is idempotent**: after the real rename its dry run still listed 192 patients
  "renamed" to the same name, because it compared JSON strings and HAPI returns a HumanName's keys in its own order
  (`use, text, family, given`). Comparisons now use `scripts/lib/fhir-compare.mjs` (sorted keys, empty values
  dropped as HAPI does). The dry run now says 0.
- **The nightly job's story restore** used a comparison that dropped `text` at every depth, so an address edited in
  the app (the cast's address is `Address.text`) or a changed `name.text` was never put back. It now drops `meta`
  and the narrative only at a resource's top level. Same fix in `lib/network-cast.mjs`.

## [0.17.0] — 2026-11-27 — Hardening: correctness and the register

### Added
- **Help videos: scripted recorder** (spec 11). `scripts/video/` records the key help flows as short silent videos
  from the local dev server at real app speed: `record.mjs` (one headless Chromium over CDP, `Page.startScreencast`,
  a drawn cursor before each real click, typing one character at a time, ffmpeg to 1920×1080 / 30 fps MP4 with a
  0.3 s fade), `flows.mjs` (nine videos as data, with the voice-over lines), an `.srt` and `.cues.json` per video
  for the voice-over, and a poster PNG. `prepare.mjs` readies the shared tenant and checks preconditions;
  `cleanup.mjs` removes what a run wrote, by exact id from its manifest. Node built-ins only; no app code changed.
- **Every patient gets an MRN** (spec 12 A1, D-051): a patient created in the app gets the next `SWC-NNNN`,
  assigned by the proxy from one counter resource (`Basic`, advanced with `If-Match` and retried on a conflict, so
  two registrations in the same second get different numbers; SWC-0900–0999 stay the story's). Nobody writes the
  counter through the proxy. `scripts/backfill-mrn.mjs [--dry-run]` gives an MRN to any register patient without
  one (none on the tenant today; Claudio Ponti is left alone unless `--include-claudio`). The recorder's cleanup
  requires an MRN again.
- **Consent shows differences before linking** (spec 12 A2, D-052): the found card compares the registered name,
  birth year and sex with the record, side by side and highlighted; confirming despite a difference needs **I've
  checked it's the same person**. After the right code, each detail copying would change shows registered here →
  in the record (name, date of birth and sex copied by default; the clinic's phone and address kept). A copied name
  refreshes the avatar, the register and the token's initials at once.
- **Realistic names** (spec 12 A3): seven communities (Tamil with initials; Kerala Hindu, Christian, Muslim;
  Pondicherry Tamil Christian, French-Tamil, Muslim), 60+ first names per sex each with their own surnames;
  everyone has a surname or initials, no duplicate full names, no first name more than 4 times
  (`scripts/lib/demo-names.mjs`). `seed-demo-history.mjs --rename [--dry-run]` renames the history patients
  already on the server (name and email only, `If-Match`).
- **The slip** (spec 12 A4): each pattern in plain words beside it — **1-0-1 (morning and night · after food)** —
  and the doctor's qualifications and Reg. No. under the signature. (The signature still covers the unexplained
  line, so slips signed before stay valid.)
- **"Show me"** (spec 12 A7), demo mode only: a header button opening a side panel (full height on phones) with the
  page's video(s), their captions on by default, the page's tour steps and **Open the full tour**. Web encodes in
  `public/videos/` (1280×720, ~0.3–0.7 MB, WebP posters, WebVTT captions) by `scripts/video/web.mjs`; nothing is
  fetched until the panel opens.

### Changed
- **The register** (spec 12 A6): Patient (photo, name, MRN underneath) · Sex · age · Mobile · Last visit, for both
  roles; the desk also sees **Follow-up due** (from the Follow-up calls list's own search). Last visit is one
  Encounter search per page shown. On phones: name, sex · age, last visit.
- **Records from other facilities** (spec 12 A5): Synthea's social and administrative entries (employment,
  education, housing, transport, military, criminal record, social contact, risk activity, "Medication review
  due") aren't listed under Conditions; a medicine held as a reference is resolved in the same search
  (`_include`), or its row left out; one date format ("resolved 11 Sept 2025"); on the doctor's page the panel sits
  just under the visit header.
- Help and tour: the register's columns, the MRN, the consent differences, the slip, **Show me**; tour step 7 uses
  **Show the patient's phone**.

## [0.16.0] — 2026-11-27 — Ready for judges

Stage 12 — hardening for judging (spec 12). Part 0: what every judge sees first.

### Added
- **Demo clinic clock** (D-048). With the new server env `DEMO_CLOCK_START` (e.g. `11:00`), each sign-in starts a
  clinic clock at that time on today's clinic date (IST), running at real speed; the anchor (real sign-in instant +
  clinic start) travels in the signed session cookie and `GET /api/session` returns it. One `clinicNow()` (browser:
  `src/lib/clinic-time.ts`; server: `sessionClinicNow(session)`) now drives the queue header, waits and "minutes
  ago", check-in / vitals / call-in / finish times, prescription signing and the slip, consent periods and the OTP
  expiry, AuditEvent `recorded`, booking ("today" and the slots left), follow-ups overdue and Practice's periods.
  Session expiry, token expiry and caches stay on real time. A quiet header badge, **Clinic clock · 11:32 am ·
  demo**, shows on both roles only in demo-clock sessions. Unset, the clock is real time, exactly as before.
- **The nightly job**, `scripts/nightly.mjs` (D-049, D-050): closes yesterday and any open day up to 7 days back
  (never arrived → no-show; arrived/ready/with the doctor/sent out → finished at the close of its session and
  fulfilled; at checkout → fulfilled with the Invoice the desk's checkout writes), so those days become Practice
  history; frees the demo ABHAs (every local patient holding one, except `SWC-0901/0902`: consents ended now,
  `Patient.link` and the ABHA removed, the patient kept); restores the story (the cast, `SWC-0901/0902` and Claudio
  Ponti get back their seeded name, sex, birth date, mobile, address and photo, field by field with `If-Match`;
  Clarinda's consent is renewed when withdrawn or ending within 7 days); seeds today's demo morning at
  `DEMO_CLOCK_START`; writes a status line (`--status`). Idempotent, `--dry-run`, `--if-needed` for the hourly
  retry. Logs to `~/phoenix-nightly/`. Installed by the Operator (crontab in operations.md).
- **One ABHA, one patient** (D-050): saving a patient with an ABHA another patient holds is refused — the form asks
  once (`Patient?identifier=<ABHA system>|<value>`) and shows "Already registered: Eliseo Nader · SWC-0612 — open";
  the proxy checks every Patient write again, by the ABHA's address and its number (422).
- **"Try the health network yourself"** in the help and the tour: the seven free demo ABHAs, each with sex, birth
  year and whether it has records marked sensitive (`shalanda.treutel@sbx` shows them left out best). The tour says
  to open Eliseo if he is already registered. Help Markdown gains a box (`> ` lines).
- `seed-clinic.mjs --dry-run` and `--hours-only`.

### Changed
- **Sunday mornings open** (09:00–13:00) in the seeded hours and the Settings default, so a seeded Sunday's demo
  clock, slots and walk-ins agree; written to the tenant's Location.
- `seed-demo-day.mjs`'s plan and seeding moved to `scripts/lib/demo-day.mjs` (shared with the nightly job; the
  script behaves as before). The cast's Patient builder moved to `lib/demo-cast.mjs` and the local network cast
  (Clarinda, Ezekiel) to `lib/network-cast.mjs`, so the nightly restores them with the seeds' own code.

## [0.15.0] — 2026-11-24 — Consent network

Stage 10 — records from other facilities, only with the patient's consent (spec 10): the simulated network, the
seed, server enforcement and the register (Part 1); ABHA, demo OTP and the consent screen (Part 2); the doctor's
shared panel, withdrawal, expiry and audit (Part 3).

### Added
- **A simulated health network** (D-045). The challenge's 10 Synthea patients stand for records held at another
  facility in India's health network (ABDM), "Synthea General Hospital"; Swasthya keeps its own records. The
  network's index is `src/data/network.json` (no secrets; demo ABHA addresses `firstname.lastname@sbx`, numbers
  `91-0000-…`) and is never sent to the browser. **`POST /api/network/discover`** (both roles): an ABHA address or
  number → the network patient's minimal profile (given-name initial + family name, birth year, sex, counts of
  visits, conditions, medicines, labs, immunizations and allergies, years of the first and latest visit), read in
  one server batch, or 404 "No records found for this ABHA". Never answers in under 300 ms; every call writes an
  `AuditEvent` (subtype `discover`, the role as agent).
- **`scripts/seed-network-cast.mjs`** (spec 10 B): local Swasthya records for Clarinda O'Connell (`SWC-0901`, linked
  to her Synthea record, with a seeded active Consent: conditions, medicines, labs, 30 days, sensitive records left
  out) and Ezekiel Walter (`SWC-0902`, not linked); Claudio Maria Ponti gets `managingOrganization` = Swasthya.
  Idempotent, `--dry-run`, reads Synthea records and never writes them. `seed-demo-day.mjs` books the local records.
- **Search the register by mobile**: all 10 digits (an exact server search), or the last 4 or more.

- **ABHA on the patient form** (Part 2): optional **ABHA address or number** (demo `name@sbx` or `91-0000-…`; a
  real-looking `@abdm` is refused with "Demo: use name@sbx"), stored as an identifier
  `https://phoenix-clinic.lovable.app/id/abha-demo`; and an optional **Address** line.
- **Look for records at other facilities** (patient page, for a patient with an ABHA): the found card (initial,
  birth year, sex, counts, years), **Confirm it's the patient** / **Not this person** (logged).
- **Demo OTP**: a 6-digit code shown only on the patient view — "Patient's phone (demo — no SMS is sent)" on the
  counter screen, or the same-screen view — never on the staff screen; 5 minutes, 3 tries, then start again.
- **The consent screen** (spec 10 E): on the counter (or the same-screen view) with the staff copy on the desk —
  **Share all my records**, **Share recent records only** (12 months), **Share my details only**, **Don't share**,
  and **Choose in detail…** (details to copy, record types, leave out sensitive records, from, for how long, who
  agrees — the patient or someone for them). **Patient agreed** writes one transaction: `Consent`, a `RelatedPerson`
  for a guardian, `Patient.link` (`seealso`), the ticked details (the local address stays), an AuditEvent.
  **Patient declined** writes only an AuditEvent.
- **From other facilities** for the doctor (Part 3): the consented records only — types, period, sensitive left
  out — each with the facility and date, "Shared by the patient · for treatment · until …", separate from
  Swasthya's record ("Not part of Swasthya's record. Copy anything you rely on into your note."). Served by
  `GET /api/shared/<id>`, which re-checks the Consent every call; one request and one AuditEvent per opening.
- **Withdraw sharing** (desk or doctor) and expiry: "Sharing ended on … — ask the patient to share again", with
  **Ask to share again** (no new code for a linked patient).
- Help: "Link an ABHA and ask to share records" (desk), "Records from other facilities" (doctor), privacy, and a tour
  step; the README states the working assumption (D-045–D-047).

### Changed
- **The Patients list is Swasthya's register**: only patients whose `managingOrganization` is Swasthya Clinic
  (`organization.identifier=…|swasthya-clinic`, still one search, sorted `given,_id`, paged). The Synthea patients
  are no longer listed. Patients registered in the app now get `managingOrganization` = Swasthya.

### Security
- **Records from other facilities only through consent, enforced by the proxy for both roles** (spec 10 C,
  F3 (a)). Any address, search parameter or written body that points at a network patient is refused with 403
  "Records from other facilities are shared only with the patient's consent" — the network `Patient` itself
  included, every clinical type, `_has`, transactions and batches entry by entry. Every response is filtered:
  entries of a network patient (brought in by `_include`, `_revinclude`, a code search or a batch) are dropped and
  `total` lowered; a single such record is 403. A local Patient's own `link` to the network record is allowed. The
  doctor's responses are parsed only when they mention a network patient id. Nobody writes a `Consent` through the
  proxy.
- Recent visits no longer says ABDM is "not connected"; it says other facilities' records appear in their own
  panel, only with consent.

## [0.14.1] — 2026-11-24 — Busy-day queue and desk reprints

Stage 10b — fixes (spec 10b).

### Added
- **Print latest prescription** for the front desk on the patient page (next to **Edit**, with the visit's date),
  when the patient's latest finished visit is one of the clinic's own. It opens the slip through `/api/slip`, so
  each print is recorded (AuditEvent) and every print after the first is marked "Copy · reprinted … by front desk".
  Older slips stay with the doctor. One small search (`Encounter?…&status=finished&_sort=-date&_count=1`), started
  with the page and prefetched on hover.

### Fixed
- **A busy day lost patients, visits and vitals from the queue.** HAPI counts included resources against `_count`
  and drops the rest without a `next` link: a 40-visit day with full vitals came back with no patients and fewer
  than half the visits' vitals. The day search now asks for 1000 (still one request), and a page that comes back
  full is completed with plain searches (D-044).
- **"Hydration failed" on the front desk's Queue and Appointments** (visible in DevTools). The session could arrive
  before a lazy route hydrated, so the desk's buttons rendered in the hydrating render but not on the server.
  `useRole()` now stays null until hydration is done.
- The help's **Reprints** now describes the real steps (**Print latest prescription** on the patient page).

## [0.14.0] — 2026-11-23 — Help and tour

Stage 10a — in-app help and the judges' tour (spec 10a).

### Added
- **Help** (`/help`, both roles, last in the menu bar): Getting started, A patient's visit, the role's own section
  (Front desk or Doctor) and Privacy, from `docs/help/help.md` — bundled at build time and rendered by a small
  parser for exactly the Markdown it uses (`src/lib/help.ts`; anything else fails the tests). A sticky contents
  list (a collapsible "On this page" below 1024 px), about 70 characters a line, and "Show the other role's help".
  No FHIR requests of its own.
- **? links** next to the titles of Queue, Patients, Appointments, Practice and Settings, and in the Finish visit
  and Checkout panels (those open the help in a new tab, so nothing typed is lost), each to the task that explains
  that screen.
- **Tour for judges** (`/tour`): public, `noindex`, the clinic's name and a big **Sign in**; linked from the sign-in
  page ("New here? Take the 10-minute tour →", demo mode only) and the README.

### Fixed
- **Follow-up calls showed some patients with no MRN and a "?" avatar.** HAPI counts included Patients against
  `_count` and drops what doesn't fit, with no `next` link (58 follow-ups + 42 of 47 patients = 100). The search
  now asks for 500, and any patient still missing is fetched by id. Initials fall back to `name.text`.
- **One row per patient in Follow-up calls**: a patient with several open follow-ups shows once ("2 follow-ups:
  Sugar review, BP review"). **Book** books the newest request and closes the older ones as superseded
  (`cancelled`, "Superseded by a later follow-up" — neither kept nor missed on the dashboard); **No answer** and
  **Declined** apply to all of them. Several follow-ups save in one transaction.
- The patients list no longer fades its rows in on load.
- The help text now names every button as the app does (checked screen by screen in the browser).

### Changed
- **Counter screen privacy** (spec 10a, Task F): the first time a device opens **Counter screen**, a notice says
  where it goes — "Place this screen on the desk, facing the patient you're serving — not in the waiting room. It
  shows one patient's details." — with **Open counter screen** and **Cancel**; the window opens only after
  acknowledging, which is remembered per device. The counter's idle screen adds "For the patient at the desk" under
  the clinic name. security.md: the counter is for one patient at the desk, never a waiting-room display (DPDP Act
  2023, medical confidentiality).

## [0.13.0] — 2026-11-23 — Feedback round 1

Stage 9c — feedback round 1 (spec 09c).

### Added
- **Follow-up calls for the front desk** (D-039): on Appointments the desk's "To book" becomes **Follow-up calls** —
  each row the patient (name, MRN), the doctor's reason, the window ("was due by 18 Nov" / "due 25–29 Nov"), the
  full mobile number ("No mobile on record" when absent) and **Book · No answer · Declined**. Overdue first (longest
  overdue first), then due within 14 days; more than 60 days overdue behind "Show older (n)", due more than 14
  days ahead behind "Later (n)". No answer adds "23 Nov 2:10 pm · No answer · front desk" to the follow-up and the
  row shows "Tried 23 Nov, no answer"; Declined (after a confirm) cancels it with the reason "Patient declined
  follow-up". One PUT each, no refetch.
- **Declined on the practice dashboard**: its own outcome in the follow-ups bar and table, and in the base of the
  "Follow-ups kept" rate (so recording declines can't raise it).
- **Demo mobiles** (D-041): the cast and about half the history patients have mobiles in the 5-series
  (`+91 50000 0xxxx`), which reaches no real person; `seed-demo-history.mjs --add-mobiles` adds them to an
  already-seeded tenant.
- **Search by name or MRN** on the patients list: `SWC-0412`, `swc412` and `SWC-412` find the MRN.

### Changed
- **One menu bar**: every destination as icon + label — Queue · Patients · Appointments · Practice (doctor) ·
  Counter screen · Settings (doctor); the settings gear and counter-screen icon moved into it. Below 1024 px the
  same items behind a **Menu** button.
- **Book on an overdue follow-up** offers the next 14 open days from today and books the follow-up itself (it
  counts as kept when the patient comes); the dialog says when it was due.
- **The doctor's "To book" starts collapsed** to "Follow-ups to book: 13 overdue, 17 due soon", so the day's
  appointments come first; open/closed remembered per device. It also gets "Later (n)".
- **Patients list columns**: Patient · MRN · Gender (plain text) · Date of birth with age ("about 1967 · ~59 y").
  No Edit button or chevron: the whole row opens the patient (a real link — keyboard, middle-click, hover
  prefetch). The subtitle is the register's count ("473 patients").
- **Patient page**: the header shows the MRN where it showed the FHIR id, and a pencil **Edit** (both roles) opens
  the edit dialog, titled "Edit Abdul Rahman".
- **No internal identifiers on clinic screens**: request lines (`GET/PUT/POST …`) removed from the patient,
  booking and follow-up dialogs, "Observations · vital signs" and the FHIR id on the not-found page gone; server
  messages shown on screen drop HAPI codes, record references and ids. LOINC captions on the vital charts stay.
- Editing a patient no longer re-checks an unchanged stored mobile (so a demo number never blocks another change);
  a new or changed number must still start with 6–9.

### Fixed
- **"Load more" repeated patients** (D-040): HAPI pages the list by `_offset`, re-running the search each page, and
  without `_sort` the order changed between runs — 473 rows held 395 patients (78 repeated, 78 never shown). Now
  `_sort=given,_id`, `_total=accurate`, paging only through `next`, `no-cache` only on a first page within a minute
  of a save, deduped by id, and the button goes when there is no `next` link or all are shown.
- `fhir-proxy.test.ts` passes without `.env.local` (its own-error test sets fake FHIR settings).

## [0.12.1] — 2026-11-22 — Compressed FHIR responses

### Changed
- **FHIR responses are compressed on the way to the browser** (D-038): the proxy now sends FHIR JSON as
  `application/json` (same body), which the host's edge gzips; `application/fhir+json` went out uncompressed.
  Expected on the 30-day practice view: ≈ 3.4 MB → ≈ 260 KB transferred. The route itself never compresses (the
  host forbids it); upstream, the server still fetches gzip from HAPI and decodes it before tenant scrubbing.

## [0.12.0] — 2026-11-22 — Practice dashboard

Stage 9 — the practice dashboard (spec 09).

### Added
- **Practice dashboard** (`/practice`, doctor only; nav **Practice** after Appointments): Last 7 / 30 (default) /
  90 days, each compared with the period of the same length before it; clinic days only, today left to the queue.
  Six tiles — Visits, New patients (% of visits), Median wait (arrived → called in), Median consult, No-show rate,
  Follow-ups kept — each with ▲/▼ coloured by better/worse and "based on N". Five sections, each with a takeaway
  written from the data and **Show as table**: visits per day (new vs returning, Saturdays marked, closed days
  absent), when the clinic is busiest (weekday × hour arrivals over open hours), waiting time (daily median and 90th
  percentile, 30-minute line), what you treated most (top 10 diagnoses with change), follow-ups (kept · missed ·
  overdue · still due, with the overdue patients linked so the desk can call them). Each section has its own
  loading, empty and error state. The front desk gets no nav item, is sent to the queue and sends none of its
  searches.
- **Money by the payment setting** (D-023): Off — no money section, one footer line; Mark as paid only — visits
  marked paid and unpaid per day, no amounts; Record amounts — collections per day, total, per visit, Cash vs UPI,
  waived visits; "Amounts recorded from …" when the setting changed in the period. Switching the setting changes
  the page without a reload.
- **Analytics on the operational server** (D-036): 8 searches for the 30-day view, counted in the browser, cached
  5 minutes. Visits come from `Encounter?appointment.date=…` (anchored on the Appointment's date); no-shows are one
  batch of `_summary=count` searches; new vs returning uses `Patient?_has:Appointment:patient:date=lt…`.
- **`scripts/seed-demo-history.mjs`** (D-037): 60 clinic days of past visits tagged `demo-history` — ~450
  generated Swasthya patients (`SWC-0111` on) and past visits for six of the cast, finished Encounters with
  status times, diagnoses (27 SNOMED codes checked active), Invoices, follow-ups kept / missed / never booked,
  no-shows. `--dry-run`, `--clear [--dry-run]` (only the `demo-history` tag).

### Changed
- **"To book" (Appointments page)** lists follow-ups due within the next 14 days or overdue by up to 14 days,
  soonest window first, each overdue one marked; older overdue ones sit behind **Show older (n)**. Follow-ups due
  later than 14 days aren't listed yet. The practice dashboard keeps the full overdue list. Same one search.

### Security
- **The tenant segment no longer leaves the server.** HAPI names the bare tenant in its error text
  (`Unknown search parameter … in tenant "<id>"`), which the base-URL rewrite missed, so a 400 could show it on
  screen. The proxy now replaces it with `[tenant]` in every response body, `Location`/`Content-Location` and its
  upstream-error log line; the operator scripts' `scrub()` (`<tenant>`) covers it too and every script failure line
  goes through it. Only non-generic path segments of 8+ characters are replaced.

### Found
- On this HAPI server a search with `_revinclude` that needs **more than one page sends its first page without the
  included resources** — the dashboard would have silently lost a page of visits; the queue's one-day search fits
  one page and is not affected (fhir-api.md §2).
- HAPI answered 204 to batch DELETEs that had not happened (722 of 7,767 on one run); `--clear` re-checks with
  `Cache-Control: no-cache` and repeats until the tag is gone.

## [0.11.1] — 2026-11-21 — One sign-in form

### Changed
- **One sign-in form** (spec 08b): `/login` shows a single "Sign in" card — Username, Password, Sign in — under the
  clinic's name and tagline, instead of one card per person. The account decides the role: `anu` → Dr. Anu
  Darshini (doctor), `sheikh` → Mr. Sheikh Rahman (front desk); usernames are trimmed and case-insensitive.
  The inputs carry `autocomplete="username"` / `"current-password"`, so password managers work.
- `POST /api/session` takes `{ username, password }` (no `role`). An unknown username and a wrong password get the
  same answer after the same 500 ms — 401 "Wrong username or password" — and do the same SHA-256 digest work.
- Demo mode (`DEMO_SHOW_PASSWORDS=true`): a small "Demo accounts" box below the form lists both accounts with
  username / password and a **Use** button that fills the form and focuses Sign in (it doesn't submit).
  `GET /api/login-info` returns `demoAccounts` instead of `demoPasswords`.

## [0.11.0] — 2026-11-21 — Sign-in, roles and signed prescriptions

Stage 8 — login, roles the server enforces, signed prescriptions (spec 08 Parts 1–3; D1–D3 pulled into Part 1).

### Added
- **Signed prescriptions** (08 E, D-034): right after Finish visit the doctor's session signs the prescription —
  the server computes HMAC-SHA-256 (`SIGNING_SECRET`) over the slip's clinical content and writes a FHIR
  **Provenance** `rx-<code>` (targets: the Encounter, diagnoses, medicines, note, investigations; an ASTM Author's
  Signature). The slip prints the signature image, "Digitally signed by Dr. Anu Darshini, <when>" and
  "Verify: phoenix-clinic.lovable.app/verify · RX-XXXXX-XXXXX" **only while nothing has changed since**; otherwise
  "Not signed" or "Changed after signing — re-sign required" and the blank line for a wet signature. Signing never
  blocks finishing ("Not signed — tap to retry"); **Sign prescription** on the doctor's print page and in Today's
  note re-signs (a new Provenance; the old one stays).
- **Signature image** (08 F, D-035): Settings → Signature (doctor only) — upload, Replace, Remove, "Last changed";
  re-encoded in the browser as a transparent PNG ≤ 600 × 200, ≤ 100 KB, stored as a **restricted** Binary
  (`meta.security` R) the server never gives the front desk. `seed-clinic.mjs --signature` seeds the demo one.
- **Slip openings recorded** (08 D4): every opening of the print page writes an AuditEvent (DICOM Export, by role);
  from the second on the slip prints "Copy · reprinted 21 Nov 4:12 pm by front desk".
- **Public verification** (08 G): `/verify` (no sign-in, noindex) — type the code (any case, with or without
  dashes): "✓ Valid prescription · issued … by Dr. Anu Darshini, Swasthya Clinic · patient F.B. · 3 medicines",
  "✗ … changed after it was signed. Ask the clinic.", or "No prescription with this code." Nothing clinical is
  shown; every answer comes after at least 300 ms.
- **Sign in** (08 A): `/login` with one card per person — Dr. Anu Darshini (doctor) and Mr. Sheikh Rahman (front
  desk) — under the clinic's name and letterhead line; with `DEMO_SHOW_PASSWORDS=true` a turmeric "Demo clinic"
  banner and each card's password, so judges can try both roles. `POST /api/session` compares SHA-256 digests in
  constant time; a wrong password waits 500 ms and says only "Wrong password". The session is a signed
  `phoenix_session` cookie (HMAC-SHA-256, 12 h, `HttpOnly; Secure; SameSite=Lax`). Signed out → `/login?next=…`,
  back to the same page after signing in. `/counter` stays public.
- **The slip comes from the server** (08 D1–D3): `GET /api/slip/<encounterId>` builds the visit record with the
  server's token and returns only what the slip shows; the print page, the checkout summary and the counter's
  prescription mode use it. The front desk can open the patient's latest finished visit (a reprint, whatever its
  date); an older one says "Older prescriptions are available from the doctor — book an appointment."

### Changed
- **The role comes from the session, not the device** (D-011 superseded): the role switcher is gone; the shell
  shows who is signed in and **Sign out**. One small `GET /api/session` per page load.
- **Settings are the doctor's**: the gear shows for the doctor only; `/settings` sends the front desk to the queue.
- **The front desk's patient page** shows the header, today's vitals and the charts — no reminders, problems,
  medicines, labs, recent visits, notes, allergies or smoking line — in one column, and sends none of those
  searches (hover prefetch too).
- Vitals and latest-height searches add `category=vital-signs` (no change in results: all 682 vitals on the tenant
  carry it).

### Security
- **The proxy enforces the roles** (08 B, D-032, D-033): 401 without a session; 403 for a POST/PUT/DELETE whose
  `Origin` isn't the site's own; 405 for any top-level DELETE; 403 for `_history` and for any Provenance or
  AuditEvent write. The front desk's allow-list: Patient, Appointment, Encounter, Invoice (read/write); the
  clinic's records (read); vital-sign Observations only; images by id, stored only beside their Patient — no
  `_has`, chained searches, `_filter` or includes of other types. Transactions and batches are checked entry by
  entry (DELETE only `Binary/<id>`) and refused whole, naming the first failing entry. The desk's responses are
  filtered (types it can't read, non-vital Observations), `total` adjusted when present.
- **Fails closed**: without `SESSION_SECRET` or a password, the login page says sign-in isn't configured and the
  proxy answers 503.
- The front desk may only **create** an image beside its patient and delete only that patient's current photo
  (checked against the stored Patient) — never the payment QR or the signature.
- Every `Binary/<id>` is read as FHIR JSON first: a restricted one is 403 for the front desk (raw, JSON or inside a
  Bundle); the doctor gets it with `Cache-Control: private, no-store`.
- Closes security.md's "No authentication", "Open proxy" and "Settings without authentication" gaps; new rows for
  shared demo passwords, no per-user accounts, no login rate limit across Workers isolates, no MFA, no per-session
  revocation.

## [0.10.1] — 2026-11-21 — Fixes

### Fixed
- **`seed-demo-day.mjs --clear` deleted another day's visits** (7b-1). It found Encounters with
  `Encounter?date=…`, which on Encounter matches period *overlap*; an unfinished Encounter (no `period.end`) overlaps
  every later day, so clearing 25 Nov also deleted six of 20 Nov's Encounters. It now starts from the day's
  Appointments and reaches Encounters only through `Encounter?appointment=`, and refuses (deleting nothing) if it
  reaches anything that isn't that day's — an Appointment dated another day that isn't a follow-up booked by one of
  the day's visits, a follow-up already checked in, or an Encounter not made from one of the day's Appointments.
  New `--dry-run` lists what it would delete with each resource's date. Planner in `scripts/lib/demo-day-clear.mjs`,
  tested against a fake server with HAPI's overlap semantics (`scripts/**/*.test.mjs` now run in `bun run test`).
- **Slip and counter printed a medicine's duration twice** (7b-2), e.g. "1-0-0 · 30 days · 30 days", when the dosage
  text already held the days and `dispenseRequest.expectedSupplyDuration` was set too. `medicineLine` appends the
  days only when the text doesn't already state a duration (a number of days/weeks/months, or "continue"); the
  counter now uses the same function. No app flow writes both: Stage 4–5 kept the days only in the supply duration,
  Stage 6+ only in the text. The doubled records were R. Karthikeyan's on the 25 Nov demo day, written by the
  Stage 7 verification scratch script (demo-tagged, no requester) and cleared since.
- **An arrived visit with no Encounter looked like an ordinary "Check in"** (7b-3). In the lanes (Waiting for
  vitals, red card border) and in the list (tinted row) it now shows a small red "Visit record missing" line above a
  normal **Check in again** button (which, as before, creates just the Encounter), so bad data is visible rather
  than hidden. `visitRecordMissing` in `visits.ts`.

## [0.10.0] — 2026-11-20 — Front desk and the patient-facing screen

Stage 7 — front desk and patient-facing, Parts 1–4 (spec 07 A, B, D, H; F, C, D banner; E; G).

### Added
- **Swimlanes for the front desk** (07 A): Booked · Waiting for vitals · Ready for doctor · With doctor · Sent out ·
  Checkout · Done, with counts in the lane headers and one summary line ("Total waiting 6 · Average wait 34 min · 1
  sent out"). Each card shows photo, "14 · FB", name, age/sex and minutes in this stage (the recall countdown when
  sent out) and one button for the desk's next step (Check in · Record vitals · Checkout); rarer actions sit in a
  More menu. A due recall moves to the top of Ready for doctor with "Recall now". Done is collapsed. All seven lanes
  fit at 1280 px; 1024–1279 px the strip scrolls sideways; below 1024 px lanes stack, Waiting for vitals and
  Checkout open. "Lanes · List" toggle, remembered per device. The doctor keeps the list. Same single queue request.
- **Show to patient** (07 B): a large-type view the patient can read — their details as they will print (enrolment;
  the mobile only while the desk is on that field), what to pay (the amount only in "Record amounts" mode), and how
  to take the medicines, the tests to do and the next visit (prescription). Never the diagnosis, notes or vitals.
  Buttons on the registration and edit form, the checkout panel and the slip. On one screen it opens full-screen
  (Back or Esc closes); it returns to a Welcome screen after 60 s.
- **Counter screen** (07 B3): `/counter` for a second monitor, opened from the shell (monitor icon). When it is open,
  Show to patient goes there, the enrolment view follows the form as the desk types, and the shell shows "Counter
  screen connected" with Clear. Staff windows talk to it over `BroadcastChannel`; it makes no FHIR requests and
  nothing travels in URLs.
- **Clinic letterhead** in Settings (07 D1): name, short name, tagline, address, phone, email, website and up to four
  social links (https only), the doctor's qualifications in order and registration number. Saved in one transaction.
- **Opening hours** in Settings (07 D2): per weekday closed or up to two sessions (15-minute steps) and an "Also
  closed" line. Booking and the follow-up picker offer slots only within them; a follow-up window that falls only on
  closed days widens to the next open day.
- **Payment QR** (07 C): Settings → Payment QR, upload / replace / remove. Shown at checkout (small, with "QR last
  changed 20 Nov, 4:10 pm") and large in the patient view's checkout mode, whatever the payment setting. The demo
  QR is a non-decodable placeholder stamped DEMO ("not a real payee").
- **Letterhead banner** (07 D): an optional wide image printed instead of the text letterhead (≤ 30 mm tall); the
  links footer and signature line stay.
- **Patient photo with consent** (07 E): "Add photo" on the registration and edit form — a live camera preview with
  Capture / Retake, or a file (phones open the camera); a required box "The patient agreed to a photo, for
  identification at this clinic only." The photo is cropped square (WebP 480 px) and saved with the patient in one
  transaction; the camera stops as soon as the dialog closes. No camera → nothing breaks.
- **Dictating medicines** (07 G, level 2): a mic on Finish visit's Medicines. "Amlodipine 5 mg, one zero zero, after
  food, thirty days. Next. Paracetamol 650 SOS for three days." becomes two rows from the catalogue, with anything not
  said taken from the catalogue's default. Patterns in words or digits, once/twice/thrice/four times a day, at night,
  every N hours, SOS, weekly, once; food; eye/ear/nose site; days, weeks, a month, continue; half and one and a half.
  Rows arrive as drafts ("Dictated — check", dashed turmeric) showing what was heard and any words not understood;
  each must be confirmed (✓) or deleted before Finish visit is enabled. Nothing dictated is saved unconfirmed.
- **One safe image path** (07 F): every image is decoded in the browser and re-encoded on a canvas (QR → PNG ≤ 600 px,
  banner → WebP ≤ 1600 × 400), which strips EXIF; only PNG, JPEG and WebP (checked by their bytes), ≤ 5 MB in, ≤ 300 KB
  out; never SVG. Stored as FHIR `Binary` and served raw through the proxy.
- **The slip's letterhead** (07 D3): clinic name, tagline, doctor with qualifications, Reg. No., address, hours in one
  line; a links footer (website · email · social, as text); a blank "Doctor's signature" line.

### Changed
- The clinic is called by its Organization name everywhere: the shell (short name on phones), tab titles ("Queue ·
  Swasthya Clinic"), the slip, the counter's Welcome screen, and the references new visits carry.
- One clinic-profile request (Organization, Dr. Anu, the front desk, the OPD Location) replaces the Organization-only
  settings request; the clinic references for writes come from it. The shell loads it once per session (cached
  10 min), so booking reads the hours without a request.
- Disabled buttons look disabled (reduced contrast, not-allowed cursor) app-wide; a short reason sits beside disabled
  primary actions ("No changes to save", "Choose a day and time to book", "Reload to save").
- The medicines helper example now matches the catalogue's own default (Metformin 500 mg tablet · 1-0-1 · after food
  · 30 days).
- The slip leaves out Diagnosis and ℞ when there is nothing in them.
- `seed-clinic.mjs` also sets the demo letterhead and opening hours (idempotent; re-running restores them);
  `--payment-qr` uploads the demo QR.

### Security
- The proxy serves `GET Binary/<id>` as raw bytes only for PNG, JPEG and WebP (anything else: 415), with
  `X-Content-Type-Options: nosniff` and a private, immutable cache.

## [0.9.0] — 2026-11-20 — Prescribing

### Added
- **Medicine search** in Finish visit (spec 06 A): type two letters ("amlo", "650", "moxi") to pick from 110 common
  OPD medicines by generic name, with their category; picking fills the dose. Anything else typed is kept as written.
- **Structured dosage** (06 B): amount + unit, How often (pattern 1-0-1 with ½ allowed · every 4/6/8/12 hours · SOS
  · bedtime · once a week · once), food (by mouth only), site for eye / ear / nose medicines (required), days or
  Continue. Saved as a FHIR Dosage (timing codes, SNOMED route and site, UCUM doses) with the line shown everywhere
  ("1 drop · left eye · every 6 hours · 5 days") and a plain-words patient instruction.
- **Reminders inside Finish visit** (06 D): "From this visit's reminders" at the top of the panel with actions —
  + Investigation (HbA1c, creatinine/eGFR, NS1, CBC, FBS, foot and fundus examination), + Note to plan, + Advice
  (avoid NSAIDs; smoking cessation). They read "Added ✓"; they never add a diagnosis or a medicine.
- **Investigations** (06 D): a searchable list of common OPD tests plus free text, saved in the same finish
  transaction as ServiceRequests (LOINC / SNOMED CT checked on tx.fhir.org); printed on the slip between Diagnosis
  and ℞, and listed in Today's note.
- **Send out and recall** (06 E): the doctor sends a patient out (nebulisation, observation after an injection, a
  test, dilation drops, other) with a recall time; the queue shows **Sent out** with a countdown, then **Recall
  now** at the top; Call next takes due recalls first; Total waiting counts them ("N sent out"). The patient page
  shows "Sent out for … · recall 3:40 pm". What the doctor had typed in Finish visit is kept meanwhile.
- **Token with initials** on staff screens: "14 · FB" (06 F). The slip keeps the token and full name.
- Under Recent visits: records from other facilities would arrive through **ABHA consent (ABDM)** — not connected
  in this demo. architecture.md §7 describes Phoenix as a future ABDM HIP and HIU.

### Changed
- No grey example values inside Finish visit inputs (06 C); one helper line above the medicines instead.
- New medicines carry their duration in the dosage (`boundsDuration`) rather than `dispenseRequest`; older ones
  display as before.
- The visit-record batch (checkout, slip) has a seventh search, for the visit's ServiceRequests — still one request.
- `seed-demo-day.mjs --clear` also deletes investigations (ServiceRequests) on the day's visits.

### Fixed
- Tests that built "today" from the real clock failed for ten minutes after midnight IST; they now use a fixed clock.

## [0.8.0] — 2026-11-20 — The front-desk loop

### Added
- **No duplicate patients** (spec 05 A): the patient form takes an optional **mobile** (+91, 10 digits) and
  **email**, and a new patient (Book → New patient, Patients → New patient) shows up to five **possible existing
  patients** as the name, mobile or email is typed — photo, age · sex, masked mobile, last visit, **Use this
  patient**. A shared mobile or email is labelled as a hint ("may be a family member's"), never selected for you.
- **Age only**: when the date of birth isn't known, the form stores the year (`birthDate` YYYY) with an "estimated"
  flag; ages show as **~75 y** and "Born about 1951" everywhere.
- **Follow-up** in Finish visit: None · 3 days · 1 week · 2 weeks · 1 month · 3 months, and what it is for, saved in
  the same transaction as a proposed Appointment with the requested window.
- **Checkout** (front desk): a finished visit waits at **Checkout** until the desk completes it — visit summary,
  **Print prescription**, book the doctor's follow-up in its window, payment if the clinic records it — in one
  transaction. "Follow-ups to book: N" on the queue; a **To book** list on Appointments.
- **Prescription slip** (`/visit/<id>/print`): A5, black on white — clinic and doctor (Reg. No. DEMO-0001),
  patient, today's vitals, diagnosis, ℞, advice, follow-up. One FHIR batch request.
- **Settings** (gear in the top bar): payment recording **Off by default**, "Mark as paid only" or "Record amounts"
  with a default fee; in amounts mode the desk sees "Collected today ₹N".
- **Dictation** for Complaint, Findings and Plan (browser speech recognition, Indian English); hidden where the
  browser has none.
- Demo cast: two patients have `example.com` emails.

### Changed
- Finish visit no longer marks the Appointment fulfilled; checkout does. "With front desk" is now **Waiting for
  vitals**; the Done tile shows "N at checkout".
- The doctor's **Finish visit** on a queue row opens the patient page with the Finish panel (no more finishing
  without a note).
- The queue's one request also brings the follow-ups requested on today's visits. A follow-up booked at checkout
  gets its token on the day, at check-in.
- Diagnoses save SNOMED CT's preferred term as `coding.display` (all 33 codes checked on tx.fhir.org).
- `seed-demo-day.mjs --clear` deletes everything that references the day's demo visits, so a rehearsal day can
  always be reset.

### Fixed
- The patient page started the allergies search only after the patient arrived (~0.8 s later); it now starts with
  the other searches.

## [0.7.0] — 2026-11-19 — The doctor’s view

### Added
- **The doctor's view** (spec 04): opening a patient with a visit today shows a **visit header** — photo, name,
  age · sex, token, reason for visit, arrival and wait, status, and **Call in** for the doctor. Every patient page
  shows an **allergies line** ("No known allergies recorded" when none) and, when recorded, tobacco status.
- **Today vs last visit**: eight compact tiles (BP, HR, temperature in the device's unit, RR, SpO₂, weight, BMI,
  height) with today's value and flag, the last reading and date, and the change ▲/▼. "Not taken today" when absent.
- **Labs panel**: one row per test with latest value, unit, flag, date ("14 months ago" when older than six months)
  and a sparkline; HbA1c, glucose, kidney, blood count, thyroid, LDL, ALT, vitamin D first. Click a row for every value.
- **Check during this visit**: rule-based reminders R1–R9 (HbA1c due or rising, kidney function due, BP above
  target, low SpO₂, fever on an NSAID, hypoglycaemia risk on a sulfonylurea, smoker, foot and eye check), at most
  five, safety first, each with its values and links that scroll to the source record. Labelled as illustrative.
- **Finish visit**: a sticky bar for the doctor opens a panel for notes (complaint prefilled), today's diagnoses
  (search over ~30 common OPD diagnoses with SNOMED codes, free text, "suspected"; problems already on the list
  confirmed as still active) and medicines (1-0-1 dosage, days). Saved as **one FHIR transaction**: a
  DocumentReference (Outpatient Note), Conditions, MedicationRequests, the Encounter finished and the Appointment
  fulfilled. A version conflict saves nothing and keeps everything typed. A finished visit shows **Today's note**.
- **Edit vitals** at the front desk while the patient is Ready for doctor: corrections saved in one transaction
  (amended / added / entered-in-error), refused once the doctor has called the patient in.
- **Recent visits**: the last five Encounters at any facility, Swasthya Clinic in bold.

### Changed
- The patient page loads eight searches in parallel (adding labs, allergies, smoking status and recent visits);
  hovering a patient prefetches all eight. Measured against one FHIR batch: equal in production (D-021).
- Vital-sign charts are collapsed by default at phone width ("Show charts"). Medication rows show their dosage.
- Avatar initials use Mukta Malar instead of monospace.

### Removed
- The pinned visit bar at the top of the patient page (replaced by the visit header and the bottom Finish visit bar).

## [0.6.0] — 2026-11-19 — Vitals at the front desk

### Added
- **Vitals at the front desk** (spec 03): in the queue, a patient "With front desk" gets **Record vitals** (and a
  quieter, confirmed **Send without vitals** for urgent cases). The form takes BP, heart rate, temperature (°F/°C
  toggle, default °F, remembered per device), respiratory rate, SpO₂, height (prefilled from the latest), weight and
  a live BMI with its Asian category. Out-of-band values get an amber hint; hard limits and BP pairing block saving.
  A dialog on desktop, a bottom sheet at phone width; Enter moves to the next field.
- **One request per save**: the vitals and the visit's move to "Ready for doctor" go to the server as a single FHIR
  `transaction` (an Observation per vital plus the Encounter update with `If-Match`). All or nothing — a version
  conflict saves nothing and the form keeps its values.
- **Vitals line in the queue**: e.g. `BP 148/92 ▲ · HR 72 · 98.6 °F · SpO₂ 96 %`, with flags.
- **Clinic clock** beside the date on Queue and Appointments: real Asia/Kolkata time, e.g. "6:08 pm IST".
- Vital-sign charts shade the **normal band** and flag the latest value ▲/▼ in maroon; "Today" replaces the date
  for a reading taken today.

### Changed
- Vital-sign charts use **fixed clinical y-axis ranges** (widened only for an outlying reading) instead of
  auto-scaling, so a 0.1 °C change no longer looks like a crisis. BMI bands use Asian cut-offs.
- Numbers are no longer monospace: vital values use the display font; counters, ages, times and table values use
  Mukta Malar with tabular numerals. Monospace remains only for FHIR ids and LOINC codes.
- The Patients list is sorted by name (case-insensitive, initials ignored), across the pages loaded so far.
- The queue's day request also returns the Observations recorded on the day's Encounters
  (`_revinclude:iterate=Observation:encounter`); still one request.
- The clinic lookup also returns Mr. Sheikh Rahman's Practitioner (the performer of desk vitals); still one request.

### Fixed
- Vital charts that looked half-width in headless full-page screenshots: a capture artifact (Chromium lays the page
  out at 1 px wide during `captureBeyondViewport`), not an app bug — live layouts were full width throughout.

## [0.5.0] — 2026-11-19 — Demo cast and Indian names

### Added
- Documentation baseline: `docs/` (requirements, architecture, FHIR API, security, operations, decisions)
  and this changelog. Documentation upkeep is now part of every spec's definition of done.
- **Swasthya Clinic's own patients** (spec 02b): ten invented Pondicherry residents (MRN `SWC-0101`…`0110`) with
  problems, medications, labs, smoking status and 1–2 past visits with full vital signs each, seeded by
  `scripts/seed-demo-patients.mjs` (idempotent; `--clear` removes only `demo-cast`-tagged resources).
- **Indian names**: optional Initial(s) field (`G.`, `S.R.`) on the patient form; family name is now optional.
- **Patients at phone width**: below 640 px each patient is a stacked card with a full-width 44 px Edit button.

### Changed
- Patient names display `name.text` when present (e.g. "M. Maragatham"), else given + family. Saving a changed
  name writes `name.text` = initials + given + family; an unchanged name (e.g. a Synthea patient) is left as is.
- Initials avatar without a family name uses the first two letters of the given name (`MA`).
- `seed-demo-day.mjs` builds the morning from the demo cast with their visit reasons, and writes today's vital
  signs for patients past the front desk; a Synthea no-show and two earlier patients booked later remain.
  `--clear` also deletes that day's demo Observations.
- Arrived / Waiting / appointment and booking times use Mukta Malar (tabular numerals) instead of IBM Plex Mono.

## [0.4.0] — 2026-11-19 — Stage 2: the clinic runs

### Added
- **Queue is the home page** (`/`) for both roles: four tiles (Done, With front desk, With doctor, Total waiting),
  average and longest current wait, today's visits ordered by stage, role-gated actions, "Call next" for the
  doctor. Loads in one FHIR request; refreshes every 15 s; status changes are optimistic.
- **Appointments** (`/appointments`): day view, Book appointment dialog (walk-in now or a later 15-min slot),
  daily token numbers, Cancel and No-show.
- **Visit model**: Appointment + Encounter with `statusHistory`; transitions Booked → Checked in → Sent to doctor
  → With doctor → Done (+ No-show / Cancelled). Walk-ins are checked in on booking.
- **Clinic resources** seeded idempotently: Swasthya Clinic (Organization), OPD (Location), Dr. Anu Darshini and
  Mr. Sheikh Rahman (Practitioner + PractitionerRole).
- **Patient photos** (`Patient.photo`), shown on Patients, Queue and Appointments with an initials fallback.
- Role switcher now decides which actions a device shows (front desk vs doctor).
- Operator scripts: `seed-clinic.mjs`, `seed-photos.mjs`, `seed-demo-day.mjs` (+ `--clear`).

### Changed
- Patients list moved to `/patients`; FHIR id column removed.
- Numerals are lining and tabular everywhere.

## [0.3.0] — 2026-11-19 — Phoenix brand

### Added
- Phoenix identity: name, titles, kolam favicon and mark.
- Clinic shell: maroon top bar, kolam strip, navigation, Doctor / Front desk switcher (remembered per device).

### Changed
- Palette (rice-flour cream, kolam maroon, turmeric, kohl) and type (DM Serif Display, Mukta Malar); 16 px
  tables, 44 px touch targets; contrast ≥ 4.5:1 for all text pairs.
- Conditions split into **Problems** and **Social & other findings** by an explicit SNOMED allow-list of social
  and administrative codes (Prediabetes and obesity now show as problems).

### Fixed
- Save stays disabled after a version conflict until the patient is reloaded.

## [0.2.0] — 2026-11-19 — Stage 1 foundations

### Added
- "Show history" for conditions and medications (fetched only when asked).
- Edit loads a fresh copy of the patient and saves with `If-Match`; a conflict (HAPI 409, or 412) shows
  "changed elsewhere" with Reload.
- Hover / keyboard-focus prefetch of patient details.

### Changed
- Patient details show **active** conditions (`clinical-status=active`) and medications (`status=active`).
- Patient list requests only `name, gender, birthDate` (`_elements`): first page 37.2 KB → 7.8 KB.
- React Query defaults: 60 s freshness, no refetch on focus, no silent retries (removed duplicate list requests).

### Security
- Saving refuses any `SUBSETTED` (partial) Patient, so trimmed list copies can never overwrite a record.

## [0.1.0] — 2026-11-18 — Challenge weeks 1–2 (Lovable)

### Added
- Patient registry: list, search by name (server-side), create and edit with validation.
- Patient details: demographics, vital-sign charts and table, conditions, medications.
- Server-side FHIR proxy (`/api/fhir/*`) that adds the Authorization header.
