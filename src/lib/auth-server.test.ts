import { afterEach, describe, expect, it, vi } from "vitest";

import { SIGN_IN_FAILED, sessionClinicNow, signInResponse, type AuthConfig } from "./auth-server";
import { clinicNow, clinicNowFrom, readClockAnchor, setClinicClock } from "./clinic-time";
import { PRESETS, buildConsent, consentInForce, readConsent } from "./consent";
import { pickConsent } from "./shared-records";
import { CLOCK_COOKIE, SESSION_COOKIE, signSession, verifyClock, verifySession } from "./session";

const config: AuthConfig = {
  sessionSecret: "test-secret-not-real-0123456789abcdef",
  passwords: { doctor: "doc-pass", frontdesk: "desk-pass" },
  showPasswords: false,
  demoClockStart: null,
};

const URL_ = "https://clinic.example/api/session";

function post(body: unknown, origin: string | null = "https://clinic.example"): Request {
  return new Request(URL_, {
    method: "POST",
    headers: { "content-type": "application/json", ...(origin ? { origin } : {}) },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

async function sessionFrom(response: Response) {
  const cookie = response.headers.get("set-cookie") ?? "";
  const value = cookie.split(";")[0]!.slice(SESSION_COOKIE.length + 1);
  return verifySession(value, config.sessionSecret);
}

describe("POST /api/session (spec 08b)", () => {
  it("signs in each account as its own role", async () => {
    const doctor = await signInResponse(post({ username: "anu", password: "doc-pass" }), config);
    expect(doctor.status).toBe(200);
    expect(await doctor.json()).toEqual({
      role: "doctor",
      name: "Dr. Anu Darshini",
      clock: null,
      demo: false,
    });
    expect((await sessionFrom(doctor))?.role).toBe("doctor");

    const desk = await signInResponse(
      post({ username: " SHEIKH ", password: "desk-pass" }),
      config,
    );
    expect(desk.status).toBe(200);
    expect((await sessionFrom(desk))?.role).toBe("frontdesk");
  });

  it("ignores a role field: the account decides", async () => {
    const r = await signInResponse(
      post({ username: "sheikh", password: "desk-pass", role: "doctor" }),
      config,
    );
    expect((await sessionFrom(r))?.role).toBe("frontdesk");
    const old = await signInResponse(post({ role: "doctor", password: "doc-pass" }), config, 0);
    expect(old.status).toBe(401);
  });

  it("answers an unknown user and a wrong password the same way, after the same delay", async () => {
    const time = async (body: unknown) => {
      const start = performance.now();
      const response = await signInResponse(post(body), config);
      return {
        ms: performance.now() - start,
        status: response.status,
        body: await response.json(),
      };
    };
    const [unknown, wrong] = await Promise.all([
      time({ username: "nobody", password: "doc-pass" }),
      time({ username: "anu", password: "desk-pass" }),
    ]);
    expect(unknown.status).toBe(401);
    expect(wrong.status).toBe(401);
    expect(unknown.body).toEqual({ error: SIGN_IN_FAILED });
    expect(wrong.body).toEqual(unknown.body);
    expect(SIGN_IN_FAILED).toBe("Wrong username or password");
    expect(unknown.ms).toBeGreaterThanOrEqual(490);
    expect(wrong.ms).toBeGreaterThanOrEqual(490);
  });

  it("sets no cookie on failure, and treats malformed bodies as a failed sign-in", async () => {
    for (const body of ["not json", "null", "5", { username: ["anu"], password: "doc-pass" }]) {
      const r = await signInResponse(post(body), config, 0);
      expect(r.status).toBe(401);
      expect(r.headers.get("set-cookie")).toBeNull();
    }
  });

  it("refuses a cross-site sign-in", async () => {
    const r = await signInResponse(
      post({ username: "anu", password: "doc-pass" }, "https://evil.example"),
      config,
    );
    expect(r.status).toBe(403);
  });
});

describe("the demo clinic clock (spec 12 0.1)", () => {
  afterEach(() => {
    vi.useRealTimers();
    setClinicClock(null);
  });

  it("without DEMO_CLOCK_START: no clock in the session, clinic time is real time", async () => {
    const r = await signInResponse(post({ username: "anu", password: "doc-pass" }), config);
    const session = await sessionFrom(r);
    expect(session?.clock).toBeUndefined();
    const real = new Date("2026-11-27T20:00:00Z");
    expect(sessionClinicNow(session, real)).toEqual(real);
    expect(clinicNow().getTime()).toBeCloseTo(Date.now(), -3);
  });

  it("with DEMO_CLOCK_START, the cookie and the answer carry the same anchor, and server and browser agree", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-27T20:30:00Z")); // 02:00 IST on 28 Nov
    const demo = { ...config, demoClockStart: "11:00" };
    const r = await signInResponse(post({ username: "sheikh", password: "desk-pass" }), demo);
    const body = (await r.clone().json()) as { clock: unknown };
    const session = await sessionFrom(r);
    const anchor = readClockAnchor(body.clock);
    expect(anchor).toEqual(session?.clock);
    expect(new Date(anchor!.start).toISOString()).toBe("2026-11-28T05:30:00.000Z"); // 11:00 IST

    // 25 real minutes later, the server (from the cookie) and the browser (from /api/session) agree.
    vi.setSystemTime(new Date("2026-11-27T20:55:00Z"));
    setClinicClock(anchor);
    const server = sessionClinicNow(session!);
    expect(clinicNow()).toEqual(server);
    expect(server.toISOString()).toBe("2026-11-28T05:55:00.000Z"); // 11:25 IST
    expect(clinicNowFrom(anchor, new Date())).toEqual(server);
  });
});

describe("the demo clock across sign-out and sign-in, and consent across devices (spec 13)", () => {
  const demo = { ...config, demoClockStart: "11:00" };
  const T0 = new Date("2026-11-29T04:00:00Z"); // 09:30 IST: the first sign-in of the day
  const min = (n: number) => new Date(T0.getTime() + n * 60_000);

  afterEach(() => vi.useRealTimers());

  /** The browser's cookies after a response: name → value (an empty value removes it). */
  function jar(response: Response, before: Record<string, string> = {}) {
    const next = { ...before };
    for (const c of response.headers.getSetCookie()) {
      const [pair] = c.split(";");
      const i = pair!.indexOf("=");
      const value = pair!.slice(i + 1);
      if (value) next[pair!.slice(0, i)] = value;
      else delete next[pair!.slice(0, i)];
    }
    return next;
  }
  const signIn = (username: string, password: string, cookies: Record<string, string> = {}) => {
    const r = post({ username, password });
    const header = Object.entries(cookies)
      .map(([k, v]) => `${k}=${v}`)
      .join("; ");
    return signInResponse(
      new Request(r, { headers: { ...Object.fromEntries(r.headers), cookie: header } }),
      demo,
    );
  };
  const sessionOf = (cookies: Record<string, string>) =>
    verifySession(cookies[SESSION_COOKIE], demo.sessionSecret);
  /** The desk records "share all" at its clinic time. */
  const consentAt = (at: Date) => readConsent(consentRaw(at));

  it("desk records consent at 11:06, signs out, the doctor signs in on the same browser: in force, not ended", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(T0);
    let cookies = jar(await signIn("sheikh", "desk-pass"));
    expect(cookies[CLOCK_COOKIE]).toBeTruthy();

    vi.setSystemTime(min(6));
    const deskNow = sessionClinicNow(await sessionOf(cookies));
    expect(deskNow.toISOString()).toBe("2026-11-29T05:36:00.000Z"); // 11:06 IST
    const terms = consentAt(deskNow);

    // Sign-out removes the session only (the DELETE route's one cookie); the clock stays.
    delete cookies[SESSION_COOKIE];
    vi.setSystemTime(min(7));
    cookies = jar(await signIn("anu", "doc-pass", cookies), cookies);
    const doctor = await sessionOf(cookies);
    expect(doctor?.role).toBe("doctor");
    const doctorNow = sessionClinicNow(doctor);
    expect(doctorNow.toISOString()).toBe("2026-11-29T05:37:00.000Z"); // 11:07: the clock ran on
    expect(Date.parse(terms.start!)).toBeLessThanOrEqual(doctorNow.getTime());
    expect(consentInForce(terms, doctorNow)).toBe(true);
    expect(pickConsent([consentRaw(deskNow)], doctorNow, consentInForce)?.inForce).toBe(true);
  });

  it("on a different browser (a fresh anchor at 11:00), the 11:06 consent is still in force", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(min(6));
    const elsewhere = jar(await signIn("anu", "doc-pass"));
    const doctorNow = sessionClinicNow(await sessionOf(elsewhere));
    expect(doctorNow.toISOString()).toBe("2026-11-29T05:30:00.000Z"); // 11:00, before 11:06
    const deskAt = new Date("2026-11-29T05:36:00Z");
    expect(consentInForce(consentAt(deskAt), doctorNow)).toBe(true);
    expect(pickConsent([consentRaw(deskAt)], doctorNow, consentInForce)?.inForce).toBe(true);
    // A consent from another clinic day that hasn't started yet is not in force.
    expect(consentInForce(consentAt(new Date("2026-11-30T05:36:00Z")), doctorNow)).toBe(false);
  });

  it("an anchor from an earlier clinic day, a forged clock cookie or a session token is not reused", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-28T06:00:00Z")); // yesterday
    const yesterday = jar(await signIn("sheikh", "desk-pass"));
    vi.setSystemTime(T0);
    const today = jar(await signIn("sheikh", "desk-pass", yesterday), yesterday);
    expect(sessionClinicNow(await sessionOf(today)).toISOString()).toBe("2026-11-29T05:30:00.000Z");

    const anchor = await verifyClock(today[CLOCK_COOKIE], demo.sessionSecret);
    expect(anchor).not.toBeNull();
    expect(await verifyClock(today[CLOCK_COOKIE], "another-secret")).toBeNull();
    const [body, sig] = today[CLOCK_COOKIE]!.split(".");
    expect(await verifyClock(`${body}x.${sig}`, demo.sessionSecret)).toBeNull();
    const session = await signSession({ role: "doctor", iat: 1, exp: 2 }, demo.sessionSecret);
    expect(await verifyClock(session, demo.sessionSecret)).toBeNull();
  });

  it("without DEMO_CLOCK_START: no clock cookie, real time, as before", async () => {
    const r = await signInResponse(post({ username: "anu", password: "doc-pass" }), config);
    expect(r.headers.getSetCookie().map((c) => c.split("=")[0])).toEqual([SESSION_COOKIE]);
    const session = await sessionFrom(r);
    const real = new Date("2026-11-29T05:31:00Z");
    expect(sessionClinicNow(session, real)).toEqual(real);
  });

  function consentRaw(at: Date) {
    return {
      ...buildConsent({
        patient: { reference: "Patient/p1" },
        performer: { reference: "Patient/p1" },
        organization: { reference: "Organization/o1", display: "Swasthya Clinic" },
        choice: PRESETS.all,
        now: at,
        denyCodes: [],
      }),
      id: "c1",
      dateTime: at.toISOString(),
    };
  }
});
