// One headless Chromium over the DevTools protocol, with Node built-ins only
// (run with `node --experimental-websocket` on Node 20).
//
// Memory rules (scar-tissue, CT110 took the Proxmox host down): one Chromium at a time, killed by
// its exact PID in `close()`, on SIGINT/SIGTERM and on exit; no crash reporter.
import { execFileSync, spawn } from "node:child_process";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export const CHROMIUM_FLAGS = [
  "--headless=new",
  "--no-sandbox", // only ever against http://localhost (CLAUDE.md)
  "--disable-gpu",
  "--disable-crash-reporter",
  "--disable-breakpad",
  "--hide-scrollbars",
  "--mute-audio",
  // Date fields read dd/mm/yyyy, as in India. Needs Debian's chromium-l10n (Chromium has no en-IN).
  "--lang=en-GB",
  "--no-first-run",
  "--no-default-browser-check",
  "--disable-extensions",
  "--disable-background-networking",
  "--disable-component-update",
  "--disable-sync",
  "--remote-debugging-port=0",
];

let current = null; // the one live browser

function killExact(pid) {
  try {
    process.kill(pid, "SIGKILL");
  } catch {
    /* already gone */
  }
}

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** `pid` and every process below it (renderers, zygotes, utilities), from one `ps` read. */
function processTree(pid) {
  const out = execFileSync("ps", ["-eo", "pid=,ppid="], { encoding: "utf8" });
  const kids = new Map();
  for (const l of out.trim().split("\n")) {
    const [p, pp] = l.trim().split(/\s+/).map(Number);
    if (!kids.has(pp)) kids.set(pp, []);
    kids.get(pp).push(p);
  }
  const all = [];
  const walk = (p) => {
    all.push(p);
    for (const k of kids.get(p) ?? []) walk(k);
  };
  walk(pid);
  return all;
}

/** Kills the browser and its children, each by exact PID, and waits until they're gone. */
async function killTree(pid) {
  const pids = processTree(pid);
  for (const p of pids) killExact(p);
  for (let i = 0; i < 50 && pids.some(alive); i++) await new Promise((r) => setTimeout(r, 100));
  return pids.filter(alive);
}

for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, () => {
    if (current) for (const p of processTree(current.pid)) killExact(p);
    process.exit(130);
  });
}
process.on("exit", () => {
  if (current) for (const p of processTree(current.pid)) killExact(p);
});

/** Launches Chromium with a fresh temp profile. Refuses a second one while one is running. */
export async function launch({ binary = "chromium" } = {}) {
  if (current) throw new Error("a Chromium is already running: one at a time");
  // On disk, not /tmp: /tmp is tmpfs on CT110 and would take RAM.
  const cache = path.join(os.homedir(), ".cache");
  await mkdir(cache, { recursive: true });
  const userDataDir = await mkdtemp(path.join(cache, "phoenix-rec-"));
  const child = spawn(
    binary,
    [...CHROMIUM_FLAGS, `--user-data-dir=${userDataDir}`, "about:blank"],
    {
      stdio: ["ignore", "ignore", "pipe"],
      // On Linux Chromium takes its UI locale (date-field order) from LANGUAGE, not --lang.
      env: { ...process.env, LANGUAGE: "en_GB:en" },
    },
  );
  current = { pid: child.pid, userDataDir };
  const wsUrl = await new Promise((resolve, reject) => {
    let buf = "";
    const timer = setTimeout(() => reject(new Error("Chromium did not start in 20 s")), 20_000);
    child.stderr.on("data", (d) => {
      buf += d;
      const m = /DevTools listening on (ws:\/\/\S+)/.exec(buf);
      if (m) {
        clearTimeout(timer);
        resolve(m[1]);
      }
    });
    child.on("exit", (code) => reject(new Error(`Chromium exited early (${code})`)));
  });
  child.stderr.resume();
  const port = new URL(wsUrl).port;
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const pageTarget = targets.find((t) => t.type === "page");
  const session = await connect(pageTarget.webSocketDebuggerUrl);
  const browser = {
    pid: child.pid,
    port,
    session,
    async close() {
      try {
        session.close();
      } catch {
        /* ignore */
      }
      const left = await killTree(child.pid);
      current = null;
      if (left.length) console.error(`chromium processes still alive: ${left.join(" ")}`);
      await rm(userDataDir, { recursive: true, force: true });
    },
  };
  return browser;
}

/** A CDP connection to one target: send(method, params), on(event, fn), once(event). */
export async function connect(url) {
  const ws = new WebSocket(url);
  await new Promise((res, rej) => {
    ws.onopen = res;
    ws.onerror = () => rej(new Error("CDP websocket failed"));
  });
  let id = 0;
  const pending = new Map();
  const listeners = new Map();
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject, method } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(`${method}: ${msg.error.message}`));
      else resolve(msg.result);
    } else if (msg.method) {
      for (const fn of listeners.get(msg.method) ?? []) fn(msg.params);
    }
  };
  return {
    send(method, params = {}) {
      return new Promise((resolve, reject) => {
        const n = ++id;
        pending.set(n, { resolve, reject, method });
        ws.send(JSON.stringify({ id: n, method, params }));
      });
    },
    on(method, fn) {
      if (!listeners.has(method)) listeners.set(method, new Set());
      listeners.get(method).add(fn);
      return () => listeners.get(method).delete(fn);
    },
    close() {
      ws.close();
    },
  };
}

/** The `chromium` / crashpad processes still running (for the after-run check). */
export function leftoverChromium() {
  const out = execFileSync("ps", ["-eo", "pid,ppid,comm,args"], { encoding: "utf8" });
  return (
    out
      .split("\n")
      .slice(1)
      // By process name (comm), not arguments: a shell whose command line mentions chromium isn't one.
      .filter((l) => /^(chromium|chrome|chrome_crashpad)/.test(l.trim().split(/\s+/)[2] ?? ""))
      .map((l) => l.trim().slice(0, 140))
  );
}
