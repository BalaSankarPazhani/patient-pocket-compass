import { afterEach, describe, expect, it, vi } from "vitest";

import { proxyFhirRequest, rewriteBaseUrls, sanitizeFhirPath } from "./fhir-proxy";

describe("FHIR proxy", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("rejects unsafe paths", () => {
    expect(sanitizeFhirPath("Patient/123")).toBe("Patient/123");
    expect(sanitizeFhirPath("../secret")).toBeNull();
    expect(sanitizeFhirPath("Patient//x")).toBeNull();
    expect(sanitizeFhirPath("https:evil.com")).toBeNull();
  });

  it("points paging links at the proxy", () => {
    expect(rewriteBaseUrls('{"url":"https://fhir.example/r4?_getpages=x"}', "https://fhir.example/r4")).toBe(
      '{"url":"/api/fhir?_getpages=x"}',
    );
  });

  it("forwards the request with search params and the bearer token", async () => {
    vi.stubEnv("FHIR_BASE_URL", "https://fhir.example/r4/");
    vi.stubEnv("FHIR_AUTH_TOKEN", "tok");
    const fetchMock = vi.fn(async () => new Response('{"resourceType":"Bundle"}', { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const res = await proxyFhirRequest(new Request("http://app/api/fhir/Patient?name=jo&_count=50"), "Patient");

    expect(res.status).toBe(200);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://fhir.example/r4/Patient?name=jo&_count=50");
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer tok");
  });

  describe("raw Binary images (spec 07 F3)", () => {
    const setup = (body: BodyInit, type: string, status = 200) => {
      vi.stubEnv("FHIR_BASE_URL", "https://fhir.example/r4");
      vi.stubEnv("FHIR_AUTH_TOKEN", "tok");
      const headers = { "content-type": type, etag: 'W/"1"' };
      const fetchMock = vi.fn(async () => new Response(body, { status, headers }));
      vi.stubGlobal("fetch", fetchMock);
      return fetchMock;
    };
    const imgRequest = (path: string) =>
      new Request(`http://app/api/fhir/${path}`, { headers: { accept: "image/webp,image/*" } });
    // Bytes that are not valid UTF-8 and contain the base URL: must come back untouched.
    const url = new TextEncoder().encode("https://fhir.example/r4");
    const bytes = new Uint8Array([...new TextEncoder().encode("RIFF"), 0xff, 0xfe, 0x00, ...url]);

    it("passes a WebP through as bytes, with nosniff and a long private cache", async () => {
      const fetchMock = setup(bytes, "image/webp");
      const res = await proxyFhirRequest(imgRequest("Binary/abc-1"), "Binary/abc-1");
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe("image/webp");
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      expect(res.headers.get("cache-control")).toBe("private, max-age=31536000, immutable");
      expect(new Uint8Array(await res.arrayBuffer())).toEqual(bytes);
      const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
      expect(new Headers(init.headers).get("accept")).toBe("image/webp,image/*");
    });

    it("refuses any other type with 415 (SVG above all)", async () => {
      setup("<svg onload=alert(1)>", "image/svg+xml");
      const res = await proxyFhirRequest(imgRequest("Binary/abc"), "Binary/abc");
      expect(res.status).toBe(415);
      expect(res.headers.get("content-type")).toContain("fhir+json");
      setup("<html>", "text/html");
      expect((await proxyFhirRequest(imgRequest("Binary/abc"), "Binary/abc")).status).toBe(415);
    });

    it("leaves FHIR JSON, errors and other paths on the normal text path", async () => {
      setup('{"resourceType":"Binary","id":"abc"}', "application/fhir+json");
      const json = await proxyFhirRequest(imgRequest("Binary/abc"), "Binary/abc");
      expect(json.headers.get("cache-control")).toBe("no-store");
      setup('{"resourceType":"OperationOutcome"}', "application/fhir+json", 404);
      expect((await proxyFhirRequest(imgRequest("Binary/gone"), "Binary/gone")).status).toBe(404);
      // A search is never served raw.
      setup(bytes, "image/png");
      const search = await proxyFhirRequest(imgRequest("Binary"), "Binary");
      expect(search.headers.get("cache-control")).toBe("no-store");
    });
  });
});
