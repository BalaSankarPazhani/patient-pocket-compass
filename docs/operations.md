# Operations

## 1. Environments

| | Development | Production |
|---|---|---|
| Host | CT110 `phoenix` (Debian 13 LXC, 192.168.0.110), user `dev`, repo `~/patient-pocket-compass` | Lovable (Cloudflare), `https://phoenix-clinic.lovable.app` |
| Code | stage branches | GitHub `main` after **Publish** |
| Secrets | `.env.local` (`FHIR_BASE_URL`, `FHIR_AUTH_TOKEN`, `SESSION_SECRET`, `SIGNING_SECRET`, `DOCTOR_PASSWORD`, `FRONTDESK_PASSWORD`; non-secret `DEMO_SHOW_PASSWORDS=true`, `DEMO_CLOCK_START=11:00` for the demo clock) | Lovable Secrets (same names) |
| Restore point | `pct snapshot 110 clean-base` (on the Proxmox host) | Lovable version history; `git revert` on `main` |

Remotes on CT110: `github` (source of truth, Lovable syncs `main`) and `forgejo` (LAN mirror, pushed by hand).
No Forgejo → GitHub push mirror on this repository.

## 2. The stage loop

1. Claudio writes `docs/specs/NN-*.md` on a branch.
2. Codio implements on that branch (one commit per task, docs + CHANGELOG updated), verifies, writes its report,
   pushes to both remotes.
3. Claudio reviews; the Operator does any visual pass at `:8080`.
4. Operator merges (CT110, as `dev`):
   ```bash
   cd ~/patient-pocket-compass
   git fetch github && git checkout main && git merge --ff-only github/main \
     && git merge --no-ff github/<branch> -m "Merge <branch>: <summary>" \
     && bun run test && ./node_modules/.bin/tsc --noEmit && bun run build \
     && git push github main && git push forgejo main
   ```
5. Lovable: wait for the merge to appear → **Publish changes**.
6. Verify live (Claudio): screens, console, network request counts.
7. Release: turn CHANGELOG **Unreleased** into a version, tag `main`, push the tag to both remotes.

Never edit in the Lovable editor (its edits land on `main` directly). Use it only to publish and for settings.

## 3. Operator scripts

Run on CT110 after `set -a; source .env.local; set +a`. All use Node built-ins only and never print secrets. The
tenant is shared with production: everything they write is live.

