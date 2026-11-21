import { describe, expect, it } from "vitest";

import {
  allowsInsecureCookie,
  base64UrlDecode,
  base64UrlEncode,
  clearSessionCookie,
  constantTimeEqual,
  isSameOrigin,
  newSession,
  passwordMatches,
  readCookie,
  sessionCookie,
  signSession,
  verifySession,
} from "./session";

const SECRET = "test-secret-not-real-0123456789abcdef";
const NOW = new Date("2026-11-26T04:00:00Z");

describe("signSession / verifySession", () => {
  it("round-trips a valid session", async () => {
    const payload = newSession("frontdesk", NOW);
    const token = await signSession(payload, SECRET);
    expect(await verifySession(token, SECRET, NOW)).toEqual(payload);
    expect(payload.exp - payload.iat).toBe(12 * 60 * 60);
  });

  it("rejects a bad signature (other secret)", async () => {
    const token = await signSession(newSession("doctor", NOW), SECRET);
    expect(await verifySession(token, "another-secret", NOW)).toBeNull();
  });

  it("rejects a tampered payload (desk → doctor)", async () => {
    const token = await signSession(newSession("frontdesk", NOW), SECRET);
    const [, sig] = token.split(".");
    const forged = base64UrlEncode(
      new TextEncoder().encode(JSON.stringify({ ...newSession("doctor", NOW) })),
    );
    expect(await verifySession(`${forged}.${sig}`, SECRET, NOW)).toBeNull();
  });

  it("rejects an expired session", async () => {
    const token = await signSession(newSession("doctor", NOW), SECRET);
    const later = new Date(NOW.getTime() + 12 * 60 * 60 * 1000);
    expect(await verifySession(token, SECRET, later)).toBeNull();
    const justBefore = new Date(later.getTime() - 1000);
    expect(await verifySession(token, SECRET, justBefore)).not.toBeNull();
  });

  it("rejects malformed tokens", async () => {
    for (const bad of ["", "abc", "a.b.c", ".", "!!!.###", "e30.", null, undefined]) {
      expect(await verifySession(bad, SECRET, NOW)).toBeNull();
    }
  });

  it("rejects a correctly signed payload with a wrong role or missing times", async () => {
    const sign = async (payload: unknown) => {
      const body = base64UrlEncode(new TextEncoder().encode(JSON.stringify(payload)));
      const key = await crypto.subtle.importKey(
        "raw",
        new TextEncoder().encode(SECRET),
        { name: "HMAC", hash: "SHA-256" },
        false,
        ["sign"],
      );
      const sig = new Uint8Array(
        await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body)),
      );
      return `${body}.${base64UrlEncode(sig)}`;
    };
    const iat = Math.floor(NOW.getTime() / 1000);
    expect(
      await verifySession(await sign({ role: "admin", iat, exp: iat + 60 }), SECRET, NOW),
    ).toBeNull();
    expect(await verifySession(await sign({ role: "doctor", iat }), SECRET, NOW)).toBeNull();
    expect(await verifySession(await sign("doctor"), SECRET, NOW)).toBeNull();
    // Issued in the future (clock games): refused.
    expect(
      await verifySession(
        await sign({ role: "doctor", iat: iat + 3600, exp: iat + 7200 }),
        SECRET,
        NOW,
      ),
    ).toBeNull();
  });

  it("never signs or verifies with an empty secret", async () => {
    await expect(signSession(newSession("doctor", NOW), "")).rejects.toThrow();
    const token = await signSession(newSession("doctor", NOW), SECRET);
    expect(await verifySession(token, "", NOW)).toBeNull();
  });
});

describe("passwordMatches", () => {
  it("matches only the configured password", async () => {
    expect(await passwordMatches("tea at four", "tea at four")).toBe(true);
    expect(await passwordMatches("tea at fou", "tea at four")).toBe(false);
    expect(await passwordMatches("", "tea at four")).toBe(false);
  });

  it("never matches an empty configured password", async () => {
    expect(await passwordMatches("", "")).toBe(false);
  });
});

describe("helpers", () => {
  it("base64url round-trips bytes", () => {
    const bytes = new Uint8Array([0, 250, 251, 252, 253, 254, 255, 62, 63]);
    const text = base64UrlEncode(bytes);
    expect(text).not.toMatch(/[+/=]/);
    expect(base64UrlDecode(text)).toEqual(bytes);
    expect(base64UrlDecode("a+b")).toBeNull();
  });

  it("constantTimeEqual compares bytes", () => {
    expect(constantTimeEqual(new Uint8Array([1, 2]), new Uint8Array([1, 2]))).toBe(true);
    expect(constantTimeEqual(new Uint8Array([1, 2]), new Uint8Array([1, 3]))).toBe(false);
    expect(constantTimeEqual(new Uint8Array([1]), new Uint8Array([1, 2]))).toBe(false);
  });

  it("reads the session cookie from a Cookie header", () => {
    expect(readCookie("a=1; phoenix_session=abc.def; b=2")).toBe("abc.def");
    expect(readCookie("phoenix_sessionx=1")).toBeNull();
    expect(readCookie(null)).toBeNull();
  });

  it("drops Secure only for plain http on localhost", () => {
    expect(allowsInsecureCookie("http://localhost:8080/api/session")).toBe(true);
    expect(allowsInsecureCookie("http://127.0.0.1:8080/")).toBe(true);
    expect(allowsInsecureCookie("http://192.168.0.110:8080/")).toBe(false);
    expect(allowsInsecureCookie("https://localhost/")).toBe(false);
    expect(sessionCookie("v", "https://phoenix-clinic.lovable.app/", 60)).toBe(
      "phoenix_session=v; Max-Age=60; Path=/; HttpOnly; SameSite=Lax; Secure",
    );
    expect(sessionCookie("v", "http://localhost:8080/", 60)).not.toContain("Secure");
    expect(clearSessionCookie("https://x.example/")).toContain("Max-Age=0");
  });

  it("isSameOrigin needs an Origin equal to the request's own", () => {
    const req = (origin?: string, host?: string) =>
      new Request("https://phoenix-clinic.lovable.app/api/fhir/Patient", {
        method: "POST",
        headers: { ...(origin ? { origin } : {}), ...(host ? { host } : {}) },
      });
    expect(isSameOrigin(req("https://phoenix-clinic.lovable.app"))).toBe(true);
    expect(isSameOrigin(req("https://example.com"))).toBe(false);
    expect(isSameOrigin(req())).toBe(false);
    expect(isSameOrigin(req("http://phoenix-clinic.lovable.app"))).toBe(false);
  });
});
