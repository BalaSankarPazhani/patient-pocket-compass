import { describe, expect, it } from "vitest";

import { needsPrivateCaching, withPrivateCaching } from "./cache-headers";

const html = (headers: Record<string, string> = {}) =>
  new Response("<html></html>", {
    headers: { "content-type": "text/html; charset=utf-8", ...headers },
  });
const req = (path: string) => new Request(`https://clinic.example${path}`);

describe("pages rendered for one person are never cached (spec 12 B3)", () => {
  it("marks every HTML page private, no-store, varying on Cookie", () => {
    const out = withPrivateCaching(req("/practice"), html());
    expect(out.headers.get("cache-control")).toBe("private, no-store");
    expect(out.headers.get("vary")).toBe("Cookie");
    expect(out.headers.get("content-type")).toBe("text/html; charset=utf-8");
  });

  it("and server-function answers (the shell's session)", () => {
    const fn = new Response("{}", { headers: { "content-type": "application/json" } });
    expect(withPrivateCaching(req("/_serverFn/abc"), fn).headers.get("cache-control")).toBe(
      "private, no-store",
    );
  });

  it("keeps an existing Vary and never doubles Cookie", () => {
    expect(
      withPrivateCaching(req("/"), html({ vary: "Accept-Encoding" })).headers.get("vary"),
    ).toBe("Accept-Encoding, Cookie");
    expect(withPrivateCaching(req("/"), html({ vary: "cookie" })).headers.get("vary")).toBe(
      "cookie",
    );
  });

  it("leaves responses that set their own Cache-Control, and non-HTML files, alone", () => {
    expect(needsPrivateCaching(req("/api/session"), html({ "cache-control": "no-store" }))).toBe(
      false,
    );
    const image = new Response("x", { headers: { "content-type": "image/webp" } });
    expect(needsPrivateCaching(req("/videos/01-desk-day.webp"), image)).toBe(false);
    const demo = new Response("x", { headers: { "content-type": "video/mp4" } });
    expect(needsPrivateCaching(req("/videos/demo.mp4"), demo)).toBe(false);
    expect(withPrivateCaching(req("/videos/demo.mp4"), demo).headers.get("cache-control")).toBe(
      null,
    );
  });

  it("keeps the status and the body", async () => {
    const out = withPrivateCaching(
      req("/nope"),
      new Response("<p>404</p>", { status: 404, headers: { "content-type": "text/html" } }),
    );
    expect(out.status).toBe(404);
    expect(await out.text()).toBe("<p>404</p>");
  });
});
