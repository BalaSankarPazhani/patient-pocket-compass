import { describe, expect, it } from "vitest";

import { SIGN_IN_FAILED, signInResponse, type AuthConfig } from "./auth-server";
import { SESSION_COOKIE, verifySession } from "./session";

const config: AuthConfig = {
  sessionSecret: "test-secret-not-real-0123456789abcdef",
  passwords: { doctor: "doc-pass", frontdesk: "desk-pass" },
  showPasswords: false,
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
    expect(await doctor.json()).toEqual({ role: "doctor", name: "Dr. Anu Darshini" });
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
