// A person-like driver for one page over CDP: finds things by accessible name or visible text,
// moves a drawn cursor along an eased path before each real click, types one character at a
// time and scrolls smoothly. Node built-ins only.

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Injected into every document. `__rec.find` resolves a query the way a person reads the screen:
// by role and accessible name (aria-label, label text, visible text), optionally inside the
// smallest container that also shows the `near` text, or inside a region named `within`.
const IN_PAGE = String.raw`
(() => {
  if (window.__rec) return;
  const norm = (s) => (s || "").replace(/\s+/g, " ").trim().toLowerCase();
  const visible = (el) => {
    if (!el || !el.isConnected) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    const cs = getComputedStyle(el);
    if (cs.visibility === "hidden" || cs.display === "none" || Number(cs.opacity) === 0) return false;
    return !el.closest("[aria-hidden='true'],[hidden],[inert]");
  };
  const labelOf = (el) => {
    const parts = [];
    if (el.getAttribute("aria-label")) parts.push(el.getAttribute("aria-label"));
    const lb = el.getAttribute("aria-labelledby");
    if (lb) parts.push(lb.split(/\s+/).map((id) => document.getElementById(id)?.textContent || "").join(" "));
    if (el.labels && el.labels.length) parts.push([...el.labels].map((l) => l.textContent).join(" "));
    if (el.id) {
      const l = document.querySelector("label[for='" + CSS.escape(el.id) + "']");
      if (l) parts.push(l.textContent);
    }
    if (el.placeholder) parts.push(el.placeholder);
    if (el.title) parts.push(el.title);
    return parts;
  };
  const nameOf = (el) => {
    const labels = labelOf(el);
    if (["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName)) return labels;
    return [...labels, el.textContent];
  };
  const ROLE = {
    button: "button,[role=button],input[type=submit],input[type=button],summary",
    link: "a[href],[role=link]",
    tab: "[role=tab]",
    option: "[role=option],option,[role=menuitem],[cmdk-item]",
    textbox: "input:not([type=hidden]):not([type=checkbox]):not([type=radio]),textarea,[role=combobox],[contenteditable=true]",
    checkbox: "input[type=checkbox],[role=checkbox],[role=switch]",
    radio: "input[type=radio],[role=radio]",
    combobox: "select,[role=combobox]",
    heading: "h1,h2,h3,h4,h5,h6,[role=heading]",
    row: "tr,[role=row],li",
    region: "section,[role=region],[role=dialog],[role=alertdialog],article,aside,form,fieldset",
    any: "*",
  };
  const matches = (texts, name, exact) => {
    if (name instanceof RegExp) return texts.some((t) => name.test((t || "").replace(/\s+/g, " ").trim()));
    const n = norm(name);
    return texts.some((t) => (exact ? norm(t) === n : norm(t).includes(n)));
  };
  const scopeOf = (within) => {
    if (!within) return [document.body];
    if (within === "@dialog") {
      const open = [...document.querySelectorAll("[role=dialog],[role=alertdialog]")].filter(visible);
      return open.length ? [open[open.length - 1]] : [];
    }
    // A region (dialog, section…) whose heading or label matches.
    const regions = [...document.querySelectorAll(ROLE.region)].filter(visible).filter((r) => {
      const h = r.querySelector("h1,h2,h3,h4,h5,h6,legend,[role=heading]");
      const texts = [r.getAttribute("aria-label"), h && h.textContent];
      const lb = r.getAttribute("aria-labelledby");
      if (lb) texts.push(document.getElementById(lb)?.textContent);
      return matches(texts, within.source ? new RegExp(within.source, within.flags) : within, false);
    });
    return regions.length ? regions : [];
  };
  window.__rec = {
    find(q) {
      const name = q.name && q.name.source !== undefined ? new RegExp(q.name.source, q.name.flags) : q.name;
      const scopes = scopeOf(q.within);
      let cands = [];
      for (const s of scopes) cands.push(...s.querySelectorAll(ROLE[q.role || "any"]));
      cands = cands.filter(visible);
      if (name !== undefined) cands = cands.filter((el) => matches(nameOf(el), name, q.exact));
      if (q.role === "any" || !q.role) {
        // Text query: the innermost elements carrying the text.
        cands = cands.filter((el) => ![...el.children].some((c) => visible(c) && matches([c.textContent], name, q.exact)));
      }
      if (q.near) {
        const near = q.near.source !== undefined ? new RegExp(q.near.source, q.near.flags) : q.near;
        let best = null;
        let bestDepth = Infinity;
        for (const el of cands) {
          let a = el;
          let depth = 0;
          while (a && !matches([a.textContent], near, false)) {
            a = a.parentElement;
            depth++;
          }
          if (a && depth < bestDepth) {
            best = el;
            bestDepth = depth;
          }
        }
        cands = best ? [best] : [];
      }
      const el = cands[q.index || 0];
      return el || null;
    },
    mark(q) {
      document.querySelectorAll("[data-rec-target]").forEach((e) => e.removeAttribute("data-rec-target"));
      const el = this.find(q);
      if (!el) return null;
      el.setAttribute("data-rec-target", "1");
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height, top: r.top, bottom: r.bottom, tag: el.tagName, type: el.type || "" };
    },
    text() {
      return document.body.innerText;
    },
    has(q) {
      return !!this.find(q);
    },
    // The drawn cursor (pointer-events:none, top z-index) and its click ripple.
    cursor() {
      let c = document.getElementById("__rec_cursor");
      if (!c) {
        c = document.createElement("div");
        c.id = "__rec_cursor";
        c.innerHTML = '<svg width="22" height="28" viewBox="0 0 22 28"><path d="M2 2 L2 22 L7.5 17 L11 25.5 L14.5 24 L11 15.8 L18.5 15.8 Z" fill="#111" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>';
        Object.assign(c.style, { position: "fixed", left: "0", top: "0", width: "22px", height: "28px", zIndex: "2147483647", pointerEvents: "none", transform: "translate(" + (window.__recX ?? 640) + "px," + (window.__recY ?? 400) + "px)", willChange: "transform" });
        document.documentElement.appendChild(c);
      }
      return c;
    },
    move(x, y, ms) {
      const c = this.cursor();
      const x0 = window.__recX ?? 640, y0 = window.__recY ?? 400;
      const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
      // A slight arc, as a hand moves.
      const dx = x - x0, dy = y - y0;
      const bend = Math.min(40, Math.hypot(dx, dy) * 0.08);
      return new Promise((resolve) => {
        const t0 = performance.now();
        const step = (now) => {
          const t = Math.min(1, (now - t0) / ms);
          const e = ease(t);
          const arc = Math.sin(Math.PI * e) * bend;
          const len = Math.hypot(dx, dy) || 1;
          const px = x0 + dx * e + (-dy / len) * arc;
          const py = y0 + dy * e + (dx / len) * arc;
          c.style.transform = "translate(" + px + "px," + py + "px)";
          if (t < 1) requestAnimationFrame(step);
          else {
            window.__recX = x;
            window.__recY = y;
            resolve(true);
          }
        };
        requestAnimationFrame(step);
      });
    },
    ripple(x, y) {
      const r = document.createElement("div");
      Object.assign(r.style, { position: "fixed", left: x - 18 + "px", top: y - 18 + "px", width: "36px", height: "36px", borderRadius: "50%", background: "rgba(37,99,235,0.35)", border: "2px solid rgba(37,99,235,0.7)", zIndex: "2147483646", pointerEvents: "none", transform: "scale(0.3)", opacity: "1", transition: "transform 300ms ease-out, opacity 300ms ease-out" });
      document.documentElement.appendChild(r);
      requestAnimationFrame(() => requestAnimationFrame(() => { r.style.transform = "scale(1.2)"; r.style.opacity = "0"; }));
      setTimeout(() => r.remove(), 360);
    },
  };
})();
`;