| Script | Does | Idempotent |
|---|---|---|
| `node scripts/seed-clinic.mjs --payment-qr` | As below, and uploads `scripts/assets/demo-upi-qr.png` (non-decodable DEMO placeholder) as the payment QR in one transaction, deleting the QR it replaces; `same` when the stored bytes match. Re-run after testing QR uploads | Yes |
| `node scripts/seed-clinic.mjs --signature` | As below, and uploads `scripts/assets/demo-signature.png` (an invented scribble marked "Demo signature") as Dr. Anu's signature: a **restricted** Binary (never served to the front desk) + the Practitioner extension, deleting the one it replaces; `same` when the stored bytes match. Re-run after testing signature uploads. Never upload a real person's signature | Yes |
| `node scripts/seed-clinic.mjs` | Creates Swasthya Clinic, OPD, Dr. Anu Darshini, Mr. Sheikh Rahman (+ roles) by conditional create, then sets the demo letterhead (address, short name, tagline, website on `.example`; qualifications, Reg. No. DEMO-0001) and opening hours (Mon–Sat 9–1, 5–8, Sunday 9–1, "Closed on public holidays") with `If-Match` where they differ. Re-run to restore them after a Settings test. `--dry-run` lists what it would update; `--hours-only` writes only the hours | Yes (`exists` / `same` on re-run) |
| `node scripts/seed-photos.mjs [--apply]` | Points `Patient.photo` at `/photos/<file>` per `public/photos/manifest.json`; dry run without `--apply` | Yes |
| `node scripts/seed-demo-patients.mjs` | Creates / updates the ten clinic demo patients (`scripts/demo-patients.json`) with history, labs and past visits, tagged `demo-cast`. Two have `@example.com` emails (reserved domain); every one has a demo mobile in the 5-series, `+91 50000 0xxxx` from the MRN, which reaches no real person (D-041) | Yes (second run: all `unchanged`) |
| `node scripts/seed-demo-patients.mjs --clear` | Deletes only `demo-cast`-tagged resources (clear demo days that use the cast first) | — |
| `node scripts/seed-network-cast.mjs [--dry-run]` | Spec 10 B: local Swasthya records for Clarinda O'Connell (`SWC-0901`, linked to her Synthea record, with an active seeded Consent — conditions, medicines, labs, 30 days from the run — and its AuditEvent) and Ezekiel Walter (`SWC-0902`, not linked), tagged `demo-cast`; sets Claudio Ponti's `managingOrganization` only if missing. Reads Synthea records, refuses to write them. Re-run within 24 h of the consent's end to renew it (it rewrites the consent only when it is no longer in force). Run before `seed-demo-day.mjs` | Yes (second run: all `unchanged`) |
| `node scripts/seed-demo-day.mjs [YYYY-MM-DD] [--at HH:MM]` | `--at 11:00`: the scene's "now" is that clinic time (the nightly's and the recorder's fixed scene), not the real clock. Builds a realistic clinic morning (default today, IST) from the demo cast (and the local Clarinda, Ezekiel and Claudio Ponti), with today's vitals, tagged `demo`; does nothing if the day already has appointments | Yes |
| `node scripts/seed-demo-day.mjs [YYYY-MM-DD] --clear [--dry-run]` | Also deletes the signature Provenances and slip AuditEvents that point at the day's visits (spec 13; `lib/demo-day-remove.mjs`, shared with the nightly). Starts from that day's `demo`-tagged Appointments (start on that IST day) and deletes them **and everything reached from them, tagged or not**: their Encounters (`Encounter?appointment=`, never an Encounter `date` search — that matches period overlap, so an unfinished visit matches every later day), vitals recorded or corrected at the desk, visit notes (DocumentReference), diagnoses, investigations (ServiceRequest), medicines, Invoices (linked by extension) and the follow-up Appointments those visits booked (dated later). Children are deleted first. **Refuses and deletes nothing** if it reaches an Appointment dated another day that isn't such a follow-up, a follow-up that has already been checked in, or an Encounter not made from one of the day's Appointments; it prints each one. `--dry-run` lists every resource it would delete with its date. Anything not linked to one of the day's demo-tagged Appointments (e.g. a walk-in booked through the app) is not touched; patients are never deleted | — |

