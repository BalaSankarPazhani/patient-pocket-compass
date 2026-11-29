# Help videos — scripted screen recorder (spec 11)

Short videos of the key help flows, recorded from the real app at real speed and voiced with Bala's recordings
(spec 13: `voice.mjs` splits them into lines, `record.mjs` holds each step for its line and writes
`<id>.voiced.mp4` beside the silent take), with an SRT per video. Node built-ins only; no npm packages.

| File          | Does                                                                                                                                                                          |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `record.mjs`  | Drives one headless Chromium over CDP, records each flow with `Page.startScreencast`, writes `NN-name.mp4`, `.srt`, `.cues.json`, `.poster.png` and the run's `manifest.json` |
| `flows.mjs`   | The nine videos as data: an unrecorded `setup` and recorded `steps`, each with its voice line (spec 11 Appendix A, verbatim)                                                  |
| `prepare.mjs` | Puts the shared tenant in the state the flows need, then checks the preconditions                                                                                             |
| `cleanup.mjs` | Removes what a run wrote that `seed-demo-day.mjs --clear` doesn't, by exact id from `manifest.json`                                                                           |
| `lib/`        | `cdp.mjs` (launch / kill Chromium), `page.mjs` (cursor, clicks, typing, scrolling), `tenant.mjs` (shared FHIR helpers)                                                        |

## Prerequisites

- CT110 with Debian `chromium` and `ffmpeg` (apt; both approved), Node 20.
- Debian `chromium-l10n` (apt, approved 25 Nov): Chromium runs with `LANGUAGE=en_GB` and `--lang=en-GB` so date
  fields read dd/mm/yyyy; `record.mjs` refuses to start without the en-GB locale pack.
- The dev server on **`http://localhost:8080`** — the only place an unsandboxed Chromium may point:
  `set -a; source .env.local; set +a; bun run dev --host 0.0.0.0`
- `free -m` shows enough memory, and no other Chromium is running (`record.mjs` refuses if one is).

## One-command run

In a second shell (with `.env.local` sourced):

```bash
node scripts/video/prepare.mjs --dry-run      # first time: read what it would do
node scripts/video/prepare.mjs                # leftovers, re-seed today, check preconditions
node --experimental-websocket scripts/video/record.mjs all
node scripts/video/cleanup.mjs ~/phoenix-videos/<run>/manifest.json --dry-run
node scripts/video/cleanup.mjs ~/phoenix-videos/<run>/manifest.json
```

Output goes to `~/phoenix-videos/<YYYY-MM-DD-HHMM>/` (clinic time), outside the repo; `--out DIR` overrides it.
**Never commit video files.** Record before ~22:00 IST: the day is seeded at the real time and the clinic
morning needs two hours behind "now".

`prepare.mjs --clear-old-days` also clears old `demo` days (one-time, only after the Operator has seen the dry
run). The flows run in order because each leaves the state the next needs (4 finishes Fathima's visit, 5 checks
her out, 07c withdraws what 07b agreed for the patient 07a registered).

## Retake

`cleanup` → `seed-demo-day --clear` → `prepare` → `record`. `prepare.mjs` runs the `--clear` and re-seed itself
(after deleting the Provenance/AuditEvents that `--clear` doesn't), so a full retake is:

```bash
node scripts/video/cleanup.mjs ~/phoenix-videos/<last run>/manifest.json
node scripts/video/prepare.mjs
node --experimental-websocket scripts/video/record.mjs all
```

One flow can be re-recorded on its own (`record.mjs 06`, or `record.mjs 07` for the three Eliseo videos) when the tenant is in the state it
needs; flows 01, 02, 04 and 07a change the day, so retake those from a fresh `prepare`. `REC_DEBUG=1` prints the
time of every driver call.

## What cleanup touches

1. Follow-ups booked in flow 2 go back to their version from before the run (only if unchanged since).
2. The Eliseo Nader registered in flow 07a (id from his queue link), with his Consent, AuditEvents and walk-in
   Appointment/Encounter. It refuses a Patient in `src/data/network.json`, not managed by Swasthya Clinic, or
   without ABHA `eliseo.nader@sbx`, or without an MRN (the app gives every patient it registers one, spec 12 A1).
3. The signature Provenance and slip AuditEvents on the recording day's demo visits.

Then it checks that no local patient has the ABHA and that every id it deleted reads gone.

## How the recorder stays honest

Real app speed, no cuts inside a flow. A step performs one visible action, waits for its result on screen,
and only then holds (at least its `hold`, and long enough for its line at 2.6 words per second). The cursor is
drawn by an injected overlay that moves on an eased path before each real `Input.dispatchMouseEvent` click;
typing is one `Input.insertText` per character at ~45 ms (date fields take key events). The new tab opened by
**Print prescription** is followed and recorded on the same timeline. Every video fits in 29.5 s at this speed
(registration and the consent round are separate videos, 07a and 07b).

Memory: one Chromium at a time, its profile on disk (`~/.cache`, not the `/tmp` tmpfs), killed with all its
child processes by exact PID in `finally` and on SIGINT/SIGTERM; frames are deleted after encoding.

## In the app: "Show me" (spec 12 A7)

In demo mode (`DEMO_SHOW_PASSWORDS=true`) every page has **Show me** in the header: a side panel with that page's
video(s), its steps from the tour and **Open the full tour** (the table is `src/lib/show-me.ts`). The app plays
web encodes from `public/videos/`, not the recorder's 1080p masters:

| File | What |
|---|---|
| `<id>.mp4` | the voiced take: 1280×720, H.264 CRF 26, AAC 96 kb/s, fast start (~0.5–0.9 MB) |
| `<id>.webp` | the poster, 1280×720 |
| `<id>.vtt` | the captions, converted from the run's `.srt` (on by default) |

Nothing is fetched until the panel opens (`preload="none"`; the panel's content and the posters mount on open), and
nothing plays until the viewer presses play; the sound is on when they do.

**Swapping in new takes** (the final voice-over takes, or a re-recorded flow) is one command — later runs win for a
video recorded more than once — then commit `public/videos/`:

```bash
node scripts/video/web.mjs ~/phoenix-videos/final-2026-11-29   # the voiced final takes now in the app (0.20.1)
```

`web.mjs` takes each video's `<id>.voiced.mp4`; a run without one doesn't count for that video. The ids are `WEB_VIDEOS` in `web.mjs`; `src/lib/show-me.test.ts`
fails if one is missing.
