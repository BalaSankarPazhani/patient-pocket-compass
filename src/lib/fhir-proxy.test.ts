import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import {
  clientContentType,
  proxyFhirRequest,
  rewriteBaseUrls,
  sanitizeFhirPath,
  scrubFhirText,
  tenantSegments,
} from "./fhir-proxy";
import { newSession, signSession, signSignedOut, type SessionRole } from "./session";

const SECRET = "proxy-test-secret";
const cookies: Record<SessionRole, string> = { doctor: "", frontdesk: "" };

/** Sign-in configured, and a session cookie for `role` on the request (spec 08). */
function signedIn(role: SessionRole, url: string, init: RequestInit = {}): Request {
  vi.stubEnv("SESSION_SECRET", SECRET);
  vi.stubEnv("DOCTOR_PASSWORD", "d");
  vi.stubEnv("FRONTDESK_PASSWORD", "f");
  const headers = new Headers(init.headers);
  headers.set("cookie", `phoenix_session=${cookies[role]}`);
  return new Request(url, { ...init, headers });
}

describe("FHIR proxy", () => {
  beforeAll(async () => {
    cookies.doctor = await signSession(newSession("doctor"), SECRET);
    cookies.frontdesk = await signSession(newSession("frontdesk"), SECRET);
  });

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
    expect(
      rewriteBaseUrls('{"url":"https://fhir.example/r4?_getpages=x"}', "https://fhir.example/r4"),
    ).toBe('{"url":"/api/fhir?_getpages=x"}');
  });

  describe("tenant scrubbing", () => {
    // A made-up tenant: the test never names the real one, and asserts only on absence.
    const TENANT = "Zq7tenantfixture0000000000000001";
    const BASE = `https://fhir.example/fhir/${TENANT}`;

    it("takes the tenant from the base path, never a generic word or a short segment", () => {
      expect(tenantSegments(BASE)).toEqual([TENANT]);
      expect(tenantSegments("https://fhir.example/fhir/R4")).toEqual([]);
      expect(tenantSegments("https://fhir.example/baseR4")).toEqual([]);
      expect(scrubFhirText("fhir r4 R4", "https://fhir.example/fhir/R4")).toBe("fhir r4 R4");
    });

    it("replaces the base URL and the bare segment", () => {
      const out = scrubFhirText(`{"url":"${BASE}/Patient/1","d":"tenant \\"${TENANT}\\""}`, BASE);
      expect(out).not.toContain(TENANT);
      expect(out).toContain('"url":"/api/fhir/Patient/1"');
      expect(out).toContain("[tenant]");
    });

    it("keeps a HAPI error naming the tenant from reaching the browser", async () => {
      vi.stubEnv("FHIR_BASE_URL", BASE);
      vi.stubEnv("FHIR_AUTH_TOKEN", "tok");
      const hapi = {
        resourceType: "OperationOutcome",
        issue: [
          {
            severity: "error",
            code: "processing",
            diagnostics: `HAPI-0524: Unknown search parameter "bogus" for resource type "Patient" in tenant "${TENANT}". Valid search parameters for this search are: [_id, name]`,
          },
        ],
      };
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => new Response(JSON.stringify(hapi), { status: 400 })),
      );
      for (const role of ["doctor", "frontdesk"] as const) {
        const res = await proxyFhirRequest(
          signedIn(role, "http://app/api/fhir/Patient?bogus=1"),
          "Patient",
        );
        expect(res.status).toBe(400);
        const body = await res.text();
        expect(body.includes(TENANT)).toBe(false);
        expect(body).toContain('in tenant \\"[tenant]\\"');
      }
    });

    it("keeps the tenant out of the log when the server can't be reached", async () => {
      vi.stubEnv("FHIR_BASE_URL", BASE);
      vi.stubEnv("FHIR_AUTH_TOKEN", "tok");
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => {
          throw new TypeError("fetch failed", { cause: new Error(`connect refused ${BASE}`) });
        }),
      );
      const logged: string[] = [];
      const spy = vi
        .spyOn(console, "error")
        .mockImplementation((...args: unknown[]) => void logged.push(args.map(String).join(" ")));
      const res = await proxyFhirRequest(
        signedIn("doctor", "http://app/api/fhir/Patient"),
        "Patient",
      );
      spy.mockRestore();
      expect(res.status).toBe(502);
      expect(logged.length).toBeGreaterThan(0);
      expect(logged.join("\n").includes(TENANT)).toBe(false);
      expect((await res.text()).includes(TENANT)).toBe(false);
    });
  });

  it("forwards the request with search params and the bearer token", async () => {
    vi.stubEnv("FHIR_BASE_URL", "https://fhir.example/r4/");
    vi.stubEnv("FHIR_AUTH_TOKEN", "tok");
    const fetchMock = vi.fn(async () => new Response('{"resourceType":"Bundle"}', { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const res = await proxyFhirRequest(
      signedIn("doctor", "http://app/api/fhir/Patient?name=jo&_count=50"),
      "Patient",
    );

    expect(res.status).toBe(200);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://fhir.example/r4/Patient?name=jo&_count=50");
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer tok");
  });

  describe("raw Binary images (spec 07 F3, 08 F3)", () => {
    const toB64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
    /** HAPI's FHIR JSON for a Binary: the proxy always asks for this, then decodes. */
    const setup = (binary: Record<string, unknown>, status = 200) => {
      vi.stubEnv("FHIR_BASE_URL", "https://fhir.example/r4");
      vi.stubEnv("FHIR_AUTH_TOKEN", "tok");
      const fetchMock = vi.fn(
        async () =>
          new Response(JSON.stringify(binary), {
            status,
            headers: { "content-type": "application/fhir+json", etag: 'W/"1"' },
          }),
      );
      vi.stubGlobal("fetch", fetchMock);
      return fetchMock;
    };
    const imgRequest = (path: string, role: SessionRole = "doctor") =>
      signedIn(role, `http://app/api/fhir/${path}`, { headers: { accept: "image/webp,image/*" } });
    // Bytes that are not valid UTF-8 and contain the base URL: must come back untouched.
    const url = new TextEncoder().encode("https://fhir.example/r4");
    const bytes = new Uint8Array([...new TextEncoder().encode("RIFF"), 0xff, 0xfe, 0x00, ...url]);
    const restricted = {
      security: [{ system: "http://terminology.hl7.org/CodeSystem/v3-Confidentiality", code: "R" }],
    };

    it("reads the Binary as FHIR JSON, then serves its bytes with nosniff and a long cache", async () => {
      const fetchMock = setup({
        resourceType: "Binary",
        contentType: "image/webp",
        data: toB64(bytes),
      });
      const res = await proxyFhirRequest(imgRequest("Binary/abc-1"), "Binary/abc-1");
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe("image/webp");
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      expect(res.headers.get("cache-control")).toBe("private, max-age=31536000, immutable");
      expect(new Uint8Array(await res.arrayBuffer())).toEqual(bytes);
      const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
      expect(new Headers(init.headers).get("accept")).toBe("application/fhir+json");
    });

    it("refuses any other type with 415 (SVG above all)", async () => {
      setup({
        resourceType: "Binary",
        contentType: "image/svg+xml",
        data: btoa("<svg onload=alert(1)>"),
      });
      const res = await proxyFhirRequest(imgRequest("Binary/abc"), "Binary/abc");
      expect(res.status).toBe(415);
      expect(res.headers.get("content-type")).toBe("application/json; charset=utf-8");
      setup({ resourceType: "Binary", contentType: "text/html", data: btoa("<html>") });
      expect((await proxyFhirRequest(imgRequest("Binary/abc"), "Binary/abc")).status).toBe(415);
    });

    it("leaves FHIR JSON reads, errors and searches on the normal text path", async () => {
      setup({ resourceType: "Binary", id: "abc", contentType: "image/png", data: "AA==" });
      const json = await proxyFhirRequest(
        signedIn("doctor", "http://app/api/fhir/Binary/abc", {
          headers: { accept: "application/fhir+json" },
        }),
        "Binary/abc",
      );
      expect(json.headers.get("cache-control")).toBe("no-store");
      expect(((await json.json()) as { id: string }).id).toBe("abc");
      setup({ resourceType: "OperationOutcome" }, 404);
      expect((await proxyFhirRequest(imgRequest("Binary/gone"), "Binary/gone")).status).toBe(404);
      // A search is never served raw.
      setup({ resourceType: "Bundle" });
      const search = await proxyFhirRequest(imgRequest("Binary"), "Binary");
      expect(search.headers.get("cache-control")).toBe("no-store");
    });

    it("never serves the restricted signature to the front desk; the doctor gets it uncached", async () => {
      setup({
        resourceType: "Binary",
        meta: restricted,
        contentType: "image/png",
        data: toB64(bytes),
      });
      expect(
        (await proxyFhirRequest(imgRequest("Binary/sig", "frontdesk"), "Binary/sig")).status,
      ).toBe(403);
      const asJson = signedIn("frontdesk", "http://app/api/fhir/Binary/sig", {
        headers: { accept: "application/fhir+json" },
      });
      expect((await proxyFhirRequest(asJson, "Binary/sig")).status).toBe(403);
      const doc = await proxyFhirRequest(imgRequest("Binary/sig"), "Binary/sig");
      expect(doc.status).toBe(200);
      expect(doc.headers.get("cache-control")).toBe("private, no-store");
      // An ordinary image (a patient photo) still reaches the desk.
      setup({ resourceType: "Binary", contentType: "image/webp", data: toB64(bytes) });
      expect(
        (await proxyFhirRequest(imgRequest("Binary/photo", "frontdesk"), "Binary/photo")).status,
      ).toBe(200);
    });
  });

  describe("compression by the edge (D-038)", () => {
    const BUNDLE = JSON.stringify({ resourceType: "Bundle", entry: [] });
    /** HAPI's answer as fetch() hands it over: decoded, but still carrying its encoding headers. */
    const upstream = (body: BodyInit | null, status = 200, type = "application/fhir+json") => {
      vi.stubEnv("FHIR_BASE_URL", "https://fhir.example/r4");
      vi.stubEnv("FHIR_AUTH_TOKEN", "tok");
      const fetchMock = vi.fn(
        async () =>
          new Response(body, {
            status,
            headers: {
              "content-type": `${type};charset=UTF-8`,
              "content-encoding": "gzip",
              "content-length": "17",
            },
          }),
      );
      vi.stubGlobal("fetch", fetchMock);
      return fetchMock;
    };
    const get = (path: string, headers: Record<string, string>) =>
      proxyFhirRequest(signedIn("doctor", `http://app/api/fhir/${path}`, { headers }), path);
    const neverEncoded = (res: Response) => {
      expect(res.headers.get("content-encoding")).toBeNull();
      expect(res.headers.get("content-length")).toBeNull();
    };

    it("maps FHIR JSON to application/json and leaves other types alone", () => {
      expect(clientContentType("application/fhir+json;charset=UTF-8")).toBe(
        "application/json; charset=utf-8",
      );
      expect(clientContentType("application/json+fhir")).toBe("application/json; charset=utf-8");
      expect(clientContentType("Application/JSON")).toBe("application/json; charset=utf-8");
      expect(clientContentType("image/png")).toBe("image/png");
      expect(clientContentType(null)).toBeNull();
    });

    it("gzip accepted: plain JSON body, application/json, nothing encoded by the route", async () => {
      const fetchMock = upstream(BUNDLE);
      const res = await get("Patient", {
        accept: "application/fhir+json",
        "accept-encoding": "gzip, deflate, br",
      });
      expect(res.headers.get("content-type")).toBe("application/json; charset=utf-8");
      neverEncoded(res);
      expect(await res.text()).toBe(BUNDLE);
      // The browser's Accept-Encoding stays here; fetch() negotiates with the server itself.
      const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
      expect(new Headers(init.headers).get("accept-encoding")).toBeNull();
    });

    it("gzip not accepted: the same plain response (the edge decides per request)", async () => {
      upstream(BUNDLE);
      const res = await get("Patient", { accept: "application/fhir+json" });
      expect(res.headers.get("content-type")).toBe("application/json; charset=utf-8");
      neverEncoded(res);
      expect(await res.text()).toBe(BUNDLE);
    });

    it("image: raw Binary bytes keep their image type and are never encoded", async () => {
      upstream(JSON.stringify({ resourceType: "Binary", contentType: "image/png", data: "AA==" }));
      const res = await get("Binary/abc", { accept: "image/*", "accept-encoding": "gzip" });
      expect(res.headers.get("content-type")).toBe("image/png");
      neverEncoded(res);
      expect(new Uint8Array(await res.arrayBuffer())).toEqual(new Uint8Array([0]));
    });

    it("empty: 204 and 304 carry no body and no encoding", async () => {
      for (const status of [204, 304]) {
        upstream(null, status);
        const res = await get("Patient/1", { "accept-encoding": "gzip" });
        expect(res.status).toBe(status);
        neverEncoded(res);
        expect(res.body).toBeNull();
      }
    });

    it("errors the proxy writes itself are application/json too", async () => {
      // Not signed in: refused before anything is forwarded. Fake settings, so the test doesn't
      // depend on .env.local (without FHIR settings the proxy answers 503 first).
      vi.stubEnv("FHIR_BASE_URL", "https://fhir.example/r4");
      vi.stubEnv("FHIR_AUTH_TOKEN", "tok");
      vi.stubEnv("SESSION_SECRET", SECRET);
      vi.stubEnv("DOCTOR_PASSWORD", "d");
      vi.stubEnv("FRONTDESK_PASSWORD", "f");
      const res = await proxyFhirRequest(new Request("http://app/api/fhir/Patient"), "Patient");
      expect(res.status).toBe(401);
      expect(res.headers.get("content-type")).toBe("application/json; charset=utf-8");
    });
  });

  describe("sign-in and roles (spec 08 B)", () => {
    const upstream = (body: unknown, status = 200) => {
      vi.stubEnv("FHIR_BASE_URL", "https://fhir.example/r4");
      vi.stubEnv("FHIR_AUTH_TOKEN", "tok");
      const fetchMock = vi.fn(
        async () =>
          new Response(JSON.stringify(body), {
            status,
            headers: { "content-type": "application/fhir+json" },
          }),
      );
      vi.stubGlobal("fetch", fetchMock);
      return fetchMock;
    };
    const outcome = async (res: Response) =>
      ((await res.json()) as { issue: { diagnostics: string }[] }).issue[0]!.diagnostics;

    it("answers 401 without a session and forwards nothing", async () => {
      const fetchMock = upstream({ resourceType: "Bundle" });
      vi.stubEnv("SESSION_SECRET", SECRET);
      vi.stubEnv("DOCTOR_PASSWORD", "d");
      vi.stubEnv("FRONTDESK_PASSWORD", "f");
      const res = await proxyFhirRequest(new Request("http://app/api/fhir/Patient"), "Patient");
      expect(res.status).toBe(401);
      const forged = new Request("http://app/api/fhir/Patient", {
        headers: { cookie: "phoenix_session=e30.AAAA" },
      });
      expect((await proxyFhirRequest(forged, "Patient")).status).toBe(401);
      // A signed-out cookie (the demo clock's anchor only, D-048a) is not a session.
      const out = await signSignedOut({ at: 1, start: 2 }, SECRET);
      const signedOut = new Request("http://app/api/fhir/Patient", {
        headers: { cookie: `phoenix_session=${out}` },
      });
      expect((await proxyFhirRequest(signedOut, "Patient")).status).toBe(401);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("fails closed with 503 when a secret is missing", async () => {
      const fetchMock = upstream({ resourceType: "Bundle" });
      const req = signedIn("doctor", "http://app/api/fhir/Patient");
      vi.stubEnv("FRONTDESK_PASSWORD", "");
      const res = await proxyFhirRequest(req, "Patient");
      expect(res.status).toBe(503);
      expect(await outcome(res)).toMatch(/not configured/);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("refuses a state-changing request from another site (403), or with no Origin", async () => {
      const fetchMock = upstream({ resourceType: "Encounter", id: "e1" });
      const body = JSON.stringify({ resourceType: "Encounter" });
      const cross = signedIn("doctor", "https://app.example/api/fhir/Encounter", {
        method: "POST",
        body,
        headers: { origin: "https://example.com" },
      });
      expect((await proxyFhirRequest(cross, "Encounter")).status).toBe(403);
      const none = signedIn("doctor", "https://app.example/api/fhir/Encounter", {
        method: "POST",
        body,
      });
      expect((await proxyFhirRequest(none, "Encounter")).status).toBe(403);
      expect(fetchMock).not.toHaveBeenCalled();
      const same = signedIn("doctor", "https://app.example/api/fhir/Encounter", {
        method: "POST",
        body,
        headers: { origin: "https://app.example" },
      });
      expect((await proxyFhirRequest(same, "Encounter")).status).toBe(200);
    });

    it("refuses the desk's clinical reads and DELETE before forwarding", async () => {
      const fetchMock = upstream({ resourceType: "Bundle" });
      const read = signedIn("frontdesk", "http://app/api/fhir/Condition?patient=p1");
      const res = await proxyFhirRequest(read, "Condition");
      expect(res.status).toBe(403);
      expect(await outcome(res)).toMatch(/front desk can't access Condition/);
      const del = signedIn("frontdesk", "https://app.example/api/fhir/Patient/p1", {
        method: "DELETE",
        headers: { origin: "https://app.example" },
      });
      expect((await proxyFhirRequest(del, "Patient/p1")).status).toBe(405);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("filters the desk's responses and forbids a single unreadable record", async () => {
      upstream({
        resourceType: "Bundle",
        total: 2,
        entry: [
          {
            resource: {
              resourceType: "Observation",
              id: "v1",
              category: [{ coding: [{ code: "vital-signs" }] }],
            },
            search: { mode: "match" },
          },
          {
            resource: {
              resourceType: "Observation",
              id: "l1",
              category: [{ coding: [{ code: "laboratory" }] }],
            },
            search: { mode: "match" },
          },
        ],
      });
      const res = await proxyFhirRequest(
        signedIn("frontdesk", "http://app/api/fhir/Observation?category=vital-signs&patient=p1"),
        "Observation",
      );
      const body = (await res.json()) as { total: number; entry: { resource: { id: string } }[] };
      expect(body.entry.map((e) => e.resource.id)).toEqual(["v1"]);
      expect(body.total).toBe(1);

      upstream({
        resourceType: "Observation",
        id: "l1",
        category: [{ coding: [{ code: "laboratory" }] }],
      });
      const one = await proxyFhirRequest(
        signedIn("frontdesk", "http://app/api/fhir/Observation/l1"),
        "Observation/l1",
      );
      expect(one.status).toBe(403);
      // The doctor's copy is untouched.
      const doc = await proxyFhirRequest(
        signedIn("doctor", "http://app/api/fhir/Observation/l1"),
        "Observation/l1",
      );
      expect(doc.status).toBe(200);
    });

    it("refuses and filters network patients' records for the doctor too (spec 10 C1)", async () => {
      const NET = "2c167999-289d-95fa-5c27-7d8b8d35348c";
      const fetchMock = upstream({ resourceType: "Bundle" });
      const direct = await proxyFhirRequest(
        signedIn("doctor", `http://app/api/fhir/Condition?patient=${NET}`),
        "Condition",
      );
      expect(direct.status).toBe(403);
      expect(await outcome(direct)).toMatch(/shared only with the patient's consent/);
      expect(fetchMock).not.toHaveBeenCalled();

      upstream({
        resourceType: "Bundle",
        total: 2,
        entry: [
          {
            resource: { resourceType: "Condition", id: "c1", subject: { reference: "Patient/p1" } },
            search: { mode: "match" },
          },
          {
            resource: {
              resourceType: "Condition",
              id: "c2",
              subject: { reference: `Patient/${NET}` },
            },
            search: { mode: "match" },
          },
        ],
      });
      const res = await proxyFhirRequest(
        signedIn("doctor", "http://app/api/fhir/Condition?code=44054006"),
        "Condition",
      );
      const text = await res.text();
      expect(text).not.toContain(NET);
      const body = JSON.parse(text) as { total: number; entry: { resource: { id: string } }[] };
      expect(body.entry.map((e) => e.resource.id)).toEqual(["c1"]);
      expect(body.total).toBe(1);
    });

    it("refuses a desk transaction containing a Condition, naming the entry", async () => {
      const fetchMock = upstream({ resourceType: "Bundle" });
      const tx = {
        resourceType: "Bundle",
        type: "transaction",
        entry: [
          {
            resource: { resourceType: "Condition" },
            request: { method: "POST", url: "Condition" },
          },
        ],
      };
      const res = await proxyFhirRequest(
        signedIn("frontdesk", "https://app.example/api/fhir", {
          method: "POST",
          body: JSON.stringify(tx),
          headers: { origin: "https://app.example" },
        }),
        "",
      );
      expect(res.status).toBe(403);
      expect(await outcome(res)).toMatch(/^Entry 1 \(POST Condition\)/);
      expect(fetchMock).not.toHaveBeenCalled();
    });
    it("lets the desk delete only the current photo of the patient it saves", async () => {
      vi.stubEnv("FHIR_BASE_URL", "https://fhir.example/r4");
      vi.stubEnv("FHIR_AUTH_TOKEN", "tok");
      const calls: string[] = [];
      vi.stubGlobal(
        "fetch",
        vi.fn(async (url: string, init?: RequestInit) => {
          calls.push(`${init?.method ?? "GET"} ${url}`);
          const body = url.endsWith("/Patient/p9")
            ? { resourceType: "Patient", id: "p9", photo: [{ url: "Binary/old" }] }
            : { resourceType: "Bundle", type: "transaction-response" };
          return new Response(JSON.stringify(body), { status: 200 });
        }),
      );
      const send = (deleteId: string) =>
        proxyFhirRequest(
          signedIn("frontdesk", "https://app.example/api/fhir", {
            method: "POST",
            headers: { origin: "https://app.example" },
            body: JSON.stringify({
              resourceType: "Bundle",
              type: "transaction",
              entry: [
                {
                  resource: { resourceType: "Binary" },
                  request: { method: "POST", url: "Binary" },
                },
                {
                  resource: { resourceType: "Patient", id: "p9" },
                  request: { method: "PUT", url: "Patient/p9" },
                },
                { request: { method: "DELETE", url: `Binary/${deleteId}` } },
              ],
            }),
          }),
          "",
        );
      expect((await send("payment-qr")).status).toBe(403);
      expect(calls).toEqual(["GET https://fhir.example/r4/Patient/p9"]);
      expect((await send("old")).status).toBe(200);
      expect(calls.at(-1)).toBe("POST https://fhir.example/r4");
    });
  });
});
