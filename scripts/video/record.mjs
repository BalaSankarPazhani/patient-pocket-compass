#!/usr/bin/env node
// Records the help videos (spec 11): one headless Chromium over CDP, one MP4 per flow, plus an
// SRT and cues for the voice-over, a poster PNG and a manifest of what the run wrote.
//
//   bun run dev --host 0.0.0.0                  # with .env.local sourced, in another shell
//   node scripts/video/voice.mjs                 # first: split the voice files into lines
//   node --experimental-websocket scripts/video/record.mjs [flow…|all] [--out DIR] [--silent]
//
// Voiced by default (spec 13): each step lasts at least its line's real length + 0.3 s, action
// included, and the take gets <id>.voiced.mp4 (H.264 + AAC) next to the silent <id>.mp4, each line
// starting when its step starts. --silent records without voice (words ÷ 2.6 s as before).
//
// Flows by id or number prefix: `all`, `01`, `05-checkout-print-verify`, `07a`, `07` (all three) …
// Default output: ~/phoenix-videos/<YYYY-MM-DD-HHMM>/ (clinic time), outside the repo.
// Node built-ins only; needs `ffmpeg` and Debian `chromium` on PATH.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { FLOWS, words } from "./flows.mjs";
import { connect, launch, leftoverChromium } from "./lib/cdp.mjs";
import { Page, sleep } from "./lib/page.mjs";

const BASE = "http://localhost:8080"; // the only place CLAUDE.md allows --no-sandbox
const WORDS_PER_SECOND = 2.6;
/** The screen stays on a step at least this long after its line ends (spec 13). */
const AFTER_LINE_MS = 300;
const VOICE_LINES = path.join(os.homedir(), "phoenix-videos", "voice", "lines");
const MAX_SECONDS = 29.5;
const LEAD_IN_MS = 700;
const TAIL_MS = 900;
const FADE = 0.3;

// Dev-only chrome the live app doesn't have. Nothing that belongs to the app.
const HIDE_CSS = `
  .tsqd-parent-container, .tsqd-open-btn-container, .TanStackRouterDevtools,
  [class*="TanStackRouterDevtools"], #tanstack-devtools, [data-tanstack-devtools],
  tanstack-devtools, vite-error-overlay { display: none !important; }
  html, body { scrollbar-width: none !important; }
  ::-webkit-scrollbar { display: none !important; width: 0 !important; height: 0 !important; }
`;

const pad = (n, w = 2) => String(n).padStart(w, "0");
function clinicStamp(d = new Date()) {
  const w = new Date(d.getTime() + 330 * 60_000);
  return `${w.getUTCFullYear()}-${pad(w.getUTCMonth() + 1)}-${pad(w.getUTCDate())}-${pad(w.getUTCHours())}${pad(w.getUTCMinutes())}`;
}

function parseArgs() {
  const args = process.argv.slice(2);
  let out = null;
  let silent = false;
  const picks = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--out") out = args[++i];
    else if (args[i] === "--silent") silent = true;
    else picks.push(args[i]);
  }
  const wanted =
    !picks.length || picks.includes("all")
      ? FLOWS
      : picks.flatMap((p) => {
          // An exact id, a prefix before "-" ("01", "07a"), or a number for a group ("07").
          const exact = FLOWS.filter((x) => x.id === p || x.id.startsWith(`${p}-`));
          const group = FLOWS.filter((x) => new RegExp(`^${p}[a-z]-`).test(x.id));
          const f = exact.length ? exact : group;
          if (!f.length) {
            throw new Error(`unknown flow ${p} (have ${FLOWS.map((x) => x.id).join(", ")})`);
          }
          return f;
        });
  return {
    flows: wanted,
    silent,
    out: path.resolve(out ?? path.join(os.homedir(), "phoenix-videos", clinicStamp())),
  };
}

const freeM = () => execFileSync("free", ["-m"], { encoding: "utf8" }).trim();

// ---------------------------------------------------------------------------------------------
// Frames: Page.startScreencast sends a frame only when the screen changes. Each is saved with its
// metadata.timestamp and acked; the encoder gives each frame the time until the next one.

class Screencast {
  constructor(dir) {
    this.dir = dir;
    this.frames = [];
    this.writes = [];
    this.session = null;
    this.off = null;
  }

