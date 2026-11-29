#!/usr/bin/env node
// Spec 13 Part 4: the demo video. Bala's part1/part5/part6 over Phoenix cards, the voiced clips
// between them, 0.5 s crossfades, every segment's loudness matched (two-pass loudnorm, −16 LUFS).
// Node built-ins, ffmpeg and one headless Chromium (localhost only) for the cards.
//
//   node --experimental-websocket scripts/video/demo.mjs [--run <final takes>] [--out <dir>] [--plan]
//
// --plan prints each part's trimmed length and numbered pauses (to set TIMING) and builds nothing.
// Output: <out>/phoenix-demo.mp4 (1920×1080, 30 fps, H.264 + AAC). Never commit it.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

import { launch } from "./lib/cdp.mjs";
import {
  FADE_S,
  PART_PAD_S,
  SEGMENTS,
  cardHtml,
  cueTimes,
  speechSpan,
  totalSeconds,
  xfadeOffsets,
} from "./lib/demo-plan.mjs";
import { parseSilences } from "./lib/voice-split.mjs";

/**
 * When the cards change, as pause numbers in each trimmed recording (`--plan` lists them; 0 is the
 * first pause inside the speech). part1: card 1b, card 1c and the queue still each start after
 * the named pause. part5: the six lines appear one at a time (-1 = at the start). part6: the
 * second line appears after the named pause.
 */
export const TIMING = {
  part1: { "1b": 1, "1c": 3, queue: 4 },
  part5: [-1, 1, 3, 6, 8, 11],
  part6: 0,
};

const HOME = os.homedir();
const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : def;
};
const RUN = path.resolve(opt("--run", path.join(HOME, "phoenix-videos", "final-2026-11-29")));
const VOICE = path.join(HOME, "phoenix-videos", "voice");
const OUT = path.resolve(opt("--out", path.join(HOME, "phoenix-videos", "demo")));
const WORK = path.join(OUT, "work");
const PLAN_ONLY = args.includes("--plan");
const LOUD = "I=-16:TP=-1.5:LRA=11";

/** ffmpeg, bounded: killed (SIGKILL, by its PID) past `maxS` seconds. */
function ff(argv, maxS = 300) {
  return execFileSync("ffmpeg", ["-hide_banner", "-nostats", "-y", ...argv], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout: maxS * 1000,
    killSignal: "SIGKILL",
    maxBuffer: 64 * 1024 * 1024,
  });
}
/** ffmpeg's stderr (where its filters report), bounded the same way. */
function stderrOf(argv, maxS = 120) {
  const r = execFileSync(
    "sh",
    ["-c", 'ffmpeg -hide_banner -nostats "$@" 2>&1 >/dev/null', "sh", ...argv],
    {
      encoding: "utf8",
      timeout: maxS * 1000,
      killSignal: "SIGKILL",
      maxBuffer: 64 * 1024 * 1024,
    },
  );
  return r;
}
const probe = (f) =>
  Number(
    execFileSync("ffprobe", [
      "-v",
      "error",
      "-show_entries",
      "format=duration",
      "-of",
      "csv=p=0",
      f,
    ])
      .toString()
      .trim(),
  );

/** The second pass's loudnorm filter, from a first-pass measurement of `input` under `pre`. */
function loudnorm(input, pre = "") {
  const err = stderrOf([
    "-i",
    input,
    "-vn",
    "-af",
    `${pre}${pre ? "," : ""}loudnorm=${LOUD}:print_format=json`,
    "-f",
    "null",
    "-",
  ]);
  const m = JSON.parse(err.slice(err.lastIndexOf("{"), err.lastIndexOf("}") + 1));
  return (
    `loudnorm=${LOUD}:measured_I=${m.input_i}:measured_TP=${m.input_tp}:measured_LRA=${m.input_lra}` +
    `:measured_thresh=${m.input_thresh}:offset=${m.target_offset}:linear=true`
  );
}

