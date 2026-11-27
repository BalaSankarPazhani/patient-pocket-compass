# Spec 11 — Help videos (scripted screen recordings)

Branch `stage11-help-videos` from `github/main` (0.15.0). Written by Claudio, 25 Nov.

Bala wants short silent videos of the key help flows, **each under 30 seconds**. He adds the voice-over himself
in ElevenLabs. Build a **recorder you can re-run**, not a one-off. We record draft takes now, and the final takes
after the hardening fixes merge (Nov 28–30) with one command.

Approved for this spec:

- `ffmpeg` 7.1.5 from Debian (`apt`, trixie-security). Bala installed it on CT110 on 25 Nov. The perl/locale
  warnings in the install log are harmless; use `LANG=C.UTF-8` in your shell if they bother you.
- Debian `chromium` (already approved).

There are **no new npm packages**: use Node built-ins only (`node --experimental-websocket` on Node 20), as in
the earlier CDP scripts.

## What to build

`scripts/video/` (committed):

- **`record.mjs`** — `node --experimental-websocket scripts/video/record.mjs [flow…|all] [--out DIR]`
  - Drives one headless Chromium over CDP.
  - Records each flow with `Page.startScreencast`.
  - Writes one MP4 per flow, plus a cue file.
  - Default output folder: `~/phoenix-videos/<YYYY-MM-DD-HHMM>/`, outside the repo. **Never commit video files.**
- **`flows.mjs`** — the flows as data: an unrecorded `setup` (sign in, navigate) plus the recorded `steps`.
  Each step:
  - performs one visible action;
  - waits for its result on screen;
  - holds for at least the step's `hold`.

  Selectors go by accessible name/text, as a person would find them. No CSS class hunting.
- **`prepare.mjs`** — puts the tenant in the right state before a full run. See Data below.
- **`cleanup.mjs`** — removes what the run created that the demo-day `--clear` doesn't, by exact id from the
  run's manifest.
- A short `scripts/video/README.md`: prerequisites, the one-command run, retakes, cleanup.

### Browser and target

- Record against **`http://localhost:8080`** (`bun run dev`, with `.env.local` sourced). That is the only place
  CLAUDE.md allows `--no-sandbox`. Do not point an unsandboxed browser at the live site.
- Before recording, warm every route the flows visit (load each once, unrecorded), so first-compile delays
  never reach a take.
- Hide dev-only chrome from the frame with an injected stylesheet: the TanStack devtools trigger and anything
  else the dev build adds that the live app doesn't have. Hide nothing that belongs to the app.
- **Viewport:** 1280×720 CSS px at `deviceScaleFactor` 1.5 → **1920×1080** frames
  (`Emulation.setDeviceMetricsOverride`). Check that the queue lanes and the doctor page read well at that
  size; tell me if something wraps badly rather than changing the app.
- **Chromium flags:** `--headless=new --no-sandbox --disable-gpu --disable-crash-reporter --disable-breakpad
  --hide-scrollbars --mute-audio`, with a fresh temp `--user-data-dir`.
- **Memory (scar-tissue, CT110 took the Proxmox host down):**
  - One Chromium at a time. Check `free -m` before starting.
  - Kill it **by its exact PID** in `finally` and on SIGINT/SIGTERM.
  - After every run, confirm no `chromium` processes are left. Never use `pkill -f`.

### Making it look like a person

- **Cursor.** Inject a cursor overlay: a small arrow, `pointer-events:none`, top z-index.
  - Move it along an eased path (≈350–600 ms, distance-based) to the target's centre.
  - Then send the real click with `Input.dispatchMouseEvent` (moved/pressed/released).
  - Show a click ripple (≈300 ms).
- **Typing.** Type at ~45 ms per character, one `Input.insertText` per character, so it reads as typing.
  - Before typing, check that React's controlled inputs take the text (the value shows, and validation reacts).
  - Native date input: try typing the digits into the focused field first. If Chromium won't take them,
    set the value with the native setter plus an `input` event, after a visible click on the field.
- **Scrolling.** Smooth scrolling only (`scrollIntoView({behavior:"smooth", block:"center"})`), then wait
  until it stops.
- **No speed tricks.** Real app speed, no cuts inside a flow. Judges score perceived speed, so the videos must
  be honest. Holds are added only *after* the screen has settled.
