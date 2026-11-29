#!/usr/bin/env node
// Spec 12 A7 / spec 13 Part 3: the in-app "Show me" videos. Takes recorder runs
// (~/phoenix-videos/<run>/), the later run winning for a video recorded twice, and writes web
// encodes to public/videos/: <id>.mp4 (the voiced take <id>.voiced.mp4: 1280×720, H.264 CRF 26,
// AAC 96 kb/s, fast start), <id>.webp (the poster, 1280×720) and <id>.vtt (the captions, from the
// .srt). A run without a voiced take doesn't count for that video. Swapping in the final takes is the same command with
// the new run — see scripts/video/README.md.
//
//   node scripts/video/web.mjs ~/phoenix-videos/2026-11-25-2110 ~/phoenix-videos/2026-11-25-2151
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { srtToVtt } from "./lib/vtt.mjs";

/** The videos the app shows (src/lib/show-me.ts). */
export const WEB_VIDEOS = [
  "01-desk-day",
  "02-follow-up-calls",
  "03-doctor-fathima",
  "04-finish-visit",
  "05-checkout-print-verify",
  "06-practice",
  "07a-register",
  "07b-consent-desk",
  "07c-consent-doctor",
];

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const out = path.join(root, "public", "videos");
const runs = process.argv.slice(2);
if (!runs.length) {
  console.error("usage: node scripts/video/web.mjs <run dir> [<later run dir> …]");
  process.exit(2);
}
mkdirSync(out, { recursive: true });

const ff = (args) => execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args]);
let missing = 0;
for (const id of WEB_VIDEOS) {
  const run = [...runs].reverse().find((r) => existsSync(path.join(r, `${id}.voiced.mp4`)));
  if (!run) {
    console.error(`missing ${id}`);
    missing += 1;
    continue;
  }
  const src = (ext) => path.join(run, `${id}${ext}`);
  ff([
    "-i",
    src(".voiced.mp4"),
    "-vf",
    "scale=1280:720:flags=lanczos",
    "-c:v",
    "libx264",
    "-preset",
    "slow",
    "-crf",
    "26",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-b:a",
    "96k",
    "-movflags",
    "+faststart",
    path.join(out, `${id}.mp4`),
  ]);
  ff([
    "-i",
    src(".poster.png"),
    "-vf",
    "scale=1280:720:flags=lanczos",
    "-c:v",
    "libwebp",
    "-quality",
    "80",
    path.join(out, `${id}.webp`),
  ]);
  writeFileSync(path.join(out, `${id}.vtt`), srtToVtt(readFileSync(src(".srt"), "utf8")));
  const kb = (f) => Math.round(statSync(path.join(out, f)).size / 1024);
  console.log(
    `${id}  from ${path.basename(run)}  mp4 ${kb(`${id}.mp4`)} KB  poster ${kb(`${id}.webp`)} KB`,
  );
}
process.exit(missing ? 1 : 0);
