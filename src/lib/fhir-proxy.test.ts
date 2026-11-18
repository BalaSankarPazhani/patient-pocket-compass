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
});