export class Page {
  constructor(session, { baseUrl, hideCss = "" }) {
    this.s = session;
    this.baseUrl = baseUrl;
    this.hideCss = hideCss;
    this.consoleErrors = [];
    this.requests = [];
  }

  async init({ width = 1280, height = 720, scale = 1.5 } = {}) {
    const s = this.s;
    await Promise.all([
      s.send("Page.enable"),
      s.send("Runtime.enable"),
      s.send("Network.enable"),
      s.send("Log.enable"),
    ]);
    await s.send("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: scale,
      mobile: false,
      screenWidth: width,
      screenHeight: height,
    });
    await s.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    await s.send("Page.bringToFront");
    const css = JSON.stringify(this.hideCss);
    await s.send("Page.addScriptToEvaluateOnNewDocument", {
      source: `${IN_PAGE};(() => { const add = () => { if (document.getElementById("__rec_hide")) return; const st = document.createElement("style"); st.id = "__rec_hide"; st.textContent = ${css}; (document.head || document.documentElement).appendChild(st); }; if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", add); else add(); })();`,
    });
    s.on("Runtime.exceptionThrown", (p) =>
      this.consoleErrors.push(
        p.exceptionDetails?.exception?.description?.split("\n")[0] ?? "exception",
      ),
    );
    s.on("Runtime.consoleAPICalled", (p) => {
      if (p.type === "error") {
        this.consoleErrors.push(
          p.args
            .map((a) => a.value ?? a.description ?? "")
            .join(" ")
            .slice(0, 300),
        );
      }
    });
    s.on("Network.responseReceived", (p) => {
      if (p.response.status >= 400 && p.response.url.includes("/api/")) {
        this.consoleErrors.push(`HTTP ${p.response.status} ${new URL(p.response.url).pathname}`);
      }
    });
    // Requests in flight, by start time. Streams (EventSource) never finish, so they don't count.
    this.pending = new Map();
    s.on("Network.requestWillBeSent", (p) => {
      if (p.type !== "EventSource" && p.type !== "WebSocket")
        this.pending.set(p.requestId, Date.now());
    });
    s.on("Network.loadingFinished", (p) => this.pending.delete(p.requestId));
    s.on("Network.loadingFailed", (p) => this.pending.delete(p.requestId));
  }

  async eval(expression) {
    const r = await this.s.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (r.exceptionDetails) {
      throw new Error(
        `eval failed: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`,
      );
    }
    return r.result.value;
  }

  /** Ensures the in-page helper exists (after a navigation without the init script). */
  async helper() {
    const at =
      this.cx === undefined ? "" : `window.__recX = ${this.cx}; window.__recY = ${this.cy};`;
    await this.eval(`${IN_PAGE}; if (window.__recX === undefined) { ${at} } true`);
  }

  /** Waits for a JS condition; the expression is wrapped in !!(…) (scar-tissue 2026-11-19). */
  async waitFor(expr, { timeout = 20_000, what = expr } = {}) {
    const t0 = Date.now();
    let last;
    while (Date.now() - t0 < timeout) {
      try {
        if (await this.eval(`!!(${expr})`)) return;
      } catch (e) {
        last = e;
      }
      await sleep(100);
    }
    throw new Error(`timed out waiting for ${what}${last ? ` (${last.message})` : ""}`);
  }

  q(query) {
    return JSON.stringify(query, (k, v) =>
      v instanceof RegExp ? { source: v.source, flags: v.flags } : v,
    );
  }

  async waitForEl(query, opts = {}) {
    await this.waitFor(`window.__rec && __rec.has(${this.q(query)})`, {
      what: `element ${this.q(query)}`,
      ...opts,
    });
  }

  /** Visible text on screen (case-insensitive: innerText follows text-transform). */
  async waitText(text, opts = {}) {
    const t =
      text instanceof RegExp ? text : new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    await this.waitFor(`${t.toString()}.test(document.body.innerText)`, {
      what: `text ${t}`,
      ...opts,
    });
  }

  async waitGone(text, opts = {}) {
    const t =
      text instanceof RegExp ? text : new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    await this.waitFor(`!${t.toString()}.test(document.body.innerText)`, {
      what: `no text ${t}`,
      ...opts,
    });
  }

  /** Waits until no request has been in flight for `quietMs`. */
  async networkIdle({ quietMs = 400, timeout = 15_000 } = {}) {
    const t0 = Date.now();
    let quietSince = Date.now();
    while (Date.now() - t0 < timeout) {
      // A request open for more than 4 s is a long poll or stream, not page loading.
      const busy = [...this.pending.values()].some((t) => Date.now() - t < 4000);
      if (busy) quietSince = Date.now();
      else if (Date.now() - quietSince >= quietMs) return;
      await sleep(50);
    }
  }

  /** Waits until the layout stops moving (no rect change of the body content for `ms`). */
  async settle({ ms = 300, timeout = 8000 } = {}) {
    const t0 = Date.now();
    let prev = null;
    let stableSince = Date.now();
    while (Date.now() - t0 < timeout) {
      const sig = await this.eval(
        `JSON.stringify([document.body.scrollHeight, scrollY, document.body.innerText.length, document.querySelectorAll('[aria-busy=true],.animate-pulse,.animate-spin').length])`,
      );
      if (sig !== prev) {
        prev = sig;
        stableSince = Date.now();
      } else if (Date.now() - stableSince >= ms) return;
      await sleep(60);
    }
  }

  async goto(pathname, { waitUntil = "load" } = {}) {
    const url = new URL(pathname, this.baseUrl).toString();
    const loaded = new Promise((res) => {
      const off = this.s.on(
        waitUntil === "load" ? "Page.loadEventFired" : "Page.domContentEventFired",
        () => {
          off();
          res();
        },
      );
    });
    await this.s.send("Page.navigate", { url });
    await loaded;
    await this.helper();
    await this.networkIdle();
  }

  async rect(query) {
    const r = await this.eval(`__rec.mark(${this.q(query)})`);
    if (!r) throw new Error(`not on screen: ${this.q(query)}`);
    return r;
  }

  /** Smoothly scrolls the element to the centre, then waits until scrolling has stopped. */
  async scrollTo(query, { block = "center" } = {}) {
    await this.rect(query);
    await this.eval(
      `document.querySelector("[data-rec-target]").scrollIntoView({behavior:"smooth", block:${JSON.stringify(block)}})`,
    );
    await this.scrollStopped();
  }

  /** Smooth scroll of the page by `dy` CSS px over the browser's own smooth-scroll. */
  async scrollBy(dy) {
    await this.eval(`window.scrollBy({top:${dy}, behavior:"smooth"})`);
    await this.scrollStopped();
  }

  async scrollStopped() {
    let prev = null;
    let same = 0;
    for (let i = 0; i < 100; i++) {
      await sleep(50);
      const pos = await this.eval(
        `(() => { const el = document.querySelector("[data-rec-target]"); const r = el ? el.getBoundingClientRect().top : 0; return scrollY + "," + Math.round(r); })()`,
      );
      if (pos === prev) {
        if (++same >= 4) return;
      } else same = 0;
      prev = pos;
    }
  }

  /** Moves the drawn cursor to (x, y): 350–600 ms by distance, eased. */
  async moveCursor(x, y) {
    const from = await this.eval(`[window.__recX ?? 640, window.__recY ?? 400]`);
    const dist = Math.hypot(x - from[0], y - from[1]);
    const ms = Math.round(Math.min(600, Math.max(350, 350 + dist * 0.35)));
    await this.eval(`__rec.move(${x}, ${y}, ${ms})`);
    this.cx = x;
    this.cy = y;
    await this.s.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  }

  /** Brings the target into view if needed, moves the cursor there and leaves it hovering. */
  async hover(query) {
    // Wait for it as a person would (a button may still be busy or not rendered yet).
    await this.waitForEl(query, { timeout: 15_000 });
    let r = await this.rect(query);
    const vh = await this.eval("innerHeight");
    if (r.top < 60 || r.bottom > vh - 20) {
      await this.scrollTo(query);
      r = await this.rect(query);
    }
    await this.moveCursor(Math.round(r.x), Math.round(r.y));
    return r;
  }

  /** Cursor to the target, then a real press/release and a ripple. */
  async click(query) {
    const r = await this.hover(query);
    const x = Math.round(r.x);
    const y = Math.round(r.y);
    await sleep(80);
    await this.eval(`__rec.ripple(${x}, ${y})`);
    await this.s.send("Input.dispatchMouseEvent", {
      type: "mousePressed",
      x,
      y,
      button: "left",
      clickCount: 1,
    });
    await sleep(60);
    await this.s.send("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x,
      y,
      button: "left",
      clickCount: 1,
    });
    return r;
  }

  /** One Input.insertText per character, ~45 ms apart, so it reads as typing. */
  async typeText(text, { delay = 45 } = {}) {
    for (const ch of text) {
      await this.s.send("Input.insertText", { text: ch });
      await sleep(delay);
    }
  }

  async press(key) {
    const KEYS = {
      Enter: { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" },
      Tab: { key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 },
      Escape: { key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 },
      Backspace: { key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 },
      ArrowDown: { key: "ArrowDown", code: "ArrowDown", windowsVirtualKeyCode: 40 },
      ArrowRight: { key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 },
    };
    const k = KEYS[key];
    if (!k) throw new Error(`unknown key ${key}`);
    await this.s.send("Input.dispatchKeyEvent", { type: "keyDown", ...k });
    await this.s.send("Input.dispatchKeyEvent", { type: "keyUp", ...k });
  }

  /** Clicks a field, types into it, and checks the controlled input took the text. */
  async fill(query, text, opts = {}) {
    await this.click(query);
    await sleep(120);
    await this.eval(
      `(() => { const el = document.querySelector("[data-rec-target]"); if (el && "select" in el && el.value) el.select(); })()`,
    );
    await this.typeText(text, opts);
    const value = await this.eval(`document.querySelector("[data-rec-target]")?.value ?? null`);
    if (value !== null && !String(value).replace(/\s/g, "").includes(text.replace(/\s/g, ""))) {
      throw new Error(`field ${this.q(query)} shows "${value}" after typing "${text}"`);
    }
  }

  /**
   * A native date input: a visible click on it, then the digits typed; if Chromium doesn't take
   * them, the value is set with the native setter plus an input event (spec 11).
   */
  async fillDate(query, isoDate, typed) {
    // Click the first segment (the left end of the field); a click in the middle focuses none.
    const r = await this.hover(query);
    const x = Math.round(r.x - r.w / 2 + 28);
    const y = Math.round(r.y);
    await this.moveCursor(x, y);
    await this.eval(`__rec.ripple(${x}, ${y})`);
    await this.s.send("Input.dispatchMouseEvent", {
      type: "mousePressed",
      x,
      y,
      button: "left",
      clickCount: 1,
    });
    await sleep(60);
    await this.s.send("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x,
      y,
      button: "left",
      clickCount: 1,
    });
    await sleep(150);
    // Date segments take key events, not insertText.
    for (const ch of typed) {
      const code = `Digit${ch}`;
      await this.s.send("Input.dispatchKeyEvent", {
        type: "keyDown",
        key: ch,
        code,
        text: ch,
        windowsVirtualKeyCode: 48 + Number(ch),
      });
      await this.s.send("Input.dispatchKeyEvent", {
        type: "keyUp",
        key: ch,
        code,
        windowsVirtualKeyCode: 48 + Number(ch),
      });
      await sleep(60);
    }
    let value = await this.eval(`document.querySelector("[data-rec-target]")?.value`);
    if (value !== isoDate) {
      await this.eval(
        `(() => { const el = document.querySelector("[data-rec-target]"); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; set.call(el, ${JSON.stringify(isoDate)}); el.dispatchEvent(new Event("input", {bubbles:true})); el.dispatchEvent(new Event("change", {bubbles:true})); })()`,
      );
      value = await this.eval(`document.querySelector("[data-rec-target]")?.value`);
      this.dateFallback = true;
      console.warn(
        `\n      ! date typed as ${typed} didn't take; value set directly (check the field's locale)`,
      );
    }
    if (value !== isoDate) throw new Error(`date field shows "${value}", wanted ${isoDate}`);
  }

  /** Selects a native <select> option by visible label (after a visible click on it). */
  async selectOption(query, label) {
    await this.click(query);
    await sleep(200);
    // label null: the first option that can be chosen.
    const ok = await this.eval(
      `(() => { const el = document.querySelector("[data-rec-target]"); if (!el || el.tagName !== "SELECT") return false; const want = ${JSON.stringify(label?.toLowerCase() ?? null)}; const o = [...el.options].find((o) => !o.disabled && o.value && (want === null || o.textContent.trim().toLowerCase().includes(want))); if (!o) return false; const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set; set.call(el, o.value); el.dispatchEvent(new Event("change", {bubbles:true})); el.blur(); return true; })()`,
    );
    if (!ok) throw new Error(`no option "${label ?? "(any)"}" in ${this.q(query)}`);
  }

  async screenshot() {
    const { data } = await this.s.send("Page.captureScreenshot", { format: "png" });
    return Buffer.from(data, "base64");
  }
}

export { sleep };
