# Spec 13 — Final videos: voice-over, Show me, and the demo video

Branch `stage13-final-videos` from `github/main` (0.20.0). Written by Claudio, 29 Nov.

The submission needs a demo video of **at most 5 minutes** on Google Drive, open to anyone with the link. The
judges weigh the **business use case** most. This spec turns the Spec 11 recorder's clips into:

- the final voiced clips;
- the Show me panel's videos;
- one 4½-minute demo video.

There is no app logic in this spec. The rules from CLAUDE.md, Spec 11 and Spec 12 all apply:

- no new packages;
- one Chromium at a time, killed by exact PID;
- clean up by manifest;
- never commit the full-size videos.

Commits are `stage13(<task>)`.

## Part 1 — Voice-over pipeline

Bala's recordings (ElevenLabs) are in `~/phoenix-videos/voice/01.mp3, 02.mp3, 03.mp3, 04.mp3, 05.mp3, 06.mp3,
07a.mp3, 07b.mp3, 07c.mp3`.
- Each is the whole paragraph of that video's lines from `flows.mjs`.
- Some names are **spelled phonetically in the audio** (for example "Mah-rah-gah-thum"). The captions keep the
  real spellings from `flows.mjs`; never caption from the audio.

Add `scripts/video/voice.mjs` and wire it into `record.mjs`:

1. **Split** each MP3 into its lines at the pauses between sentences (`silencedetect`). Each line's sentence count
   comes from `flows.mjs`. If a video's split doesn't produce its line count, **stop and report which video and
   what you found.** Don't guess.
2. **Fit the screen to the voice, never the voice to the screen.** The audio is never sped up, slowed down or
   time-stretched. Each step's hold is at least its line's real duration + 0.3 s. Each line starts when its step
   starts.
3. **A line longer than its step:** lengthen that step's hold in the take. If that pushes a video past
   **29.5 s**, don't trim; report the line and the overrun, and Claudio shortens the text for Bala to re-record.
4. **Output:** for each clip, a voiced MP4 (H.264 + AAC, 1920×1080, 30 fps) next to the silent one.
5. **Captions** stay on by default in the app, even with sound.

## Part 2 — Final takes

- Record all nine flows again with `DEMO_CLOCK_START=11:00` on the dev server, voiced.
- Seed the scene the way `nightly.mjs` does, as a fixed 11:00 scene, not relative to the real clock.
- After the run, clean up by manifest and leave the tenant as the nightly job would.
- Report each video's final length (all ≤ 29.5 s), and any step whose hold had to grow for its line.

## Part 3 — Show me uses the voiced clips

- Re-encode the voiced takes for the app with `scripts/video/web.mjs`: 1280×720, captions, posters.
- Replace `public/videos/`.
- The panel still loads nothing until it opens, and nothing plays until the viewer presses play. Sound is on by
  default once they press play.
- Check one video in Firefox and Chromium: the sound plays, the captions show, and the network tab is quiet until
  the panel opens.

## Part 4 — The demo video (≤ 5:00)

Output: `~/phoenix-videos/demo/phoenix-demo.mp4`, 1920×1080, 30 fps, H.264 + AAC. Normalise loudness so Bala's
voice and the clips sound alike (two-pass `loudnorm` to about −16 LUFS). Don't commit it; Bala uploads it.

**Bala's recordings** (phone, any common format) will be in `~/phoenix-videos/voice/part1.*`, `part5.*`,
`part6.*`. Convert them as they are; trim only leading and trailing silence. If a part is longer than its slot
below, **report it**; don't speed it up.

**Order and sources:**

| # | Part | Target | Picture | Sound |
|---|------|--------|---------|-------|
| 1 | The clinic and its problem | ~0:40 | Three title cards (below), then a still of the queue | `part1` |
| 2 | A morning at Swasthya | ~1:35 | Voiced clips 01, 03, 04, 05 | the clips |
| 3 | Records from another hospital | ~0:50 | Voiced clips 07b, 07c | the clips |
| 4 | What the owner sees | ~0:27 | Voiced clip 06 | the clips |
| 5 | Under the hood | ~0:40 | One FHIR card, lines revealed in time with the words (below) | `part5` |
| 6 | Try it yourself | ~0:20 | The closing card (below) | `part6` |

- **Transitions:** a 0.5 s crossfade between parts and between clips. No music, no other effects.
- **Total:** at most **5:00**. Aim for about 4:35. If it's over, report the parts' lengths before cutting anything.

**Title cards.** Render them as HTML pages to PNG in headless Chromium, 1920×1080, in Phoenix's own look: the
maroon, cream and kolam border, and the app's fonts. Hold each card for its part's audio. Words exactly as below:

- **Card 1a:** "One doctor. One front desk. A paper register."
- **Card 1b:** "The queue is shouted across the room · Follow-ups are forgotten · No history across visits ·
  Prescription slips are easy to fake"
- **Card 1c:** "Phoenix — the clinic's day, on FHIR" with the Phoenix mark. Then the queue still (a frame of
  clip 01 after sign-in) for the rest of `part1`.
- **Card 5**, one line at a time, timed to `part5`'s sentences with `silencedetect`, as in Part 1:
  - "Plain FHIR R4 on the challenge server — no other database"
  - "The whole queue: one search · about 10 KB on the wire"
  - "Finishing a visit: one transaction"
  - "Every prescription: a signed Provenance, checkable at /verify"
  - "Records from another hospital: a FHIR Consent, checked on every read"
  - "The FHIR token never reaches the browser"
- **Card 6:** "phoenix-clinic.lovable.app" in large type, then "Demo passwords on the sign-in page ·
  Show me on every page · 7 demo ABHAs in Help".

Use synthetic demo data only, on every frame (that's all the recorder uses).

## Part 5 — Docs

- `operations.md`:
  - **Fix the `seed-demo-history.mjs` row.** It still says to re-seed after a few days with `--clear`. Say
    instead: never re-seed; the nightly job fills each closed day, and a fresh seed would reuse MRNs the app has
    handed out. `--clear` only to remove the demo entirely.
  - Add "Making the demo video" (voice files → `record.mjs` → `demo.mjs`).
- CHANGELOG under Unreleased: "Show me videos with voice-over".
- Fill in the Codio report.

## Order and checkpoints

1. **Part 5's docs fix and Part 1:** push and report. If a split fails, stop there.
2. **Parts 2 and 3:** push and report. Bala merges and publishes the voiced Show me.
3. **Part 4:** once Bala's three recordings are in `voice/`, build the video and report its length and the path.

Bala and Claudio watch the video before Bala uploads it.

## Codio report

*(Codio fills this in, one section per checkpoint.)*

### Checkpoint 1 — Part 5's docs fix, Part 1, demo days (29 Nov)

- **Docs fix:** operations.md's `seed-demo-history.mjs` row says never re-seed (the nightly fills each closed day;
  a fresh seed would reuse MRNs); `--clear` only to remove the demo entirely.
- **Narration:** `flows.mjs` lines as recorded (appendix, plus Bala's 07a and 07c wording: "they", "The patient can
  withdraw sharing at any time.").
- **Splitter (Bala's rule):** `voice.mjs` cuts at pauses ≥ 0.7 s and needs exactly lines − 1 of them, else it stops.
  All nine split on the second recording set (no titles). The first set (spoken titles, short pauses) failed on 04
  and 07b at every threshold; reported, and Bala re-recorded.
- **record.mjs:** a step's time, action included, is ≥ its line + 0.3 s; each line is mixed in at its step's start,
  never stretched; `<id>.voiced.mp4` beside the silent take.
- **Demo days (deviation approved by Bala):** past demo scenes are removed, not kept as history; judges' visits are
  still closed. One-off after a dry run: 25 Nov 94 deleted, topped up 19 → 31; 26 Nov 0 deleted (27 ≥ target 26);
  27 Nov 78 deleted, 15 → 27; 28 Nov 78 deleted, 23 → 35 (10 new patients SWC-0619–0628, 161 resources).

### Checkpoint 2 — Parts 2 and 3 (29 Nov)

**Final takes** (`~/phoenix-videos/final-2026-11-29/`, `DEMO_CLOCK_START=11:00`, the nightly's fixed 11:00 scene):

| Take | Length | Holds that grew for the line |
|---|---|---|
| 01 | 28.23 s | queue +2.4, check in +1.7 |
| 02 | 15.10 s | open +0.3, list +0.5 |
| 03 | 20.20 s | open +0.1, vitals +2.1, reminders +1.6 |
| 04 | 23.53 s | dose +0.2, reminder +1.0 |
| 05 | 24.97 s | slip +2.6, verify +0.6, valid +2.6 |
| 06 | 25.03 s | — |
| 07a | 27.17 s | open +1.2 |
| 07b | 30.80 s (limit raised to 31.5 s by Bala; agreed hold 1000 → 800 ms) | found +3.2, choices +4.3 |
| 07c | 19.90 s | withdraw +0.1, ended +0.9 |

- **Incidents:** the first voiced runs hung in the mux (`apad` without a length; `-shortest` doesn't stop it with
  `-c:v copy`), filling the disk, then memory. Fixed: padded and trimmed to the take's ffprobe length, `-t`, no
  `-shortest`, killed by PID past 60 s or 3× the silent file (`lib/mux.mjs`, tested). 07c first failed on the demo
  clock ("Sharing ended" for the desk's 11:00:29 consent at the doctor's fresh 11:00); fixed in the app (D-048a,
  released as 0.20.1).
- **Cleanup:** every run cleaned up by its manifest after a dry run (run 1513, 1519, final 01, 02–07c, 07a–07c);
  the scene re-seeded at 11:00; 0 ZZTest patients, no local holder of `eliseo.nader@sbx`, ABHAs free 7/7.
- **Show me:** `web.mjs` encodes `<id>.voiced.mp4` with its AAC (96 kb/s); `public/videos/` replaced (6.8 MB for
  nine). The release commit for 0.20.1 picked these files up from the working copy; this branch's encodes are
  byte-identical.
- **Checked in Chromium and Firefox** (dev server, front desk, the queue's panel): 0 requests in 4 s before the
  panel opens; on open only the two posters and caption files (the MP4 loads on play); playing: unmuted at
  volume 1, audio decoded (Chromium 34 KB decoded; Firefox `mozHasAudio`), captions `showing` with the current cue;
  no console errors.
- **Proposed scar-tissue entry:** ffmpeg `apad` with no length + `-shortest` + `-c:v copy` never ends — pad to
  `whole_dur` from ffprobe, `-t`, and a watchdog that kills by PID; background helper loops need their PID
  recorded and killed. Also: Node 20 `writeHead(rawHeaders)` after any `setHeader` (Vite's CORS in dev) keeps only
  the last `Set-Cookie` — send one cookie per response.

### Checkpoint 3 — Part 4 (29 Nov)

- **Output:** `~/phoenix-videos/demo/phoenix-demo.mp4` — **4:39.2** (279.2 s; aim 4:35, cap 5:00), 1920×1080,
  30 fps, H.264 + AAC 48 kHz stereo, 21 MB, −16.4 LUFS overall (−16.1 to −17.1 per stretch). Not committed.
- **Parts against their slots** (speech after trimming leading and trailing silence; not sped up):

  | Part | Speech | Slot | In the video |
  |---|---|---|---|
  | part1 | 40.0 s | ~0:40 | 41.5 s |
  | part5 | 45.6 s | ~0:40 | **47.1 s — 5.6 s over its slot** |
  | part6 | 20.9 s | ~0:20 | 22.4 s |

  Clips: 01 28.2, 03 20.2, 04 23.5, 05 25.0, 07b 30.8, 07c 19.9, 06 25.0 s. Each part carries 0.75 s of silence
  each side so the crossfades never touch speech; every clip has ≥ 0.69 s before its first line and ≥ 1.2 s after
  its last.
- **Card timing** (from Bala's wording in the demo doc): each sentence's character position, spread over the
  speaking time, snapped to a pause ≥ 0.3 s within 1 s, else a breath ≥ 0.2 s within 0.5 s (pauses < 0.2 s
  apart count as one). In the video: part1 1a 0:00.0, 1b 0:18.1 (pause), 1c 0:30.3 (breath), queue still 0:38.3
  (pause); part5 lines 1–6 at 3:30.2, 3:38.4 (breath), 3:50.6, 3:56.2, 4:03.1, 4:08.4 (pauses); part6 second line
  4:22.7 (pause).
- **Deviations:** within part1, part5 and part6 the cards change with a cut (the crossfades are between parts and
  clips). The join is two passes (video, then audio) and a mux: one graph for both stalled for 15 minutes. Audio is
  padded (bounded, `whole_dur`) to the picture's length: nine `acrossfade`s lose ~0.03 s each.

## Appendix — Narration as recorded (29 Nov)

Update `flows.mjs` so each step's line matches what Bala recorded. These are the **real spellings** for the
captions; the audio uses phonetic names, which don't matter for captions. `[step]` marks where each line starts.
Lines not listed are unchanged.

- **03 [open]:** "Dr. Anu opens Fathima Beevi, here for her diabetes follow-up."
- **07a [details]:** "Name, sex, date of birth, address — and his ABHA ID, the Indian national health ID, if he has one."
- **07b** (4 lines):
  - [found] "The ABHA ID shows they have records at another hospital — Phoenix shows only that they exist."
  - [code] "To share them, the patient needs a code sent to their phone."
  - [choices] "They then choose what to share — everything, recent only, or just their basic details."
  - [agreed] "The patient then agrees. Sharing is time-limited, for treatment only."
- **07c** (3 lines):
  - [panel] "The doctor sees their hospital records in their own panel, kept apart from the clinic's notes."
  - [withdraw] "The doctor can withdraw sharing at any time." *(Bala may re-record this one as "The patient can
    withdraw…"; if `07c.mp3` changes, use whichever the audio says.)*
  - [ended] "Access ends at once. Anything already copied into the notes stays."

Sentence counts per line are unchanged everywhere, so the split rule in Part 1 still holds.