- **Frames to video.**
  - Screencast frames arrive only on change. Save each frame with its `metadata.timestamp`, and ack every frame.
  - Build an ffmpeg concat list with per-frame durations, and duplicate the last frame for the final hold.
  - Encode `libx264 -preset veryfast -crf 18 -pix_fmt yuv420p -r 30 -movflags +faststart`, with a 0.3 s fade in
    and fade out.
  - Also write a poster PNG (the frame at the flow's key moment, marked in `flows.mjs`).
- **Length.** Each flow's finished video is **≤ 29.5 s**. If a flow can't fit at honest speed, report it with
  the real duration and what you'd cut. Don't speed it up.

### Cues for the voice-over

For each video, write `NN-name.srt` (and `NN-name.cues.json`).

- Each recorded step that has a voice line (Appendix A) becomes one subtitle entry: its start time is when the
  step begins on screen, and its end is the next step's start.
- Bala uses the SRT to drop each ElevenLabs line at the right moment. It can double as captions.
- Set each step's `hold` so that its screen time ≥ (words in its line ÷ 2.6 s). The lines are written to fit.
  If one doesn't, say which.

## The flows

Record them in this order, so each flow leaves the state the next one needs. Desk = `sheikh`, doctor = `anu`.
Sign in through the login page's **Use** buttons: the demo passwords are shown there on purpose. Never read
passwords from env. Sign-in happens in `setup` (unrecorded), except in flow 1.

| # | File | Role | Recorded steps |
|---|------|------|----------------|
| 1 | `01-desk-day.mp4` | desk | Login page → **Use** (front desk) → Sign in → the Queue lanes. **Check in** M. Maragatham (Booked). Then **Record vitals** for V. Joseph: BP 138/86, HR 96, RR 22, Temp 99.1 °F, SpO₂ 93, Weight 64. Pause on the warnings and BMI. **Save and send to doctor**, and he lands in Ready for doctor. |
| 2 | `02-follow-up-calls.mp4` | desk | **Appointments → Follow-up calls**: the list, overdue first. Hover a row's mobile number. Book one follow-up if the list offers a booking action. If it doesn't, stop on the list. |
| 3 | `03-doctor-fathima.mp4` | doctor | Queue → open **Fathima Beevi** (with doctor). Today's vitals against her last visit. Scroll to the HbA1c trend (rising). Hold on **Check during this visit** (the reminders). |
| 4 | `04-finish-visit.mp4` | doctor | On Fathima's page: **Finish visit**. Medicine: type `metf` → pick Metformin 500 mg → 1-0-1 → after food → 30 days. Accept the reminder's test (HbA1c). Follow-up in about 1 month. **Finish**, and the toast shows. |
| 5 | `05-checkout-print-verify.mp4` | desk | Queue → Checkout lane → **Checkout** Fathima → **Print prescription**. Hold on the slip: letterhead, medicines, signature, code. Then open `/verify`, type the code from the slip, **Check** → "Valid prescription…". |
| 6 | `06-practice.mp4` | doctor | **Practice**: the tiles load. Switch 7 → 30 → 90 days. Scroll the charts slowly. |
| 7a | `07a-consent-desk.mp4` | desk | Book appointment → **New patient**: Eliseo / Nader, Male, DOB 02-08-1973, address *Auroville, Tamil Nadu 605101*, ABHA `eliseo.nader@sbx` → Create → reason "New patient, joint pain and tiredness" → **Book & check in**. Open his page → **Look for records at other facilities** → **Confirm it's the patient** → **Send the code to the patient** → **Show the patient's phone** (hold on the code) → Back → type the code → **Check the code** → **Share all my records** → **Patient agreed** → "Shared by the patient… until …". |
| 7b | `07b-consent-doctor.mp4` | doctor | Open Eliseo → scroll to **From other facilities**: visits, conditions, medicines from Synthea General Hospital. **Withdraw sharing** → confirm → "Sharing ended…". |

Bala asked for seven flows. Flow 7 is split into 7a/7b because registration plus the consent round can't fit
honestly in 30 s with the doctor's view on top.

**Flow 7a reads the code off the screen.** The recorder reads the code from the patient's-phone view (the DOM
text), just as a person reads it. It must not call any API to get it. The help text still says "Counter screen";
that's a known mismatch being fixed in hardening. **Record what the app does now.**

## Data

The FHIR tenant is shared with the live app. Every rule in CLAUDE.md §5 applies.

`prepare.mjs` (print every action; `--dry-run` lists without changing anything):

