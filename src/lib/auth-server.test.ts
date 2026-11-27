import { afterEach, describe, expect, it, vi } from "vitest";

import { SIGN_IN_FAILED, sessionClinicNow, signInResponse, type AuthConfig } from "./auth-server";
import { clinicNow, clinicNowFrom, readClockAnchor, setClinicClock } from "./clinic-time";
import { SESSION_COOKIE, verifySession } from "./session";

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
