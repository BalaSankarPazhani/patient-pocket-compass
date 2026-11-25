# Help videos — scripted screen recorder (spec 11)

Short silent videos of the key help flows, recorded from the real app at real speed, with an SRT per video
for the voice-over. Node built-ins only; no npm packages.

| File          | Does                                                                                                                                                                          |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `record.mjs`  | Drives one headless Chromium over CDP, records each flow with `Page.startScreencast`, writes `NN-name.mp4`, `.srt`, `.cues.json`, `.poster.png` and the run's `manifest.json` |
| `flows.mjs`   | The eight flows as data: an unrecorded `setup` and recorded `steps`, each with its voice line (spec 11 Appendix A, verbatim)                                                  |
| `prepare.mjs` | Puts the shared tenant in the state the flows need, then checks the preconditions                                                                                             |
| `cleanup.mjs` | Removes what a run wrote that `seed-demo-day.mjs --clear` doesn't, by exact id from `manifest.json`                                                                           |
| `lib/`        | `cdp.mjs` (launch / kill Chromium), `page.mjs` (cursor, clicks, typing, scrolling), `tenant.mjs` (shared FHIR helpers)                                                        |

## Prerequisites

- CT110 with Debian `chromium` and `ffmpeg` (apt; both approved), Node 20.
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
her out, 7b withdraws what 7a agreed).

## Retake

`cleanup` → `seed-demo-day --clear` → `prepare` → `record`. `prepare.mjs` runs the `--clear` and re-seed itself
(after deleting the Provenance/AuditEvents that `--clear` doesn't), so a full retake is:

```bash
node scripts/video/cleanup.mjs ~/phoenix-videos/<last run>/manifest.json
node scripts/video/prepare.mjs
node --experimental-websocket scripts/video/record.mjs all
```

One flow can be re-recorded on its own (`record.mjs 06`, `record.mjs 07b`) when the tenant is in the state it
needs; flows 1, 2, 4 and 7a change the day, so retake those from a fresh `prepare`. `REC_DEBUG=1` prints the
time of every driver call.

## What cleanup touches

1. Follow-ups booked in flow 2 go back to their version from before the run (only if unchanged since).
2. The Eliseo Nader registered in flow 7a (id from the URL), with his Consent, AuditEvents and walk-in
   Appointment/Encounter. It refuses a Patient in `src/data/network.json`, not managed by Swasthya Clinic, or
   without ABHA `eliseo.nader@sbx` (the app gives app-registered patients no MRN, so the MRN can't be the guard).
3. The signature Provenance and slip AuditEvents on the recording day's demo visits.

Then it checks that no local patient has the ABHA and that every id it deleted reads gone.

## How the recorder stays honest

Real app speed, no cuts inside a flow. A step performs one visible action, waits for its result on screen,
and only then holds (at least its `hold`, and long enough for its line at 2.6 words per second). The cursor is
drawn by an injected overlay that moves on an eased path before each real `Input.dispatchMouseEvent` click;
typing is one `Input.insertText` per character at ~45 ms (date fields take key events). The new tab opened by
**Print prescription** is followed and recorded on the same timeline. Flow 7a can't fit in 30 s at this speed;
see the spec's Codio report.

Memory: one Chromium at a time, its profile on disk (`~/.cache`, not the `/tmp` tmpfs), killed with all its
child processes by exact PID in `finally` and on SIGINT/SIGTERM; frames are deleted after encoding.