  async start(session) {
    this.session = session;
    this.off = session.on("Page.screencastFrame", (p) => {
      session.send("Page.screencastFrameAck", { sessionId: p.sessionId }).catch(() => {});
      const file = `${pad(this.frames.length, 6)}.jpg`;
      // metadata.timestamp is the capture time on the browser's clock; keep the arrival time on
      // ours too, to map one onto the other (smallest arrival − capture = the clock offset).
      this.frames.push({ file, ts: p.metadata.timestamp, got: Date.now() / 1000 });
      this.writes.push(writeFile(path.join(this.dir, file), Buffer.from(p.data, "base64")));
    });
    await session.send("Page.startScreencast", {
      format: "jpeg",
      quality: 92,
      maxWidth: 1920,
      maxHeight: 1080,
      everyNthFrame: 1,
    });
  }

  async stop() {
    if (!this.session) return;
    await this.session.send("Page.stopScreencast").catch(() => {});
    this.off?.();
    this.session = null;
    await Promise.all(this.writes);
  }

  /** Frames with `ts` on Node's clock (Date.now()/1000), in order. */
  aligned() {
    if (!this.frames.length) return [];
    const offset = Math.min(...this.frames.map((f) => f.got - f.ts));
    let last = -Infinity;
    return this.frames.map((f) => {
      const ts = Math.max(f.ts + offset, last + 0.001);
      last = ts;
      return { file: f.file, ts };
    });
  }

  /** Moves the recording to another tab (same timeline). */
  async switchTo(session) {
    await this.stop();
    await this.start(session);
  }
}

function run(cmd, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    child.stderr.on("data", (d) => (err = (err + d).slice(-4000)));
    child.on("exit", (code) =>
      code === 0 ? resolve() : reject(new Error(`${cmd} exited ${code}: ${err}`)),
    );
  });
}

/** ffmpeg concat list with per-frame durations; the last frame held to `endTs`. */
async function encode(frameDir, frames, endTs, mp4) {
  if (!frames.length) throw new Error("no frames captured");
  const lines = [];
  let total = 0;
  for (let i = 0; i < frames.length; i++) {
    const next = i + 1 < frames.length ? frames[i + 1].ts : endTs;
    const d = Math.max(0.001, next - frames[i].ts);
    total += d;
    lines.push(`file '${frames[i].file}'`, `duration ${d.toFixed(4)}`);
  }
  lines.push(`file '${frames[frames.length - 1].file}'`); // concat needs the last one twice
  const list = path.join(frameDir, "list.txt");
  await writeFile(list, `${lines.join("\n")}\n`);
  await run("ffmpeg", [
    "-y",
    "-loglevel",
    "error",
    "-f",
    "concat",
    "-safe",
    "0",
    "-i",
    list,
    "-vf",
    `scale=1920:1080:flags=lanczos,fps=30,format=yuv420p,fade=t=in:st=0:d=${FADE},fade=t=out:st=${(total - FADE).toFixed(3)}:d=${FADE}`,
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "18",
    "-pix_fmt",
    "yuv420p",
    "-r",
    "30",
    "-movflags",
    "+faststart",
    "-an",
    // The repeated last entry (which concat needs) adds its own length: cut at the real total.
    "-t",
    total.toFixed(3),
    mp4,
  ]);
  return total;
}

function srtTime(s) {
  const ms = Math.max(0, Math.round(s * 1000));
  return `${pad(Math.floor(ms / 3_600_000))}:${pad(Math.floor(ms / 60_000) % 60)}:${pad(Math.floor(ms / 1000) % 60)},${pad(ms % 1000, 3)}`;
}

/**
 * A flow's voice lines (voice/lines/NN.json, from voice.mjs), by step key. Refuses a split made
 * from other caption text: the take's captions and voice must be the same lines.
 */