| `node scripts/seed-demo-history.mjs --dry-run` | Plans the 60 clinic days before today (Mon–Sat from the OPD's hours; never today) and prints the window, patients, visits per weekday, new %, waits, follow-up outcomes, payments, resources and transactions; writes nothing | — |
| `node scripts/seed-demo-history.mjs` | Writes that history tagged `demo-history` (≈ 450 patients `SWC-0111`…, ≈ 1,700 visits, ≈ 7,900 resources, ≈ 80 transactions, ~65 s). Refuses if history already exists. Tokens continue after any appointments already on a day. **Never re-seed:** the nightly job fills each closed day (spec 12 C-1), so the window always ends yesterday, and a fresh seed would reuse MRNs the app has handed out since. Use `--clear` only to remove the demo entirely | No (one-time) |
| `node scripts/seed-demo-history.mjs --fill-to <date> [--from <date>] [--dry-run]` | Spec 12 C-1: tops the closed clinic days from `--from` (default 14 days before) to `<date>` up to a history-like volume — returning history patients, new ones numbered from the MRN counter, no-shows, diagnoses, payments, tagged `demo-history`. Every day from 21 Nov (the first after the original history) is topped up to its target, counting every visit already there; nobody visits twice in a day; the original history's days, today and later, and a Sunday the clinic didn't open are left alone. The nightly job does the same for the days it closes | Yes (second run: nothing to add) |
| `node scripts/seed-demo-history.mjs --rename --force [--dry-run]` | **Refuses without `--force`: names are final; re-dealing could rename the patients the fill and the nightly have added since.** Spec 12 A3: recomputes every history patient's name from its MRN (`lib/demo-names.mjs`: seven communities, surname or initials for all, no duplicate full names, no first name over 4 times) and PUTs only `name` and an existing `@example.com` email, with `If-Match`; never the cast, SWC-09xx or Claudio Ponti. The dry run prints before → after and the stats (distinct names, the most-used first name, bare names) | Yes (second run: 0 to rename) |
| `node scripts/backfill-mrn.mjs [--dry-run] [--include-claudio]` | Spec 12 A1: gives every register patient without an MRN the next `SWC-NNNN` from the app's counter (`If-Match` per patient); Claudio Ponti only with `--include-claudio` | Yes |
| `node scripts/video/web.mjs <run dir> [<later run> …]` | Spec 12 A7: re-encodes the recorder's videos for the app (`public/videos/`: 1280×720 MP4, WebP poster, WebVTT captions); later runs win. Commit the result | Yes |
| `node scripts/seed-demo-history.mjs --add-mobiles [--dry-run]` | Gives already-seeded history patients with an even MRN their 5-series demo mobile (a fresh seed already has them; D-041): one `PUT` with `If-Match` each, only where no phone is on record (226 of 452, ~13 s) | Yes (second run: 0 to add) |
| `node scripts/seed-demo-history.mjs --clear [--dry-run]` | Deletes only `demo-history`-tagged resources (counts per type and the date range first), patient by patient in reference order, then checks again and repeats until none are left (~75 s). Refuses, deleting nothing, if anything found lacks the tag or also carries `demo`/`demo-cast`. Cast patients are never deleted. **Only to remove the demo entirely** — never as a step before re-seeding (see above) | — |

Photos must be published to production **before** `seed-photos.mjs --apply` (their URLs point at the live site).

### The nightly job (spec 12 0.2, D-049)

`scripts/nightly.mjs`, run by cron on CT110 as `dev`, so a judge opening Phoenix at any hour finds a working
morning: it removes each past day's demo scene (spec 13: kept, the cast would gain an identical visit every day), closes what's left — judges' own visits — and tops each day up to a history-like volume (spec 12 C-1), so they become Practice history, frees the demo ABHAs, restores the
cast's story, and seeds today's morning at `DEMO_CLOCK_START` (default 11:00 when the env has none). Idempotent; it
writes only with conditional creates or `If-Match`.

Run it from its own worktree of `main`, so switching branches in the dev checkout never changes what cron runs:

```bash
git -C ~/patient-pocket-compass fetch github
git -C ~/patient-pocket-compass worktree add --detach ~/phoenix-nightly/app github/main   # once
git -C ~/phoenix-nightly/app checkout --detach github/main                                # after each merge
```

**Crontab** (`crontab -e` as `dev`). CT110's clock is UTC: 00:05 IST is 18:35 UTC. The hourly retry runs at
minute 35 UTC (= minute 05 IST) every hour except 18, so it never races the main run:

```cron
35 18 * * * cd $HOME/phoenix-nightly/app && set -a && . $HOME/patient-pocket-compass/.env.local && set +a && /usr/bin/node scripts/nightly.mjs >> $HOME/phoenix-nightly/cron.log 2>&1
35 0-17,19-23 * * * cd $HOME/phoenix-nightly/app && set -a && . $HOME/patient-pocket-compass/.env.local && set +a && /usr/bin/node scripts/nightly.mjs --if-needed >> $HOME/phoenix-nightly/cron.log 2>&1
```

**Check it:** `node scripts/nightly.mjs --status` prints one line, e.g.
`2026-12-03 seeded 00:05, 13 visits, ABHAs free 7/7, 10/10 free or seeded` ("free 7/7": the seven ABHAs the help
offers judges; "10/10": every demo ABHA is free or on its seeded patient). It exits 1 and says `STALE` when the
last run wasn't today, or `FAILED` with the error. The day's log is `~/phoenix-nightly/YYYY-MM-DD.log`; cron's own
output (crashes) goes to `~/phoenix-nightly/cron.log`.

**By hand:** `node scripts/nightly.mjs --dry-run` lists every write it would make; `node scripts/nightly.mjs` runs
the whole job for today (a second run changes nothing). To seed only a day's morning, `seed-demo-day.mjs` as before.

**If CT110 is down,** nothing is closed or seeded and the live app keeps working (NF-3): judges see the previous
state, and an empty queue on a new day. Once CT110 is back, run `node scripts/nightly.mjs --if-needed` (or wait for
the next hourly retry); it closes every open day up to 7 back and seeds today.

### Recording the help videos (spec 11)

`scripts/video/` records the voiced help videos from the **local dev server** (`http://localhost:8080`, the only
place an unsandboxed Chromium may point) at real speed, with Debian `chromium`, `chromium-l10n` (dd/mm/yyyy date
fields via `LANGUAGE=en_GB`) and `ffmpeg`, voiced with Bala's recordings split into lines (`voice.mjs`, spec 13). Full
detail in `scripts/video/README.md`.

1. **Prepare** — `node scripts/video/prepare.mjs --dry-run`, then without `--dry-run`: removes leftovers by exact
   id, deletes the Provenance/AuditEvents on today's demo visits, runs `seed-demo-day.mjs --clear` and re-seeds
   today, then checks the preconditions (Fathima with the doctor and changed vitals, a rising HbA1c, Joseph and
   Aditya waiting for vitals, Maragatham booked, a follow-up to call, no local patient with ABHA
   `eliseo.nader@sbx`). `--clear-old-days` also clears other `demo` days, only after the Operator has read the
   dry run. Seed right before recording, and before ~22:00 IST.
2. **Record** — `node --experimental-websocket scripts/video/record.mjs all` → `~/phoenix-videos/<YYYY-MM-DD-HHMM>/`
   (outside the repo; never commit videos): 9 MP4s (1920×1080, 30 fps), an `.srt`, `.cues.json` and poster each,
   and `manifest.json` (every write the run made).
3. **Clean up** — `node scripts/video/cleanup.mjs <run>/manifest.json --dry-run`, then without: restores the
   follow-up booked in flow 2, deletes the Eliseo registered in flow 07a (and his Consent, AuditEvents, walk-in) and
   the run's signature Provenance / slip AuditEvent, then verifies.

Memory rules (CT110 once took the Proxmox host down): check `free -m` first; **one Chromium at a time**
(`record.mjs` refuses to start if any is running); it is killed with its child processes by exact PID in `finally`
and on SIGINT/SIGTERM, never with `pkill -f`; after a run confirm `ps -eo pid,args | grep -E '[c]hromium|[c]rashpad'`
is empty. Retake = cleanup → prepare → record.

### Making the demo video (spec 13)

Everything stays outside the repo (`~/phoenix-videos/`); the demo video is never committed — Bala uploads it.

1. **Voice files** — Bala's recordings in `~/phoenix-videos/voice/`: `01.mp3`…`07c.mp3` (one per Show me video, a
   long pause between lines, no titles) and `part1`, `part5`, `part6` (any common format) for the demo's own parts.
   `node scripts/video/voice.mjs` splits each video's file at its pauses ≥ 0.7 s (exactly lines − 1, else it stops)
   into `voice/lines/`.