1. **Old demo days.**
   - List every date that has `demo`-tagged Appointments, other than the recording day. 24 Nov is known; there
     may be others.
   - For each, run `seed-demo-day.mjs <date> --clear --dry-run` and **show Bala the output**.
   - Clear them only after he says yes. This is a one-time step, not part of every run. These stale days make
     Fathima's "last visit" look identical to today, which ruins flow 3.
2. **Leftovers from Claudio's test on 25 Nov** (by exact id, after a dry run):
   - local Patient `f3760c56-f217-4866-8f48-626193d81b69` (Eliseo Laverne Nader, Swasthya's copy);
   - Consent `e9cd4fd6-8528-407e-b07e-af9bfda0ac59`;
   - the AuditEvents that reference them, and his 25 Nov walk-in Appointment/Encounter (token 14).

   Never touch the Synthea Eliseo (`2c167999-289d-95fa-5c27-7d8b8d35348c`) or any id in `src/data/network.json`.
3. **The recording day.**
   - `seed-demo-day.mjs --clear` for today (dry run first, on the first run), then `seed-demo-day.mjs` for today.
   - Seed right before recording, so arrival times read naturally.
4. **Preconditions.** Check them and stop with a clear message if any fails:
   - Fathima is *with doctor*, and her page shows changes against her last visit (not "no change" everywhere).
   - Her HbA1c trend has ≥ 2 points and is rising, and a reminder suggests HbA1c.
   - V. Joseph and Aditya Varma are waiting for vitals; M. Maragatham is booked.
   - There is ≥ 1 follow-up to call.
   - No local patient has ABHA `eliseo.nader@sbx`.

`cleanup.mjs` (after a run, from `manifest.json`, dry run first): deletes what the recorder created that
`--clear` doesn't, in reference order:

- Eliseo's local Patient, his Consent, and AuditEvents about them. The manifest captures the new Patient id from
  the URL and the Consent id from the network.
- **Refuse** to delete any Patient that lacks the Swasthya MRN identifier, or whose id is in `network.json`.
- **Retake** = `cleanup` → `seed-demo-day --clear` → `prepare` → `record`, all scripted. The README shows it.

The 25 Nov live state (Fathima finished, Joseph's vitals, Maragatham checked in) is left from Claudio's test.
The recording-day re-seed replaces it.

## Done when

- `record.mjs all` produces 8 MP4s at 1920×1080 / 30 fps, each ≤ 29.5 s.
  - Each MP4 has an `.srt`, a `.cues.json` and a poster PNG.
  - No dev-only UI in any frame. No browser chrome. No scrollbar flash.
- One full **draft take** exists, with its folder path in the report.
  - Bala copies it off CT110. Give him the exact `scp` line from VM100's point of view, or say if the files are
    reachable another way.
- `ffprobe` durations are in the report. List anything that ran over and why.
- After the run: tenant cleaned, as verified by a search for the ABHA and the manifest ids. No orphaned Chromium.
  `free -m` before and after.
- **Unchanged:** `bun run test`, `tsc --noEmit` and `bun run build` still pass. Lint ≤ baseline. No app code
  changed; this spec only adds `scripts/video/`. If a flow is blocked by an app bug, **stop and report it**.
  Don't fix the app on this branch.
- Docs:
  - CHANGELOG under Unreleased ("Help videos: scripted recorder").
  - `docs/operations.md`: a "Recording the help videos" section (prepare → record → cleanup, the memory rules).
  - Codio report below.
- Commits `stage11(recorder)`, `stage11(data)`, `stage11(docs)`, `stage11(report)`. Push to both remotes.

## Not in this spec

- Recording the live site. That would need a sandboxed Chromium as a non-root user on CT110, which needs Bala's
  OK. Ask only if the localhost takes look wrong.
- The Dec 1 submission video. It may reuse this recorder later.
- Any voice, music or burned-in captions.

## Appendix A — Voice-over lines (Bala records these in ElevenLabs)

Target ≈ 2.6 words/second. Each line belongs to the step in brackets; the SRT carries them.

**1 · The front desk's day** (≈ 62 words)
1. [login] "Mr. Rahman at the front desk signs in."
2. [queue] "The queue shows the whole day in lanes — booked, waiting for vitals, ready for the doctor."
3. [check in] "Mrs. Maragatham has arrived. One tap checks her in."
4. [vitals typed] "Mr. Joseph's vitals go in at the desk. Anything out of range is flagged as you type, and BMI uses Asian cut-offs."
5. [saved] "Save, and he's ready for the doctor."

**2 · Follow-up calls** (≈ 40 words)
1. [open] "Patients the doctor asked to see again land on one list."
2. [list] "Overdue first, with the number to call."
3. [action] "Call, book the visit, and it drops off the list."

**3 · The doctor opens a patient** (≈ 55 words)
1. [open] "Dr. Anu opens Fathima Beevi, here for her sugar follow-up."
2. [vitals] "Today's vitals sit next to her last visit, so changes stand out."
3. [HbA1c] "Her HbA1c has been rising."
4. [reminders] "Simple reminders suggest what to check during this visit — always for the doctor to decide."

**4 · Finishing the visit** (≈ 60 words)
1. [finish] "Finishing the visit is one panel."
2. [metf] "Type a few letters — metformin."
3. [dose] "One, zero, one: morning and night, after food, for thirty days."
4. [reminder] "Add the HbA1c test the reminder suggested."
5. [follow-up] "Ask to see her again in about a month."
6. [done] "Finish — the prescription is signed and she moves to checkout."

**5 · Checkout, prescription, verification** (≈ 60 words)
1. [checkout] "At checkout, the desk prints her prescription."
2. [slip] "The clinic's letterhead, her medicines, the doctor's signature — and a verification code."
3. [verify] "Anyone holding the slip, like a pharmacist, can check that code."
4. [valid] "Valid, issued by Dr. Anu Darshini today, one medicine. A changed slip would fail."

**6 · Practice** (≈ 45 words)
1. [tiles] "Practice shows how the clinic is doing."
2. [periods] "Visits, new patients, waiting times and money — against the period before."
3. [charts] "Sixty days of clinic history, from the same records the clinic works in."

**7a · Records from other facilities — at the desk** (≈ 65 words)
1. [register] "A new patient gives his health ID."
2. [found] "His records exist at another hospital. Phoenix shows only that they exist."
3. [code] "To share them, he needs a code sent to his phone."
4. [choices] "He chooses what to share — everything, recent only, or just his details."
5. [agreed] "He agrees. Sharing is time-limited, for treatment only."

**7b · Records from other facilities — the doctor** (≈ 45 words)
1. [panel] "The doctor sees his hospital records in their own panel, kept apart from the clinic's notes."
2. [withdraw] "He can withdraw sharing at any time."
3. [ended] "Access ends at once. Anything already copied into the notes stays."

If the app's wording changes in hardening (e.g. the slip prints "morning and night, after food"), Bala and I
adjust these lines. The recorder reads them from `flows.mjs`; keep them there verbatim.

## Codio report

*Codio, 25 Nov 2026 (IST). Updated the same evening after Bala's decisions: 7a split into 07a/07b/07c,
`chromium-l10n` approved.*

### Draft take

Two run folders on CT110, each with `.mp4`, `.srt`, `.cues.json`, `.poster.png` per video and its `manifest.json`:

- `/home/dev/phoenix-videos/2026-11-25-2110/`: flows 01–06 (the full draft run). Its `07a-consent-desk.*` and
  `07b-consent-doctor.*` are **superseded**; ignore them.
- `/home/dev/phoenix-videos/2026-11-25-2151/`: the three Eliseo videos, `07a-register`, `07b-consent-desk`,
  `07c-consent-doctor`, recorded in one run with `chromium-l10n`.

From VM100 (if it has SSH to `dev@192.168.0.110`; CT110 has no other file share):

```bash
scp -r dev@192.168.0.110:phoenix-videos/2026-11-25-2110 dev@192.168.0.110:phoenix-videos/2026-11-25-2151 .
```

`ffprobe` (all 1920×1080, 30/1 fps, H.264 yuv420p):

| Video | Duration | |
|---|---|---|
| `01-desk-day.mp4` | 28.30 s | |
| `02-follow-up-calls.mp4` | 15.10 s | |
| `03-doctor-fathima.mp4` | 19.83 s | |
| `04-finish-visit.mp4` | 23.23 s | |
| `05-checkout-print-verify.mp4` | 23.10 s | |
| `06-practice.mp4` | 27.13 s | |
| `07a-register.mp4` (run 2151) | 25.80 s | |
| `07b-consent-desk.mp4` (run 2151) | 29.03 s | close to the limit |
| `07c-consent-doctor.mp4` (run 2151) | 19.63 s | |

All nine are ≤ 29.5 s. The first draft's single 7a ran 53.57 s; per Bala's decision it is now 07a (Book
appointment → New patient → Book & check in, recorded), 07b (starts on his page, no hovers over choices 2 and 3:
found 5.8 s, code 10.1 s, choices 4.6 s, agreed 6.9 s) and 07c (the former 7b, lines unchanged). The 07a/07b
voice lines are Bala's new ones, verbatim in `flows.mjs`. 07b has 0.5 s to spare: if the server is slower on the
final take (OTP send/check), the `code` step's 1.4 s hold on the phone is the first thing to shorten.

Every voice line fits: the recorder holds each step until its screen time ≥ words ÷ 2.6 s (it logs where it had to
extend a hold; the SRT end = next step's start). Speed caveat: the takes are from the **dev server** on CT110;
Practice's period switches took ~3–4 s each there, which is likely slower than production.

### What changed

`scripts/video/` only (no app code): `record.mjs`, `flows.mjs` (flows as data, Appendix A lines verbatim),
`prepare.mjs`, `cleanup.mjs`, `lib/cdp.mjs` (launch/kill), `lib/page.mjs` (finder by accessible name/text, cursor
overlay, clicks, typing, smooth scroll, waits), `lib/tenant.mjs`, `README.md`. Docs: CHANGELOG (Unreleased),
`docs/operations.md` "Recording the help videos".

### Criteria, and how I checked them

- **9 MP4s at 1920×1080 / 30 fps:** `ffprobe` above. All ≤ 29.5 s.
- **SRT, cues.json, poster per MP4:** listed in the folder; posters are a screenshot at the end of the step marked
  `poster` in `flows.mjs`.
- **No dev-only UI, no browser chrome, no scrollbar flash:** contact sheets (8 frames per video) of the test takes
  and spot frames of the draft. This build renders no TanStack devtools trigger; the injected stylesheet still
  hides the devtools selectors, the Vite error overlay and scrollbars, and nothing of the app. Headless, so no
  browser chrome. Every video's last second checked for brightness: no black tails beyond the 0.3 s fade.
- **Real speed, no cuts:** each step = one action, waits for its result, holds only after the screen settles.
  Cursor eased 350–600 ms by distance, real `Input.dispatchMouseEvent` press/release, 300 ms ripple; typing one
  `insertText` per character at 45 ms; smooth `scrollIntoView`. Flow 5's **Print prescription** opens a new tab
  (`target="_blank"`): the recorder follows it and records it on the same timeline.
- **Flow 07b reads the code off the screen:** the OTP is read from the patient's-phone overlay text (DOM), the RX
  code in flow 5 from the slip's text. No API call for either.
- **Viewport:** 1280×720 CSS at DPR 1.5. The desk's seven lanes and the doctor's page read well; nothing wraps
  badly. Lane cards below the fold are cut off at 720 px tall (expected).
- **Console:** no console errors or 4xx/5xx `/api/` responses during any flow (the warm-up's deliberate 404
  on a dummy print id is excluded).
- **Memory / processes:** `free -m` before: used 1553, free 1288, available 2542 MB; after: used 1517, free 1331,
  available 2578 MB. Swap was 1024/1024 MB used for the whole session (already 874 MB when I started, before any
  Chromium). One Chromium at a time; killed with its children by exact PID; `chromium processes left: none` after
  every run, and no orphans at the end (`ps … | grep -E '[c]hromium|[c]rashpad'` empty). Eliseo run (2151):
  before used 1528 / available 2567 MB, after used 1542 / available 2553 MB. The leftover check now matches the
  process name, not its arguments (it had flagged a shell whose command line mentioned `/usr/lib/chromium/`).
- **Tenant cleaned:** `cleanup.mjs` on the draft's manifest: Ayesha Basha's follow-up `Appointment/fcb99069…`
  back to version 3 (`proposed`); Eliseo's Patient `ec836d2b…`, his Consent, 5 AuditEvents, walk-in
  Appointment/Encounter, plus the run's `Provenance/rx-f9zm0qdqs2` and slip AuditEvent: all read 410; ABHA search →
  no local patient. Eliseo run (2151), by its manifest: Patient `3210cb68…`, Consent `ceb80365…`, 5 AuditEvents,
  walk-in Appointment/Encounter, all read 410; ABHA search → no local patient. (A first 07 take, run 2147, still
  showed 08/02/1973; it was cleaned the same way, Patient `c4126e67…`, and its folder deleted.) Today's `demo` day
  stays as the flows left it (Fathima at checkout); the next `prepare` re-seeds it.
- **Unchanged:** `bun run test` 741 passed; `tsc --noEmit` OK; `bun run build` OK; lint 22 errors / 6 warnings,
  none in `scripts/video/` (prettier-clean). **Lint baseline:** the "32" was my first `bun run lint` on my working
  tree at `d0e2294`, run right after starting the dev server; a clean worktree of `d0e2294` gives 22 errors / 6
  warnings, the same as the branch, and I couldn't reproduce 32, so the 32 was a mismeasurement and the true
  baseline is 22 (the branch adds none). `operations.md` and
  `CHANGELOG.md` were already not prettier-clean at HEAD; I didn't reformat them.

### Data steps done (with your OK in session)

- `prepare.mjs --dry-run` found one old demo day, **24 Nov** (95 resources + `Provenance/rx-xp5ypppnmr` and one slip
  AuditEvent). You said yes; cleared with `--clear-old-days`.
- Claudio's leftovers, by exact id: Patient `f3760c56…`, Consent `e9cd4fd6…`, 5 AuditEvents, walk-in
  Appointment `f602afbf…` (token 14) and Encounter `61bb4652…`. The Synthea Eliseo was not touched.
- Each test take was cleaned the same way (by manifest), then the day re-seeded before the draft.

### Deviations and things to know

1. **Cleanup's Patient guard (agreed in session).** The app gives no MRN to a patient registered in the app (only
   the seeds add one), so "refuse a Patient without the Swasthya MRN" would block every cleanup. The guard is now:
   exact id (from the spec or the run's manifest), not in `network.json`, `managingOrganization` = Swasthya Clinic,
   and ABHA `eliseo.nader@sbx`. **Possible hardening item:** app-registered patients have no MRN, so "name and MRN"
   identification doesn't hold for them.
2. **Date of birth now reads `02/08/1973`** (checked on a frame of `07a-register.mp4` at 16.6 s). Bala approved
   `chromium-l10n` (installed by Bala as root; `dev` has no sudo). `--lang=en-GB` alone did **not** change the field
   on Linux; Chromium takes its UI locale from the environment, so the recorder also sets `LANGUAGE=en_GB:en` for
   the Chromium process. `record.mjs` refuses to start without the en-GB pack, and the date setter fallback now
   prints a warning (it silently covered the wrong order in run 2147).
3. **`prepare.mjs` also deletes the Provenance (`rx-…`) and slip AuditEvents on today's demo visits** before
   `--clear`, which doesn't cover them (they reference the day's Encounter/MedicationRequests). Listed in the dry run.
4. **Flow 2:** the first overdue patient with a mobile and a single follow-up is picked at run time (Ayesha Basha
   in this take). Booking needs a day **and a time**; the take shows both. Hovering the number has no visual effect
   in the app.
5. **07c:** "Patient agreed" copies the network name, so the doctor sees **Eliseo Laverne Nader**; the flow matches
   both names.
6. Output folder name uses clinic time (IST). Frames go to disk under the run folder and are deleted after
   encoding; Chromium's profile is under `~/.cache` (not the `/tmp` tmpfs).

### Proposed scar-tissue entries

- **[global] ffmpeg concat: the repeated last image adds its own length.** The concat demuxer needs the last file
  listed twice to honour its `duration`, but that extra entry adds ~2 s, so a fade-out computed from the summed
  durations lands early and the video ends in black. Pass `-t <sum of durations>`. Also: CDP screencast
  `metadata.timestamp` is on the browser's clock; map it to yours (min of arrival − timestamp) before mixing it
  with `Date.now()` step times.
- **[global] Behind an open modal, everything is `aria-hidden`.** A headless "the row is gone" check that skips
  aria-hidden elements passes the moment a dialog opens. Wait for the dialog to close first, then check.
- **[global] Headless Chromium's date fields on Debian are mm/dd/yyyy until two things are true:** the
  `chromium-l10n` package is installed (Debian's `chromium` ships only en-US), **and** the process gets
  `LANGUAGE=en_GB:en` (on Linux `--lang` alone isn't enough). Type dates with key events after clicking the first
  segment (`insertText` doesn't reach the segments), and make any setter fallback loud: it hides a wrong order.
- **[phoenix] "Network idle" never comes on Phoenix pages:** a long-lived request stays open, so an idle wait
  times out (15 s in every take). Ignore EventSource/WebSocket and requests open > 4 s.
