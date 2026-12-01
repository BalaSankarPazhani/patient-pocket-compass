# Spec 14 — The demo video on /tour

Branch: `stage14-tour-video` (from fresh `github/main`, 0.20.1). One small change for judging day.

## Why

Judges open `/tour` first. The 4½-minute demo video is the fastest way to see the whole clinic day, so it
should sit on the tour page itself, beside the written tour, not only behind a Google Drive link.

## Input (Bala provides)

Bala copies the **final** ElevenLabs export and its subtitle file to CT110:

```
~/phoenix-videos/demo/final/phoenix-demo.mp4
~/phoenix-videos/demo/final/phoenix-demo.srt
```

Do not start Part A until both exist. If the export is still V2, stop and ask.

## Part A — the asset

1. **Re-encode for the web**, from the final export, with ffmpeg (no new packages). Use the mux watchdog
   pattern from `scripts/video/lib/mux.mjs` or run ffmpeg in the foreground with `-t` set; no bare `apad`.
   - H.264 High, `yuv420p`, `+faststart`, 1920×1080 kept if it fits, AAC 128k stereo.
   - **Hard limit: the file must be ≤ 20 MB.** Cloudflare's per-file static asset limit is 25 MiB; keep
     headroom. Try CRF 28 at `-preset slow` first; if still over, scale to 1280×720 before raising CRF.
     Report the settings and size you ended with.
   - Write `public/videos/demo.mp4`.
2. **Poster**: one frame from the Phoenix title card (card 1c, around 0:32), WebP, 1280 wide, ≤ 60 KB →
   `public/videos/demo.webp`.
3. **Captions**: convert the SRT to WebVTT → `public/videos/demo.vtt`. Correct the auto-transcript's errors
   before committing; at least: `AHBA` → `ABHA`, `Rehman` → `Rahman`, a full stop after `Puducherry`.
   Read every cue once against the narration; FHIR stays spelled `FHIR`.

## Part B — the page (`src/routes/tour.tsx`)

1. **Two columns from 1024 px (`lg`)**: the written tour on the left (unchanged content), the video on the
   right. Widen the page container (header and main) from `max-w-3xl` to fit, e.g. `max-w-6xl`, with the
   text column no wider than today's reading width (~38rem). The video column is `lg:sticky lg:top-6` so it
   stays in view while the judge reads down the tour.
2. **Below 1024 px**: one column, the video **above** the tour text (directly under the header).
3. The video block:
   - A small heading: **"Watch the demo (4½ min)"**, in the page's display font.
   - `<video controls preload="none" playsInline poster="/videos/demo.webp" width={1920} height={1080}>`,
     `aspect-video w-full rounded-lg border border-border bg-black`, same pattern as
     `src/components/help/show-me-body.tsx`.
   - `<source src="/videos/demo.mp4" type="video/mp4">` and
     `<track kind="captions" src="/videos/demo.vtt" srcLang="en" label="English">`, **not** `default`
     (the video has its own narration; captions are opt-in here).
   - One muted line under it: "Synthetic clinic and patients. Every screen is the live app."
4. **Performance (scored):** with `preload="none"`, opening `/tour` must add only the poster request
   (≤ 60 KB). No video bytes until the judge presses play. No new JS dependency, no iframe, no
   third-party request.
5. The Sign in button stays at the end of the tour text, in the left column.

Do not change `docs/help/help.md` text; the tour copy stays as it is.

## Part C — the withdraw dialog wording

There is no button that copies clinical records into the clinic's record: consent copies only the ticked
details (name, date of birth, sex, optionally address and phone), and the doctor types anything else into her
own note. The Withdraw sharing dialog (`src/components/network/other-facilities.tsx`) currently says
"Anything already copied into the clinic's own notes stays", which suggests a copy feature. Change the
description to exactly:

> The clinic stops seeing the patient's records from other facilities now. Details already copied to the
> patient's record, and anything the doctor wrote in her notes, stay. The patient can share again later.

Update any test that asserts the old text. Do **not** change the 07c video, its captions or the demo video.

## Part D — the README (the repo's front page)