function loadVoice(flow) {
  const nn = flow.id.split("-")[0];
  const file = path.join(VOICE_LINES, `${nn}.json`);
  if (!existsSync(file))
    throw new Error(`${flow.id}: no ${file} — run scripts/video/voice.mjs first`);
  const { lines } = JSON.parse(readFileSync(file, "utf8"));
  const byKey = new Map(lines.map((l) => [l.key, l]));
  for (const step of flow.steps.filter((s) => s.line)) {
    const v = byKey.get(step.key);
    if (!v) throw new Error(`${flow.id}: no voice for step "${step.key}"`);
    if (v.line !== step.line) {
      throw new Error(
        `${flow.id}: step "${step.key}" was split from other text — run voice.mjs again`,
      );
    }
  }
  return byKey;
}

/** The voiced take: the silent MP4 with each line at its step's start (no stretching). */
function muxVoice(mp4, voicedMp4, cues, voice) {
  const voiced = cues.filter((c) => voice.has(c.key));
  const inputs = voiced.flatMap((c) => ["-i", path.join(VOICE_LINES, voice.get(c.key).file)]);
  const delays = voiced.map((c, i) => {
    const ms = Math.max(0, Math.round(c.start * 1000));
    return `[${i + 1}:a]adelay=${ms}:all=1[a${i}]`;
  });
  const mix = `${voiced.map((_, i) => `[a${i}]`).join("")}amix=inputs=${voiced.length}:normalize=0:duration=longest,apad[aout]`;
  execFileSync("ffmpeg", [
    "-hide_banner",
    "-loglevel",
    "error",
    "-y",
    "-i",
    mp4,
    ...inputs,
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
    "-shortest",
    voicedMp4,
  ]);
}

function probe(mp4) {
  const out = execFileSync(
    "ffprobe",
    [
      "-v",
      "error",
      "-select_streams",
      "v:0",
      "-show_entries",
      "stream=width,height,r_frame_rate:format=duration",
      "-of",
      "json",
      mp4,
    ],
    { encoding: "utf8" },
  );
  const j = JSON.parse(out);
  return {
    width: j.streams[0].width,
    height: j.streams[0].height,
    fps: j.streams[0].r_frame_rate,
    duration: Number(j.format.duration),
  };
}

// ---------------------------------------------------------------------------------------------

