import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { muxArgs, runMux } from "./mux.mjs";

const lines = [
  { file: "/v/01-1-login.wav", startMs: 704 },
  { file: "/v/01-2-queue.wav", startMs: 5018 },
];

describe("the voiced take's mux is bounded (spec 13)", () => {
  it("has a length: audio padded to and trimmed at the take, output cut there, no -shortest", () => {
    const args = muxArgs({ silent: "/r/01.mp4", out: "/r/01.voiced.mp4", seconds: 28.07, lines });
    const filter = args[args.indexOf("-filter_complex") + 1];
    expect(filter).toContain("apad=whole_dur=28.070,atrim=0:28.070[aout]");
    expect(filter).toMatch(/\[1:a\]adelay=704:all=1\[a0\];\[2:a\]adelay=5018:all=1\[a1\]/);
    expect(filter).not.toMatch(/apad(?!=whole_dur)/); // never an unbounded apad
    expect(args[args.indexOf("-t") + 1]).toBe("28.070");
    expect(args).not.toContain("-shortest");
    expect(args.at(-1)).toBe("/r/01.voiced.mp4");
  });

  it("refuses to build without the take's length or any line", () => {
    expect(() => muxArgs({ silent: "a", out: "b", seconds: 0, lines })).toThrow(/length/);
    expect(() => muxArgs({ silent: "a", out: "b", seconds: 10, lines: [] })).toThrow(/no voice/);
  });

  it("kills a mux that runs too long, by its PID", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "mux-"));
    const silent = path.join(dir, "silent.mp4");
    writeFileSync(silent, "x".repeat(1000));
    // A stand-in "ffmpeg" that ignores its arguments and never ends (exec: the PID is the sleep).
    const forever = path.join(dir, "forever.sh");
    writeFileSync(forever, "#!/bin/sh\nexec sleep 30\n");
    chmodSync(forever, 0o755);
    await expect(
      runMux({
        silent,
        out: path.join(dir, "out.mp4"),
        seconds: 5,
        lines,
        maxMs: 300,
        bin: forever,
      }),
    ).rejects.toThrow(/killed \(pid \d+\): ran over 0.3 s/);
  });
});