2. **Record** — prepare, then `record.mjs` with `DEMO_CLOCK_START=11:00` on the dev server: each take is voiced
   (`<id>.voiced.mp4`, every step held for its line + 0.3 s; the mux is bounded by the take's length and killed by
   PID past 60 s). Clean up by manifest. Show me: `node scripts/video/web.mjs <run>` → `public/videos/`.
3. **Assemble** — `node --experimental-websocket scripts/video/demo.mjs [--run <final takes>]`:
   `--plan` first prints each part's trimmed length and numbered pauses; the card changes are pause numbers in
   `TIMING` at the top of `demo.mjs`. It trims each part's silence, renders the cards (one Chromium, a page on
   127.0.0.1), matches every segment's loudness (two-pass `loudnorm`, −16 LUFS), joins part1 → clips 01, 03, 04, 05,
   07b, 07c, 06 → part5 → part6 with 0.5 s crossfades (video and audio in separate passes, then muxed: one graph for
   both stalled) and writes `~/phoenix-videos/demo/phoenix-demo.mp4` (1920×1080, 30 fps, H.264 + AAC). About 8 min
   on CT110; every ffmpeg call has a time limit.

## 4. Demo-day runbook (2026-12-03, demo 20:30 IST)

- **T-7 (Nov 25):** demo-ready build live. After this only fixes.
- **T-1 (Dec 1):** record the demo video; README and docs final; clean the tenant (no `ZZTest`, no stale demo
  days); no publishing after this until after the demo. Patients linked to a network record (tour runs, tests) take
  the network's name when the patient agrees to copy it, so a `ZZTest` name may be gone: find them by
  `Patient?link=Patient/<network id>` (script, server token) and delete them with their Consents, RelatedPersons and
  AuditEvents by id — never Clarinda (`SWC-0901`).