async function main() {
  const { flows, out, silent } = parseArgs();
  // Every flow's voice is checked before anything is recorded.
  if (!silent) for (const flow of flows) loadVoice(flow);
  console.log(`free -m before:\n${freeM()}`);
  // --lang=en-GB needs Debian's chromium-l10n, or date fields fall back to mm/dd/yyyy.
  if (!existsSync("/usr/lib/chromium/locales/en-GB.pak")) {
    console.error("chromium-l10n is not installed (as root: apt-get install chromium-l10n)");
    process.exit(1);
  }
  const left = leftoverChromium();
  if (left.length) {
    console.error("a Chromium is already running (one at a time):");
    for (const l of left) console.error(`  ${l}`);
    process.exit(1);
  }
  try {
    const r = await fetch(`${BASE}/login`);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
  } catch (e) {
    console.error(`dev server not reachable at ${BASE} (${e.message}): bun run dev first`);
    process.exit(1);
  }
  await mkdir(out, { recursive: true });
  console.log(`output: ${out}`);

  const manifest = {
    startedAt: new Date().toISOString(),
    recordingDay: clinicStamp().slice(0, 10),
    base: BASE,
    flows: {},
    created: {},
    restore: [],
    writes: [],
  };
  const saveManifest = () =>
    writeFile(path.join(out, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);

  const browser = await launch();
  console.log(`chromium pid ${browser.pid}`);
  const state = { page: null, flow: null };
  const ctx = {};

  /** Logs every non-GET call to the app's API: what the run wrote, for cleanup. */
  function watchWrites(session) {
    const reqs = new Map();
    session.on("Network.requestWillBeSent", (p) => {
      const u = new URL(p.request.url);
      if (!u.pathname.startsWith("/api/") || p.request.method === "GET") return;
      const h = Object.fromEntries(
        Object.entries(p.request.headers).map(([k, v]) => [k.toLowerCase(), v]),
      );
      reqs.set(p.requestId, {
        flow: state.flow,
        method: p.request.method,
        path: u.pathname,
        ifMatch: h["if-match"] ?? null,
        body: p.request.postData ?? null,
      });
    });
    session.on("Network.responseReceived", (p) => {
      const r = reqs.get(p.requestId);
      if (r) r.status = p.response.status;
    });
    session.on("Network.loadingFinished", async (p) => {
      const r = reqs.get(p.requestId);
      if (!r) return;
      reqs.delete(p.requestId);
      let text = "";
      try {
        const b = await session.send("Network.getResponseBody", { requestId: p.requestId });
        text = b.base64Encoded ? Buffer.from(b.body, "base64").toString("utf8") : b.body;
      } catch {
        /* no body */
      }
      const ids = new Set();
      for (const m of text.matchAll(/"resourceType"\s*:\s*"(\w+)"\s*,\s*"id"\s*:\s*"([\w.-]+)"/g))
        ids.add(`${m[1]}/${m[2]}`);
      for (const m of text.matchAll(
        /\b(Consent|Patient|Appointment|Encounter|AuditEvent)\/([\w.-]{8,})/g,
      ))
        ids.add(`${m[1]}/${m[2]}`);
      manifest.writes.push({
        flow: r.flow,
        method: r.method,
        path: r.path,
        status: r.status,
        ids: [...ids],
      });
      // A booked follow-up changes a seeded Appointment that --clear doesn't restore.
      if (r.flow === "02-follow-up-calls") {
        const v = (s) => /W\/"(\d+)"/.exec(s ?? "")?.[1];
        const direct = /^\/api\/fhir\/Appointment\/([\w.-]+)$/.exec(r.path);
        if (r.method === "PUT" && direct && v(r.ifMatch)) {
          manifest.restore.push({
            resourceType: "Appointment",
            id: direct[1],
            versionBefore: v(r.ifMatch),
          });
        } else if (r.method === "POST" && r.path === "/api/fhir" && r.body) {
          try {
            for (const e of JSON.parse(r.body).entry ?? []) {
              const m = /^Appointment\/([\w.-]+)$/.exec(e.request?.url ?? "");
              if (e.request?.method === "PUT" && m && v(e.request.ifMatch)) {
                manifest.restore.push({
                  resourceType: "Appointment",
                  id: m[1],
                  versionBefore: v(e.request.ifMatch),
                });
              }
            }
          } catch {
            /* not a bundle */
          }
        }
      }
      for (const id of ids) {
        if (id.startsWith("Consent/") && r.flow === "07b-consent-desk") {
          manifest.created.consentIds = [
            ...new Set([...(manifest.created.consentIds ?? []), id.slice(8)]),
          ];
        }
      }
      await saveManifest();
    });
  }

  async function newPage(session) {
    const page = new Page(session, { baseUrl: BASE, hideCss: HIDE_CSS });
    await page.init();
    watchWrites(session);
    return page;
  }

  // `ui` always drives the current tab; extras are the recorder's own.
  const extras = {
    ctx,
    pause: (ms) => sleep(ms),
    async signIn(role) {
      const p = state.page;
      await p.s.send("Network.clearBrowserCookies");
      await p.goto("/login");
      await p.click({
        role: "button",
        name:
          role === "desk" ? "Use Mr. Sheikh Rahman's account" : "Use Dr. Anu Darshini's account",
      });
      await p.click({ role: "button", name: "Sign in", exact: true });
      await p.waitFor("location.pathname === '/'", { what: "signed in" });
      await p.waitForEl({ role: "heading", name: "Queue", exact: true });
      await p.networkIdle();
      await p.settle();
    },
    /** Waits until a lane (by its heading) shows the patient. */
    async laneHas(lane, name) {
      await state.page.waitFor(
        `(() => { const h = [...document.querySelectorAll("h2")].find((h) => h.textContent.trim().startsWith(${JSON.stringify(lane)})); if (!h) return false; let a = h; while (a.parentElement && a.parentElement.querySelectorAll("h2").length === 1) a = a.parentElement; return a.innerText.includes(${JSON.stringify(name)}); })()`,
        { what: `${name} in ${lane}` },
      );
    },
    /** Runs `action` (which opens a new tab), then records and drives the new tab. */
    async followNewTab(action) {
      const port = browser.port;
      const before = new Set(
        (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).map((t) => t.id),
      );
      await action();
      let target = null;
      for (let i = 0; i < 100 && !target; i++) {
        await sleep(100);
        const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
        target = list.find((t) => t.type === "page" && !before.has(t.id));
      }
      if (!target) throw new Error("the new tab never opened");
      const old = state.page;
      const session = await connect(target.webSocketDebuggerUrl);
      const page = await newPage(session);
      page.cx = old.cx;
      page.cy = old.cy;
      await page.helper().catch(() => {});
      await page
        .eval(
          `(() => { const st = document.createElement("style"); st.textContent = ${JSON.stringify(HIDE_CSS)}; document.documentElement.appendChild(st); })()`,
        )
        .catch(() => {});
      state.page = page;
      await state.cast.switchTo(session);
      await old.s.send("Page.close").catch(() => {});
      old.s.close();
      await page.waitFor("document.readyState === 'complete'", { what: "new tab loaded" });
      await page.helper();
      await page.eval(
        `(() => { if (!document.getElementById("__rec_hide")) { const st = document.createElement("style"); st.id = "__rec_hide"; st.textContent = ${JSON.stringify(HIDE_CSS)}; document.head.appendChild(st); } __rec.cursor(); })()`,
      );
      await page.networkIdle();
    },
  };
  const ui = new Proxy(
    {},
    {
      get(_t, prop) {
        if (prop in extras) return extras[prop];
        const v = state.page[prop];
        if (typeof v !== "function") return v;
        if (!process.env.REC_DEBUG) return v.bind(state.page);
        return async (...a) => {
          const t = Date.now();
          try {
            return await v.apply(state.page, a);
          } finally {
            console.log(
              `\n      ${String(prop)}(${JSON.stringify(a[0] ?? "").slice(0, 70)}) ${Date.now() - t} ms`,
            );
          }
        };
      },
    },
  );

  const results = [];
  let failure = null;
  try {
    state.page = await newPage(browser.session);

    // Warm every route the flows visit, unrecorded, so first-compile delays never reach a take.
    console.log("warming routes…");
    state.flow = "warm-up";
    await extras.signIn("desk");
    const fathimaHref = await ui.eval(
      `[...document.querySelectorAll("a")].find((a) => a.textContent.includes("Fathima Beevi"))?.getAttribute("href") ?? null`,
    );
    for (const p of [
      "/appointments",
      "/patients",
      "/verify",
      "/visit/00000000-0000-0000-0000-000000000000/print",
      ...(fathimaHref ? [fathimaHref] : []),
    ]) {
      await ui.goto(p);
      await ui.settle();
    }
    await ui.eval(`fetch("/api/verify?code=RX-AAAAA-AAAAA").then((r) => r.status)`);
    await extras.signIn("doctor");
    for (const p of ["/practice", ...(fathimaHref ? [fathimaHref] : []), "/"]) {
      await ui.goto(p);
      await ui.networkIdle();
      await ui.settle();
    }

    state.page.consoleErrors.length = 0; // the warm-up's deliberate 404s aren't the app's

    for (const flow of flows) {
      state.flow = flow.id;
      console.log(`\n▶ ${flow.id} — ${flow.title}`);
      const frameDir = path.join(out, "frames", flow.id);
      await rm(frameDir, { recursive: true, force: true });
      await mkdir(frameDir, { recursive: true });

      const voice = silent ? null : loadVoice(flow);
      await flow.setup(ui);
      await ui.helper();
      await ui.eval(`__rec.cursor()`);
      await ui.settle();

      const cast = new Screencast(frameDir);
      state.cast = cast;
      await cast.start(state.page.s);
      await sleep(LEAD_IN_MS);
      const cues = [];
      let posterPng = null;
      for (const step of flow.steps) {
        const start = Date.now();
        process.stdout.write(`  · ${step.key} … `);
        await step.run(ui);
        await ui.settle({ ms: 250 });
        const settled = Date.now();
        // Voiced: the step's whole time, action included, covers its line + 0.3 s.
        const lineMs = !step.line
          ? 0
          : voice
            ? voice.get(step.key).seconds * 1000 + AFTER_LINE_MS
            : (words(step.line) / WORDS_PER_SECOND) * 1000;
        const minMs = lineMs;
        const holdUntil = Math.max(settled + (step.hold ?? 0), start + minMs);
        const extended = Math.max(0, start + minMs - (settled + (step.hold ?? 0)));
        await sleep(Math.max(0, holdUntil - Date.now()));
        if (flow.poster === step.key) posterPng = await ui.screenshot();
        const end = Date.now();
        cues.push({
          key: step.key,
          line: step.line,
          words: step.line ? words(step.line) : 0,
          start: start / 1000,
          end: end / 1000,
          actionSeconds: (settled - start) / 1000,
          minSeconds: minMs / 1000,
          ...(voice && step.line ? { voiceSeconds: voice.get(step.key).seconds } : {}),
          holdExtendedSeconds: extended / 1000,
        });
        console.log(
          `${((end - start) / 1000).toFixed(1)} s (action ${((settled - start) / 1000).toFixed(1)} s${extended > 50 ? `, hold +${(extended / 1000).toFixed(1)} s for the line` : ""})`,
        );
      }
      await sleep(TAIL_MS);
      const endTs = Date.now() / 1000;
      await cast.stop();

      const frames = cast.aligned();
      const t0 = frames[0]?.ts ?? cues[0].start;
      const base = path.join(out, flow.id);
      const total = await encode(frameDir, frames, endTs, `${base}.mp4`);
      if (posterPng) await writeFile(`${base}.poster.png`, posterPng);
      const rel = cues.map((c, i) => ({
        ...c,
        start: +(c.start - t0).toFixed(3),
        end: +((i + 1 < cues.length ? cues[i + 1].start : endTs) - t0).toFixed(3),
      }));
      const srt = rel
        .filter((c) => c.line)
        .map((c, i) => `${i + 1}\n${srtTime(c.start)} --> ${srtTime(c.end)}\n${c.line}\n`)
        .join("\n");
      await writeFile(`${base}.srt`, srt);
      if (voice) muxVoice(`${base}.mp4`, `${base}.voiced.mp4`, rel, voice);
      const info = probe(`${base}.mp4`);
      await writeFile(
        `${base}.cues.json`,
        `${JSON.stringify({ flow: flow.id, title: flow.title, duration: info.duration, steps: rel }, null, 2)}\n`,
      );
      manifest.flows[flow.id] = {
        ...info,
        frames: cast.frames.length,
        encodedSeconds: +total.toFixed(3),
      };
      if (ctx.patientId) manifest.created.patientId = ctx.patientId;
      await saveManifest();
      results.push({ id: flow.id, ...info });
      console.log(
        `  ✓ ${flow.id}.mp4 ${info.width}×${info.height} ${info.fps} ${info.duration.toFixed(2)} s${info.duration > MAX_SECONDS ? `  OVER ${MAX_SECONDS} s` : ""}`,
      );
      // Frames aren't needed once encoded (keep disk use down).
      await rm(frameDir, { recursive: true, force: true });
    }
  } catch (e) {
    failure = e;
    console.error(`\n✗ ${state.flow}: ${e.message}`);
    try {
      const shot = await state.page.screenshot();
      await writeFile(path.join(out, `FAILED-${state.flow}.png`), shot);
      console.error(`  screenshot: ${path.join(out, `FAILED-${state.flow}.png`)}`);
    } catch {
      /* ignore */
    }
    await state.cast?.stop().catch(() => {});
  } finally {
    if (ctx.patientId) manifest.created.patientId = ctx.patientId;
    manifest.finishedAt = new Date().toISOString();
    manifest.consoleErrors = state.page?.consoleErrors ?? [];
    await saveManifest().catch(() => {});
    await browser.close();
  }

  try {
    await rm(path.join(out, "frames"), { recursive: true, force: true });
  } catch {
    /* ignore */
  }
  const leftAfter = leftoverChromium();
  console.log(`\nchromium processes left: ${leftAfter.length ? leftAfter.join("; ") : "none"}`);
  console.log(`free -m after:\n${freeM()}`);
  if (results.length) {
    console.log("\nffprobe:");
    for (const r of results)
      console.log(
        `  ${r.id.padEnd(28)} ${r.width}×${r.height} ${r.fps} ${r.duration.toFixed(2)} s`,
      );
  }
  if (manifest.consoleErrors.length)
    console.log(`console errors: ${manifest.consoleErrors.join(" | ")}`);
  console.log(`manifest: ${path.join(out, "manifest.json")}`);
  if (failure) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