Judges may open the GitHub link from the submission form. Today's README opens with an old note, says
"Pondicherry", calls the tour "2 minutes", and still carries Lovable's boilerplate and `npm i` instructions.
Replace **everything above `## Operator scripts`** with the text below, exactly (fix only a broken link if you
find one, and say so in the report). Keep `## Operator scripts` and everything after it unchanged.

````markdown
# Phoenix — a clinic EHR on FHIR R4

**One doctor. One front desk. A paper register.** Phoenix runs the whole day of a single-doctor family clinic —
the front desk, the doctor, the prescription, the follow-up and the owner's view of the practice — with every
record stored as plain FHIR R4 on the Medblocks challenge server. No other database.

**[Live app](https://phoenix-clinic.lovable.app)** · **[Tour and demo video](https://phoenix-clinic.lovable.app/tour)**
(no sign-in needed) · **[Documentation](docs/README.md)** · **[Changelog](CHANGELOG.md)**

> All data is synthetic. The demo clinic is **Swasthya Clinic, Puducherry**, with Dr. Anu Darshini and
> Mr. Sheikh Rahman at the front desk. The challenge's ten Synthea patients play "another hospital" in India's
> health network (ABDM): the clinic sees their records only with the patient's consent.

## Who it is for

Small clinics in tier-2 India and in Liberia: one doctor, one person at the desk, a paper register and a
prescription pad. The queue is shouted across the room, follow-ups are forgotten, there is no history across
visits, and a prescription slip is easy to fake.

## What it does

| Who | What Phoenix gives them |
| --- | --- |
| **Front desk** | Register and check in, vitals with out-of-range flags (Asian BMI cut-offs), a live queue in lanes, checkout and printing, follow-up calls |
| **Doctor** | Today's vitals beside the last visit, simple rule-based reminders, the whole visit finished in one panel (Indian 1-0-1 dosing), a signed prescription |
| **Pharmacist** | Checks the code on any slip at `/verify` — a changed slip fails |
| **Owner** | Practice: visits, new patients, waits, no-shows, follow-ups kept and collections, against the period before |
| **Patient** | Records from another hospital through their ABHA ID, a code sent to their phone and a time-limited consent they can withdraw |

## How it uses FHIR

- **The queue is one search:** Appointments with their Patients, Encounters and vitals through `_include` and
  `_revinclude` — about 10 KB on the wire.
- **Finishing a visit is one transaction Bundle:** Encounter, Conditions, MedicationRequests, ServiceRequests and a
  DocumentReference note save together or not at all.
- **Prescriptions are signed:** a Provenance with a server-side HMAC; `/verify` checks the code on the slip.
- **Sharing is a FHIR Consent:** purpose of use, a 30-day period and a deny list of sensitive codes, checked on the
  server on every read; every access is an AuditEvent.
- **The FHIR token never reaches the browser:** a server proxy (`/api/fhir/*`) adds it and decides what each role
  may see. The front desk never receives a diagnosis.

Resources: Patient, Practitioner, PractitionerRole, Organization, Location, Appointment, Encounter, Observation
(LOINC vitals), Condition, Medication, MedicationRequest, ServiceRequest, DocumentReference, Provenance, Consent,
AuditEvent.

## Stack

TanStack Start, React and React Query, built with [Lovable](https://lovable.dev) and served from a Cloudflare
Worker; HAPI FHIR R4 on the Medblocks challenge server. Specs and reviews were written with Claude, the code was
implemented with Claude Code, and every change was tested and merged by hand.

## Development

```sh
bun install --frozen-lockfile --ignore-scripts
# .env.local (never .env): FHIR_BASE_URL and FHIR_AUTH_TOKEN
set -a; source .env.local; set +a
bun run dev
bun run test && bun run build
```

Continue in the [Lovable editor](https://lovable.dev/projects/cf8d0562-8565-45c6-9818-ee1cd0dc467c): changes on
`main` sync both ways.
````

The "Tour and demo video" link assumes Part B has shipped. Commit Part D as `stage14(readme): …`.

## Acceptance criteria

- [ ] `public/videos/demo.mp4` ≤ 20 MB, plays in Firefox and Chromium, starts playing before it has fully
      downloaded (`+faststart`).
- [ ] `/tour` at 1280 px: two columns, video on the right, stays in view while scrolling the tour.
- [ ] `/tour` at 375 px: video above the text, full width, no horizontal scroll.
- [ ] Network tab on a fresh load of `/tour`: the poster is the only new request; zero bytes of `demo.mp4`
      until play. Report the request list.
- [ ] Captions turn on from the player's menu and read correctly (ABHA, Rahman).
- [ ] `/videos/demo.mp4` is served without `private, no-store` (it's a public asset, like the Show me
      videos; `cache-headers.test.ts` already covers `/videos/*` — add a `demo.mp4` case).
- [ ] The Withdraw sharing dialog shows the Part C wording.
- [ ] README above `## Operator scripts` matches Part D; every link in it resolves (relative links on GitHub, live links in a browser).
- [ ] `test`, `tsc`, `build` pass; lint ≤ baseline; changed code prettier-clean.
- [ ] Verified on the deployed preview is not possible before merge: verify on the dev server, and say so.

## Docs

- `CHANGELOG.md` under Unreleased: "The demo video on /tour" and the withdraw dialog wording.
- `docs/operations.md`: how to replace `demo.mp4` (re-encode settings, the 20 MB limit).
- Codio report below.

## Codio report

**Input.** `~/phoenix-videos/demo/final/` did not exist. On Bala's message in the session, I used
`~/phoenix-videos/demo/phoenix-demo.mp4` and `.srt` (copied 2026-12-01 09:19). H.264 1920×1080 + AAC stereo,
276.7 s, 36.4 MB, encoder `Lavf60.16` (not CT110's ffmpeg 7.1, so it's an outside export, not one of our
`demo.mjs` renders). Nothing in the file marks V2 or final, so I took it as the final export. **Bala: please
confirm it is the final.**

### What changed

- `6eefca1 stage14(dialog)`: the Withdraw sharing description is now exactly the Part C text. No test asserted
  the old text. The 07c video line in `scripts/video/flows.mjs` and the demo video narration are unchanged, as
  the spec asks.
- `b22303e stage14(asset)`:
  - `public/videos/demo.mp4`: `-c:v libx264 -profile:v high -preset slow -crf 28 -pix_fmt yuv420p -movflags
    +faststart -c:a aac -b:a 128k -ac 2 -t 276.706`, 1920×1080 kept. **11,986,625 bytes (12.0 MB)**, under 20 MB
    on the first try, so no 720p fallback was needed. Video runs at ~205 kbps. A crop of UI text at 1:17 looks the
    same as the source.
  - `demo.webp`: the card 1c frame at 0:32, 1280×720, quality 80, 25,486 bytes.
  - `demo.vtt`: 68 cues. Corrections, each read against the narration:
    - `AHBA` → `ABHA` and `Rehman` → `Rahman`.
    - `Puducherry.` gets its full stop; full stops also added after "…may see." and "Thank you.".
    - "FHIR, R4, on the challenge server with no other database" → "FHIR R4, on the challenge server, with no
      other database".
    - "metformin one zero one" → "metformin. 1-0-1, …" (the dosing pattern, as the tour writes it).
    - "60 days" at the start of a sentence → "Sixty days".
    - "Show Me button" → "Show me button" (the app's label).
    - Cue 50 ("Anything already copied into the notes stays.") is what the narration says, so it stays.
- `605a63b stage14(tour)`:
  - `src/routes/tour.tsx`: header and main are `max-w-6xl`. From `lg`, main is a grid
    `lg:grid-cols-[minmax(0,38rem)_minmax(0,1fr)]`: tour text and Sign in on the left, `DemoVideo` on the right
    (`lg:sticky lg:top-6`).
  - Below `lg`, the video comes first in source order, so it sits above the text. The heading, `<video>`
    attributes, source, a non-`default` captions track and the muted line follow B3.
  - `cache-headers.test.ts`: added a `/videos/demo.mp4` case (no `private, no-store`).
- `2aa45a0 stage14(docs)`:
  - CHANGELOG (Unreleased).
  - operations.md: "Replacing the demo video on /tour", with the encode command, the 20 MB limit, the 720p
    fallback, the poster and the captions.
  - requirements CL-57.
  - architecture routes row and security.md: `/tour` now also carries a bundled video of the synthetic clinic.
- `b6f8e8f stage14(readme)`: Part D. Everything above `## Operator scripts` is the spec's text, copied
  byte for byte from the spec file. From `## Operator scripts` on it is identical to before (checked with `diff`).
  No links needed fixing. The CHANGELOG has a README line (in the report commit).
- Part D arrived on `github/stage14-tour-video` while I was working (`be1ccda`), after my commits had already
  reached Forgejo. I merged it in (merge commit, no rebase) instead of rewriting pushed history.

### Acceptance criteria

All checks ran on the dev server (`http://localhost:8080`) with headless Debian Chromium and Node built-ins only.
Each run used one Chromium, which was closed by PID, and no orphans were left. **Not verified on the deployed
preview, which is not possible before merge.**

- **≤ 20 MB, faststart, plays:** 12.0 MB. `moov` is at byte 36 (before `mdat`), and a full `ffmpeg -f null`
  decode is clean.
  - Chromium: `canPlayType` → "probably". After `play()` it was at 3.97 s with 96.8 s buffered, from one
    `206` range response of 4,194,304 bytes (of 12.0 MB). It starts before the file has fully downloaded.
  - **Firefox: not tested**; there is no Firefox on CT110. H.264 High + AAC-LC in MP4 is a format Firefox
    plays. Please check once on the preview.
- **1280 px:** two columns. The text column is at x=88, 608 px wide (38rem); the video column is at x=744,
  448 px wide. After scrolling 1185 px the video section is still at top=24 (sticky). Sign in is in the left
  column, at the end of the text. Screenshots were checked.
- **375 px:** one column. The video is at top=138, the text at top=434, both 343 px wide. `scrollWidth` 375 =
  `innerWidth`, so there is no horizontal scroll.
- **Network, fresh load of `/tour`** (cache cleared, after a warm-up visit):
  - Document, styles, Google Fonts (css2 + 5 woff2, already there before this change), `/favicon.ico`,
    `/favicon.svg`, `/docs/help/help.md`, `/api/login-info`, and dev-only module requests (182, Vite).
  - Plus **`/videos/demo.webp` (25,486 B), the only new request**.
  - Zero requests for `demo.mp4` or `demo.vtt` until play. No iframe, no new third-party request, no new
    dependency. No console errors.
- **Captions:** the track is `disabled` until it is turned on. Turned on, all 68 cues load, and "Meet Swasthya
  Clinic in Puducherry.", "Mr. Rahman…" and "…seven demo ABHA IDs…" are among them. They render over the
  video (screenshot at 0:42).
- **Caching:** the unit test covers `/videos/demo.mp4` (video/mp4: no `private, no-store`, no Cache-Control
  added). The dev server itself answered the mp4 with Vite's `no-cache`; production headers come from the
  static host.
- **Withdraw dialog:** signed in as the doctor, opened Clarinda O'Connell (SWC-0901) → Withdraw sharing. The
  description reads exactly the Part C text. I closed it with Keep sharing; the only non-GET request in the pass
  was the sign-in `POST /api/session`. No tenant writes and no test data created, so nothing to clean up.
- **README (Part D):**
  - Relative links: `docs/README.md` and `CHANGELOG.md` exist.
  - Live links: `https://phoenix-clinic.lovable.app` and `/tour` → 200.
  - `lovable.dev` and the project link answer curl with 403 and `cf-mitigated: challenge` (Cloudflare's bot
    check), not a broken link. It's the same project id the old README had. **Please open it once in a browser.**
  - The "Tour and demo video" link shows the video only once Part B is merged and published.
- **Checks:** `test` 846/846, `tsc`, `build` pass (`.output/public/videos/demo.*` present). Lint 28 problems
  (22 errors, 6 warnings) before and after (baseline). `tour.tsx`, `cache-headers.test.ts` and
  `other-facilities.tsx` are prettier-clean. The Markdown docs weren't prettier-formatted on `main` either and
  were left hand-wrapped.

### Deviations

- Input folder `demo/` instead of `demo/final/` (see Input). Caption fixes beyond the three named ones are
  listed above.

### Proposed scar-tissue entry

None. Nothing non-obvious came up.
