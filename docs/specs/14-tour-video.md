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
- [ ] `test`, `tsc`, `build` pass; lint ≤ baseline; changed code prettier-clean.
- [ ] Verified on the deployed preview is not possible before merge: verify on the dev server, and say so.

## Docs

- `CHANGELOG.md` under Unreleased: "The demo video on /tour" and the withdraw dialog wording.
- `docs/operations.md`: how to replace `demo.mp4` (re-encode settings, the 20 MB limit).
- Codio report below.

## Codio report

_(to fill in)_
