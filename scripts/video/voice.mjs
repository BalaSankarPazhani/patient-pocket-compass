#!/usr/bin/env node
// Spec 13 Part 1: splits Bala's voice files (~/phoenix-videos/voice/NN.mp3, one per video, a long
// pause between lines) into one WAV per line — voice/lines/NN-<n>-<step>.wav — and writes
// voice/lines/NN.json with each line's step and real duration, for record.mjs. The audio is only
// cut, never sped up, slowed or stretched. Stops, writing nothing for that video, if a file's
// line breaks don't match its lines in flows.mjs.
//
//   node scripts/video/voice.mjs [--voice DIR]
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { FLOWS } from "./flows.mjs";
import { parseSilences, splitLines } from "./lib/voice-split.mjs";

/** Silence: below -35 dB for at least 0.12 s (the line breaks are ≥ 0.83 s). */
const SILENCE = "silencedetect=noise=-35dB:d=0.12";

export const voiceDir = (args = process.argv.slice(2)) => {
  const i = args.indexOf("--voice");
  return i >= 0 ? args[i + 1] : path.join(os.homedir(), "phoenix-videos", "voice");
};
export const videoNumber = (flowId) => flowId.split("-")[0];

function duration(file) {
  const r = spawnSync(
    "ffprobe",
    ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file],
    {
      encoding: "utf8",
    },
  );
  return Number(r.stdout);
}

/** Splits one video's voice file; returns { ok, report, lines? }. */
export function splitFlow(flow, dir) {
  const nn = videoNumber(flow.id);
  const file = path.join(dir, `${nn}.mp3`);
  const total = duration(file);
  if (!Number.isFinite(total) || total <= 0)
    return { ok: false, report: `${nn}: ${file} missing or unreadable` };
  const stderr = spawnSync(
    "ffmpeg",
    ["-hide_banner", "-nostats", "-i", file, "-af", SILENCE, "-f", "null", "-"],
    {
      encoding: "utf8",
    },
  ).stderr;
  const steps = flow.steps.filter((s) => s.line);
  const r = splitLines({
    pauses: parseSilences(stderr, total),
    duration: total,
    count: steps.length,
  });
  if (!r.ok)
    return { ok: false, report: `${nn}: ${r.reason} (found ${r.breaks.join(", ") || "none"})` };
  const outDir = path.join(dir, "lines");
  mkdirSync(outDir, { recursive: true });
  const lines = steps.map((step, i) => {
    const span = r.lines[i];
    const name = `${nn}-${i + 1}-${step.key}.wav`;
    spawnSync("ffmpeg", [
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-i",
      file,
      "-ss",
      span.start.toFixed(3),
      "-to",
      span.end.toFixed(3),
      "-ac",
      "1",
      "-ar",
      "48000",
      "-c:a",
      "pcm_s16le",
      path.join(outDir, name),
    ]);
    return {
      key: step.key,
      line: step.line,
      file: name,
      seconds: +duration(path.join(outDir, name)).toFixed(3),
    };
  });
  writeFileSync(
    path.join(outDir, `${nn}.json`),
    `${JSON.stringify({ flow: flow.id, source: `${nn}.mp3`, lines }, null, 2)}\n`,
  );
  return {
    ok: true,
    lines,
    report: `${nn}: ${lines.length} lines, breaks ${r.breaks.join(", ") || "—"} → ${lines.map((l) => l.seconds.toFixed(2)).join(" + ")} s`,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const dir = voiceDir();
  let failed = 0;
  for (const flow of FLOWS) {
    const r = splitFlow(flow, dir);
    console.log(r.report);
    if (!r.ok) failed += 1;
  }
  if (failed) {
    console.error(
      `\n${failed} video(s) didn't split: nothing guessed. Fix the audio or the lines and run again.`,
    );
    process.exit(1);
  }
}