/** A part: its file, speech span (silencedetect, as voice.mjs) and the trimmed length. */
function partInfo(id) {
  const file = ["mp3", "m4a", "wav", "aac", "ogg", "opus"]
    .map((x) => path.join(VOICE, `${id}.${x}`))
    .find((f) => existsSync(f));
  if (!file) throw new Error(`missing ${id} in ${VOICE}`);
  const duration = probe(file);
  const err = stderrOf(["-i", file, "-af", "silencedetect=noise=-35dB:d=0.3", "-f", "null", "-"]);
  const span = speechSpan(parseSilences(err, duration), duration);
  return { id, file, duration, ...span, speech: span.to - span.from };
}

// Render every card state to PNG in one Chromium, from a page served on 127.0.0.1.
async function renderCards(states) {
  const pages = new Map(states.map((s) => [`/${s.name}.html`, cardHtml(s.kind, s.shown)]));
  const server = http.createServer((req, res) => {
    const html = pages.get(req.url);
    res.writeHead(html ? 200 : 404, { "content-type": "text/html; charset=utf-8" });
    res.end(html ?? "");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  const browser = await launch();
  try {
    const { session } = browser;
    await session.send("Page.enable");
    await session.send("Emulation.setDeviceMetricsOverride", {
      width: 1920,
      height: 1080,
      deviceScaleFactor: 1,
      mobile: false,
    });
    for (const s of states) {
      const loaded = new Promise((r) => {
        const off = session.on("Page.loadEventFired", () => {
          off();
          r();
        });
      });
      await session.send("Page.navigate", { url: `http://127.0.0.1:${port}/${s.name}.html` });
      await loaded;
      await session.send("Runtime.evaluate", {
        expression: "document.fonts.ready.then(() => document.fonts.size)",
        awaitPromise: true,
      });
      const shot = await session.send("Page.captureScreenshot", { format: "png" });
      writeFileSync(path.join(WORK, `${s.name}.png`), Buffer.from(shot.data, "base64"));
    }
  } finally {
    await browser.close();
    server.close();
  }
}

/** A part's audio: speech trimmed, PART_PAD_S of silence each side, loudness matched, 48 kHz stereo. */
function partAudio(p) {
  const trim = `atrim=${Math.max(0, p.from - 0.15).toFixed(3)}:${Math.min(p.duration, p.to + 0.15).toFixed(3)},asetpts=PTS-STARTPTS`;
  const norm = loudnorm(p.file, trim);
  const out = path.join(WORK, `${p.id}.wav`);
  const lead = Math.round((PART_PAD_S - 0.15) * 1000);
  const length = (p.speech + 2 * PART_PAD_S).toFixed(3);
  ff([
    "-i",
    p.file,
    "-af",
    `${trim},${norm},aresample=48000,asetpts=N/SR/TB,adelay=${lead}:all=1,apad=whole_dur=${length}`,
    "-ac",
    "2",
    "-c:a",
    "pcm_s16le",
    out,
  ]);
  return { wav: out, seconds: Number(length), offset: PART_PAD_S };
}

/** A still-image segment: [{png, until}] in order (the last runs to `seconds`) with `wav`. */
function stillSegment(name, frames, wav, seconds) {
  const list = path.join(WORK, `${name}.txt`);
  let t = 0;
  const lines = [];
  for (const f of frames) {
    const end = Math.min(f.until ?? seconds, seconds);
    lines.push(`file '${f.png}'`, `duration ${(end - t).toFixed(3)}`);
    t = end;
  }
  lines.push(`file '${frames.at(-1).png}'`);
  writeFileSync(list, `${lines.join("\n")}\n`);
  const out = path.join(WORK, `${name}.mp4`);
  ff([
    "-f",
    "concat",
    "-safe",
    "0",
    "-i",
    list,
    "-i",
    wav,
    "-vf",
    "fps=30,scale=1920:1080,format=yuv420p",
    "-c:v",
    "libx264",
    "-preset",
    "medium",
    "-crf",
    "16",
    "-c:a",
    "aac",
    "-b:a",
    "192k",
    "-ar",
    "48000",
    "-t",
    seconds.toFixed(3),
    out,
  ]);
  return out;
}

/** A clip segment: the voiced take, its sound loudness-matched. */
function clipSegment(id) {
  const src = path.join(RUN, `${id}.voiced.mp4`);
  if (!existsSync(src)) throw new Error(`missing ${src}`);
  const seconds = probe(src);
  const out = path.join(WORK, `${id}.mp4`);
  ff([
    "-i",
    src,
    "-af",
    `${loudnorm(src)},aresample=48000`,
    "-ac",
    "2",
    "-vf",
    "fps=30,format=yuv420p",
    "-c:v",
    "libx264",
    "-preset",
    "medium",
    "-crf",
    "16",
    "-c:a",
    "aac",
    "-b:a",
    "192k",
    "-t",
    seconds.toFixed(3),
    out,
  ]);
  return { file: out, seconds: probe(out) };
}

async function main() {
  const parts = Object.fromEntries(["part1", "part5", "part6"].map((id) => [id, partInfo(id)]));
  const slots = { part1: 40, part5: 40, part6: 20 };
  for (const p of Object.values(parts)) {
    console.log(
      `${p.id}: ${path.basename(p.file)} ${p.duration.toFixed(2)} s, speech ${p.speech.toFixed(2)} s ` +
        `(slot ~${slots[p.id]} s${p.speech > slots[p.id] ? `, over by ${(p.speech - slots[p.id]).toFixed(1)} s` : ""})`,
    );
    if (PLAN_ONLY)
      p.pauses.forEach((x, i) =>
        console.log(
          `   pause ${i}: ${x.start.toFixed(2)}–${x.end.toFixed(2)} (${(x.end - x.start).toFixed(2)} s)`,
        ),
      );
  }
  if (PLAN_ONLY) return;

  rmSync(WORK, { recursive: true, force: true });
  mkdirSync(WORK, { recursive: true });

  // Cards.
  const states = [
    { name: "card-1a", kind: "1a" },
    { name: "card-1b", kind: "1b" },
    { name: "card-1c", kind: "1c" },
    ...[1, 2, 3, 4, 5, 6].map((n) => ({ name: `card-5-${n}`, kind: "5", shown: n })),
    { name: "card-6-0", kind: "6", shown: 0 },
    { name: "card-6-1", kind: "6", shown: 1 },
  ];
  await renderCards(states);
  console.log(`cards: ${states.length} rendered`);
  const png = (n) => path.join(WORK, `${n}.png`);

  // The queue still: clip 01 after sign-in, as the queue step ends.
  const cues = JSON.parse(readFileSync(path.join(RUN, "01-desk-day.cues.json"), "utf8")).steps;
  const queue = cues.find((c) => c.key === "queue");
  ff([
    "-ss",
    (queue.end - 0.4).toFixed(2),
    "-i",
    path.join(RUN, "01-desk-day.mp4"),
    "-frames:v",
    "1",
    png("queue-still"),
  ]);

  // Segments.
  const segs = [];
  for (const s of SEGMENTS) {
    if (s.kind === "clip") {
      segs.push({ id: s.id, ...clipSegment(s.id) });
      continue;
    }
    const p = parts[s.id];
    const a = partAudio(p);
    const at = (t) => a.offset + t; // speech time → segment time
    let frames;
    if (s.id === "part1") {
      const [b, c, q] = cueTimes(p.pauses, [
        TIMING.part1["1b"],
        TIMING.part1["1c"],
        TIMING.part1.queue,
      ]);
      frames = [
        { png: png("card-1a"), until: at(b) },
        { png: png("card-1b"), until: at(c) },
        { png: png("card-1c"), until: at(q) },
        { png: png("queue-still") },
      ];
    } else if (s.id === "part5") {
      const times = TIMING.part5.map((i) => (i < 0 ? 0 : cueTimes(p.pauses, [i])[0]));
      frames = times.map((t, k) => ({
        png: png(`card-5-${k + 1}`),
        until: k + 1 < times.length ? at(times[k + 1]) : undefined,
      }));
    } else {
      const [t] = cueTimes(p.pauses, [TIMING.part6]);
      frames = [{ png: png("card-6-0"), until: at(t) }, { png: png("card-6-1") }];
    }
    segs.push({ id: s.id, file: stillSegment(s.id, frames, a.wav, a.seconds), seconds: a.seconds });
  }
  for (const s of segs) console.log(`  ${s.id.padEnd(26)} ${s.seconds.toFixed(2)} s`);

  // Join: video xfade and audio acrossfade, 0.5 s each.
  const durations = segs.map((s) => s.seconds);
  const offsets = xfadeOffsets(durations);
  const v = [];
  const au = [];
  let lastV = "[0:v]";
  let lastA = "[0:a]";
  for (let i = 1; i < segs.length; i++) {
    const nv = i === segs.length - 1 ? "[v]" : `[v${i}]`;
    const na = i === segs.length - 1 ? "[a]" : `[a${i}]`;
    v.push(
      `${lastV}[${i}:v]xfade=transition=fade:duration=${FADE_S}:offset=${offsets[i - 1]}${nv}`,
    );
    au.push(`${lastA}[${i}:a]acrossfade=d=${FADE_S}:c1=tri:c2=tri${na}`);
    lastV = nv;
    lastA = na;
  }
  // Video and audio are joined in separate passes, then muxed: one graph pulling both from ten
  // inputs stalled (29 Nov).
  const final = path.join(OUT, "phoenix-demo.mp4");
  const total = totalSeconds(durations).toFixed(3);
  const joinedVideo = path.join(WORK, "joined-video.mp4");
  const joinedAudio = path.join(WORK, "joined-audio.wav");
  const inputs = segs.flatMap((s) => ["-i", s.file]);
  ff(
    [
      ...inputs,
      "-filter_complex",
      v.join(";"),
      "-map",
      "[v]",
      "-an",
      "-c:v",
      "libx264",
      "-preset",
      "medium",
      "-crf",
      "18",
      "-pix_fmt",
      "yuv420p",
      "-r",
      "30",
      "-t",
      total,
      joinedVideo,
    ],
    1200,
  );
  ff([
    ...inputs,
    "-filter_complex",
    [...au, `[a]apad=whole_dur=${total}[aout]`].join(";"),
    "-map",
    "[aout]",
    "-vn",
    "-c:a",
    "pcm_s16le",
    "-t",
    total,
    joinedAudio,
  ]);
  ff([
    "-i",
    joinedVideo,
    "-i",
    joinedAudio,
    "-map",
    "0:v",
    "-map",
    "1:a",
    "-c:v",
    "copy",
    "-c:a",
    "aac",
    "-b:a",
    "192k",
    "-ar",
    "48000",
    "-movflags",
    "+faststart",
    "-t",
    total,
    final,
  ]);
  const length = probe(final);
  // Sound and picture must end together (a short part track once cut 2 s of audio, 29 Nov).
  const streams = execFileSync("ffprobe", [
    "-v",
    "error",
    "-show_entries",
    "stream=codec_type,duration",
    "-of",
    "csv=p=0",
    final,
  ])
    .toString()
    .trim()
    .split("\n")
    .map((l) => l.split(","));
  const dur = (type) => Number(streams.find(([t]) => t === type)?.[1]);
  if (Math.abs(dur("video") - dur("audio")) > 0.1)
    throw new Error(`audio ${dur("audio")} s and video ${dur("video")} s differ`);
  const loud = stderrOf([
    "-i",
    final,
    "-vn",
    "-af",
    "loudnorm=print_format=summary",
    "-f",
    "null",
    "-",
  ]);
  const integrated = /Input Integrated:\s+(-?[0-9.]+)/.exec(loud)?.[1];
  const m = Math.floor(length / 60);
  console.log(
    `\n${final}\n${m}:${(length - m * 60).toFixed(1).padStart(4, "0")} (${length.toFixed(2)} s; planned ${totalSeconds(durations).toFixed(2)} s) · ${integrated} LUFS`,
  );
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
