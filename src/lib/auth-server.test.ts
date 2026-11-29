import { afterEach, describe, expect, it, vi } from "vitest";

import {
  SIGN_IN_FAILED,
  requestSession,
  sessionClinicNow,
  signInResponse,
  signOutResponse,
  type AuthConfig,
} from "./auth-server";
import { clinicNow, clinicNowFrom, readClockAnchor, setClinicClock } from "./clinic-time";
import { PRESETS, buildConsent, consentInForce, readConsent } from "./consent";
import { pickConsent } from "./shared-records";
import { SESSION_COOKIE, readCookieClock, verifySession } from "./session";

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

  /** The browser's one cookie after a response (at most one Set-Cookie, D-048a). */
  function cookieAfter(response: Response, before: string | null = null): string | null {
    const set = response.headers.getSetCookie();
    expect(set.length).toBeLessThanOrEqual(1);
    if (!set.length) return before;
    const [pair] = set[0]!.split(";");
    expect(pair!.startsWith(`${SESSION_COOKIE}=`)).toBe(true);
    const value = pair!.slice(SESSION_COOKIE.length + 1);
    return /Max-Age=0\b/.test(set[0]!) || !value ? null : value;
  }
  const withCookie = (r: Request, cookie: string | null) => {
    const headers = new Headers(r.headers);
    if (cookie) headers.set("cookie", `${SESSION_COOKIE}=${cookie}`);
    return new Request(r, { headers });
  };
  const signIn = async (username: string, password: string, cookie: string | null = null) =>
    cookieAfter(
      await signInResponse(withCookie(post({ username, password }), cookie), demo),
      cookie,
    );
  const signOut = async (cookie: string | null, cfg: AuthConfig = demo) =>
    cookieAfter(
      await signOutResponse(
        withCookie(
          new Request(URL_, { method: "DELETE", headers: { origin: "https://clinic.example" } }),
          cookie,
        ),
        cfg,
      ),
      cookie,
    );
  const sessionOf = (cookie: string | null) => verifySession(cookie, demo.sessionSecret);
  const asRequest = (cookie: string | null) =>
    withCookie(new Request("https://clinic.example/"), cookie);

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
  const consentAt = (at: Date) => readConsent(consentRaw(at));

  it("desk records consent at 11:06, signs out, the doctor signs in on the same browser: same clock, in force", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(T0);
    let cookie = await signIn("sheikh", "desk-pass");
    const desk = await sessionOf(cookie);
    vi.setSystemTime(min(6));
    const deskNow = sessionClinicNow(desk);
    expect(deskNow.toISOString()).toBe("2026-11-29T05:36:00.000Z"); // 11:06 IST
    const terms = consentAt(deskNow);

    cookie = await signOut(cookie);
    expect(cookie).not.toBeNull(); // the signed-out cookie: the anchor only
    expect(await requestSession(asRequest(cookie), demo)).toBeNull();

    vi.setSystemTime(min(7));
    cookie = await signIn("anu", "doc-pass", cookie);
    const doctor = await sessionOf(cookie);
    expect(doctor?.role).toBe("doctor");
    expect(doctor?.clock).toEqual(desk?.clock);
    const doctorNow = sessionClinicNow(doctor);
    expect(doctorNow.toISOString()).toBe("2026-11-29T05:37:00.000Z"); // 11:07: the clock ran on
    expect(Date.parse(terms.start!)).toBeLessThanOrEqual(doctorNow.getTime());
    expect(consentInForce(terms, doctorNow)).toBe(true);
    expect(pickConsent([consentRaw(deskNow)], doctorNow, consentInForce)?.inForce).toBe(true);

    // Signing in over a live session continues its clock too.
    vi.setSystemTime(min(9));
    const again = await signIn("sheikh", "desk-pass", cookie);
    expect((await sessionOf(again))?.clock).toEqual(desk?.clock);
  });

  it("on a different browser (a fresh anchor at 11:00), the 11:06 consent is still in force", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(min(6));
    const doctorNow = sessionClinicNow(await sessionOf(await signIn("anu", "doc-pass")));
    expect(doctorNow.toISOString()).toBe("2026-11-29T05:30:00.000Z"); // 11:00, before 11:06
    const deskAt = new Date("2026-11-29T05:36:00Z");
    expect(consentInForce(consentAt(deskAt), doctorNow)).toBe(true);
    expect(pickConsent([consentRaw(deskAt)], doctorNow, consentInForce)?.inForce).toBe(true);
    // A consent that starts on a later clinic day is not in force yet.
    expect(consentInForce(consentAt(new Date("2026-11-30T05:36:00Z")), doctorNow)).toBe(false);
  });

  it("a signed-out cookie is not signed in; a tampered or yesterday's anchor is ignored", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-28T06:00:00Z")); // yesterday
    const yesterday = await signOut(await signIn("sheikh", "desk-pass"));
    expect(await requestSession(asRequest(yesterday), demo)).toBeNull();
    expect(await verifySession(yesterday, demo.sessionSecret)).toBeNull();
    vi.setSystemTime(T0);
    const today = await signIn("sheikh", "desk-pass", yesterday);
    expect(sessionClinicNow(await sessionOf(today)).toISOString()).toBe("2026-11-29T05:30:00.000Z");

    // Tampered: today's signed-out cookie with its anchor moved back an hour, signature kept.
    const out = await signOut(today);
    expect(await readCookieClock(out, demo.sessionSecret)).not.toBeNull();
    const [body, sig] = out!.split(".");
    const moved = JSON.parse(atob(body!.replace(/-/g, "+").replace(/_/g, "/"))) as {
      clock: { at: number; start: number };
    };
    moved.clock.start -= 3_600_000;
    const forged = `${btoa(JSON.stringify(moved)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")}.${sig}`;
    expect(await readCookieClock(forged, demo.sessionSecret)).toBeNull();
    expect(await readCookieClock(out, "another-secret")).toBeNull();
    vi.setSystemTime(min(30));
    const fresh = await sessionOf(await signIn("anu", "doc-pass", forged));
    expect(sessionClinicNow(fresh).toISOString()).toBe("2026-11-29T05:30:00.000Z"); // 11:00 afresh
  });

  it("without DEMO_CLOCK_START: one cookie, cleared at sign-out, real time as before", async () => {
    const r = await signInResponse(post({ username: "anu", password: "doc-pass" }), config);
    const cookie = cookieAfter(r);
    const session = await sessionFrom(r);
    expect(session?.clock).toBeUndefined();
    const real = new Date("2026-11-29T05:31:00Z");
    expect(sessionClinicNow(session, real)).toEqual(real);
    expect(await signOut(cookie, config)).toBeNull();
  });
});
