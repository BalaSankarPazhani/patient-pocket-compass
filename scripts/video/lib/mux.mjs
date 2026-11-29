// The voiced take (spec 13 Part 1): the silent MP4 with each line at its step's start, never
// stretched. Node built-ins only.
//
// Bounded by construction: `apad` alone pads forever, and `-shortest` does not stop it when the
// video is stream-copied — on 29 Nov one mux ran 6+ minutes at 2 GB and filled the disk. So the
// audio is padded to the take's exact length (whole_dur) and trimmed to it, the output is cut at
// that length (-t), and the run is watched: over MUX_MAX_MS or past 3× the silent file, it is
// killed by PID and the recording stops.
import { spawn } from "node:child_process";
import { existsSync, statSync } from "node:fs";

export const MUX_MAX_MS = 60_000;
export const MUX_MAX_SIZE_FACTOR = 3;

/**
 * ffmpeg's arguments for a voiced take. `seconds` is the silent take's length (ffprobe);
 * `lines` are [{ file, startMs }]. Every audio path is bounded by `seconds`.
 */
export function muxArgs({ silent, out, seconds, lines }) {
  if (!(seconds > 0)) throw new Error("the voiced take needs the silent take's length");
  if (!lines.length) throw new Error("no voice lines to mix");
  const d = seconds.toFixed(3);
  const delays = lines.map(
    (l, i) => `[${i + 1}:a]adelay=${Math.max(0, Math.round(l.startMs))}:all=1[a${i}]`,
  );
  const mix =
    `${lines.map((_, i) => `[a${i}]`).join("")}amix=inputs=${lines.length}:normalize=0:duration=longest,` +
    `apad=whole_dur=${d},atrim=0:${d}[aout]`;
  return [
    "-hide_banner",
    "-loglevel",
    "error",
    "-y",
    "-i",
    silent,
    ...lines.flatMap((l) => ["-i", l.file]),
    "-filter_complex",
    [...delays, mix].join(";"),
    "-map",
    "0:v",
    "-map",
    "[aout]",
    "-c:v",
    "copy",
    "-c:a",
    "aac",
    "-b:a",
    "128k",
    "-ar",
    "48000",
    "-t",
    d,
    out,
  ];
}

/** Runs the mux under the guard; rejects (after killing ffmpeg by its PID) when it oversteps. */
export function runMux({ silent, out, seconds, lines, maxMs = MUX_MAX_MS, bin = "ffmpeg" }) {
  const limit = statSync(silent).size * MUX_MAX_SIZE_FACTOR;
  return new Promise((resolve, reject) => {
    const child = spawn(bin, muxArgs({ silent, out, seconds, lines }), {
      stdio: ["ignore", "ignore", "pipe"],
    });
    let stderr = "";
    let stopped = null;
    child.stderr.on("data", (b) => (stderr += b));
    const stop = (why) => {
      if (stopped) return;
      stopped = why;
      try {
        process.kill(child.pid, "SIGKILL");
      } catch {
        /* already gone */
      }
    };
    const started = Date.now();
    const watch = setInterval(() => {
      if (Date.now() - started > maxMs) stop(`ran over ${maxMs / 1000} s`);
      else if (existsSync(out) && statSync(out).size > limit)
        stop(`output passed ${MUX_MAX_SIZE_FACTOR}× the silent take (${statSync(out).size} bytes)`);
    }, 250);
    child.on("close", (code) => {
      clearInterval(watch);
      if (stopped) reject(new Error(`voice mux killed (pid ${child.pid}): ${stopped}`));
      else if (code !== 0)
        reject(new Error(`voice mux failed (${code}): ${stderr.trim().slice(0, 300)}`));
      else resolve();
    });
  });
}