- **Dec 2 evening:** submit the form (hard deadline Dec 3, 10:29 IST).
- **Demo day, morning:** no history reseed and no manual day seeding — the nightly job has already closed the
  open days into history (so the 30 days end yesterday) and seeded today's morning. Run, on CT110:
  1. `node scripts/nightly.mjs --status` — expect `2026-12-03 seeded 00:05, 13 visits, ABHAs free 7/7, 10/10 free
     or seeded`. If it says `STALE` or `FAILED`, run `node scripts/nightly.mjs --if-needed` and check again.
  2. Clarinda's consent: `node scripts/seed-network-cast.mjs --dry-run` must print `unchanged consent for SWC-0901
     (until …)` with a date after Dec 4 (the nightly renews it when it ends within 7 days). If it says `would write`,
     run `node scripts/nightly.mjs` (it renews the consent and changes nothing else that is already in order).
  3. Open the live app on two devices, signed in as the doctor and the front desk; check the queue and three patient
     pages.
- **T-3h:** re-check the live URL, console and request counts; have the video ready as a fallback.

## 5. Rollback

- **Bad publish:** Lovable → version history → restore the previous version; then `git revert -m 1 <merge>` on `main`
  so GitHub matches.
- **Bad data:** a demo day — `seed-demo-day.mjs <day> --clear`, then let the nightly (or `seed-demo-day.mjs`) seed it;
  the cast — re-run `seed-demo-patients.mjs` / `seed-network-cast.mjs` (they restore in place). **Never clear and
  re-seed the history** (`demo-history`): a fresh seed would reuse MRNs the app has handed out; the nightly keeps it
  filled.
- **CT110 broken:** `pct rollback 110 clean-base` on the Proxmox host (deploy keys and `.env.local` are inside the
  snapshot only if they were created before it).

## 6. Sign-in secrets (Stage 8)

| Name | What | Make one with |
|---|---|---|
| `SESSION_SECRET` | Signs the session cookie | `openssl rand -base64 32` |
| `SIGNING_SECRET` | Signs prescriptions (Part 2); separate, so rotating one doesn't void the other | `openssl rand -base64 32` |
| `DOCTOR_PASSWORD` | Password of username `anu` (Dr. Anu, doctor) | a short phrase |
| `FRONTDESK_PASSWORD` | Password of username `sheikh` (Mr. Sheikh, front desk) | a short phrase |
| `DEMO_SHOW_PASSWORDS` | Not a secret: `true` shows a "Demo accounts" box under the sign-in form (both usernames and passwords, with **Use** to fill the form) for the judges | — |

The usernames are not secrets and not settings: they are constants in `src/lib/session.ts` (typed trimmed, any
case).

Set each in **Lovable → Secrets** and in CT110 `.env.local`; never print them. Without `SESSION_SECRET` or either
password the app **fails closed**: the login page says sign-in isn't configured and every `/api/fhir` request
answers 503.

**Rotating.** Change the value in both places and publish (restart the dev server on CT110).
- `SESSION_SECRET`: every session ends at once (old cookies stop verifying); everyone signs in again.
- A password: new sign-ins need it; sessions already open stay valid until they expire (12 h) — rotate
  `SESSION_SECRET` as well to end them now.
- `SIGNING_SECRET` (Part 2): prescriptions signed with the old one will read as not signed / changed; re-sign the
  ones still in use.

**Dev sign-in on CT110.** The cookie is `Secure` everywhere except plain `http://` on localhost, so sign in at
`http://localhost:8080` (on CT110, or through `ssh -L 8080:127.0.0.1:8080 dev@192.168.0.110`); at
`http://192.168.0.110:8080` the browser drops the cookie and you stay on the login page.

**Seed and cleanup scripts** talk to FHIR directly with the server token: no session needed, and the proxy's
rules (no DELETE, no Provenance/AuditEvent writes) don't apply to them.

**After a test that signs or prints a prescription**, `seed-demo-day.mjs --clear` does not remove the signature
(`Provenance`, id `rx-…`) or the slip openings (`AuditEvent`): delete them first, found with
`Provenance?target=Encounter/<id>` and `AuditEvent?entity=Encounter/<id>` for that day's Encounters.
