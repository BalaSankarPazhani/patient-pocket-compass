import { describe, expect, it } from "vitest";

import {
  cleanCode,
  codeDigest,
  newChallengeId,
  newOtpCode,
  signNetworkToken,
  verifyNetworkToken,
} from "./network-token";

const SECRET = "token-test-secret";
const NOW = new Date("2026-11-26T05:00:00Z");
const exp = (s: number) => Math.floor(NOW.getTime() / 1000) + s;

describe("demo OTP tokens (spec 10 D3)", () => {
  it("round-trips, and never carries the code itself", async () => {
    const code = "042917";
    const c = newChallengeId();
    const token = await signNetworkToken(
      {
        k: "otp",
        c,
        p: "p1",
        a: "eliseo.nader@sbx",
        h: await codeDigest(SECRET, c, code),
        exp: exp(300),
      },
      SECRET,
    );
    expect(token).not.toContain(code);
    expect(atob(token.split(".")[0]!.replace(/-/g, "+").replace(/_/g, "/"))).not.toContain(code);
    const check = await verifyNetworkToken(token, SECRET, "otp", NOW);
    expect(check.ok && check.payload.p).toBe("p1");
    expect(check.ok && check.payload.h).toBe(await codeDigest(SECRET, c, code));
    expect(await codeDigest(SECRET, c, "042918")).not.toBe(await codeDigest(SECRET, c, code));
  });

  it("refuses a changed token, another secret, another kind, and says when it expired", async () => {
    const token = await signNetworkToken({ k: "link", p: "p1", a: "x@sbx", exp: exp(60) }, SECRET);
    expect((await verifyNetworkToken(token, "other", "link", NOW)).ok).toBe(false);
    expect((await verifyNetworkToken(token, SECRET, "otp", NOW)).ok).toBe(false);
    const forged = await signNetworkToken(
      { k: "link", p: "p2", a: "x@sbx", exp: exp(60) },
      "other",
    );
    expect(
      (
        await verifyNetworkToken(
          `${forged.split(".")[0]}.${token.split(".")[1]}`,
          SECRET,
          "link",
          NOW,
        )
      ).ok,
    ).toBe(false);
    expect(
      await verifyNetworkToken(token, SECRET, "link", new Date(NOW.getTime() + 61_000)),
    ).toEqual({
      ok: false,
      expired: true,
    });
    expect((await verifyNetworkToken(undefined, SECRET, "link", NOW)).ok).toBe(false);
  });

  it("makes 6-digit codes and reads typed ones", () => {
    for (let i = 0; i < 50; i++) expect(newOtpCode()).toMatch(/^\d{6}$/);
    expect(cleanCode("123 456")).toBe("123456");
    expect(cleanCode("12345")).toBeNull();
    expect(cleanCode(123456)).toBeNull();
  });
});
