import { afterEach, describe, expect, it, vi } from "vitest";

import { checkRequest } from "./access-policy";
import {
  MRN_LAST_URL,
  counterLast,
  counterStart,
  formatMrn,
  mrnNumber,
  newPatientsIn,
  nextMrnNumber,
  withCounterLast,
  withMrn,
  type MrnCounter,
} from "./mrn";
import { allocateMrns, assignMrns, relativeTo } from "./mrn-server";
import { MRN_SYSTEM } from "./patient";

const config = { baseUrl: "https://fhir.example/fhir/t1", authorization: "Bearer x" };

/**
 * A tiny FHIR server holding the counter: GET search, conditional POST, PUT with If-Match that
 * answers 409 on a stale version (as HAPI does). Every request yields to the event loop first, so
 * concurrent callers interleave.
 */
function fakeServer(opts: { counter?: number | null; mrns?: string[] } = {}) {
  let counter: MrnCounter | null =
    opts.counter === null || opts.counter === undefined
      ? null
      : { ...withCounterLast(null, opts.counter), id: "c1", meta: { versionId: "1" } };
  const puts = { ok: 0, conflict: 0 };
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const fetchMock = vi.fn(async (url: string, init: RequestInit = {}) => {
    await new Promise((r) => setTimeout(r, Math.random() * 5));
    const method = init.method ?? "GET";
    const headers = new Headers(init.headers);
    if (method === "GET" && url.includes("/Basic?")) {
      return json({ resourceType: "Bundle", entry: counter ? [{ resource: counter }] : [] });
    }
    if (method === "GET" && url.includes("/Patient?")) {
      return json({
        resourceType: "Bundle",
        entry: (opts.mrns ?? []).map((m) => ({
          resource: { resourceType: "Patient", identifier: [{ system: MRN_SYSTEM, value: m }] },
        })),
      });
    }
    if (method === "POST" && url.endsWith("/Basic")) {
      expect(headers.get("if-none-exist")).toContain("mrn-counter");
      if (!counter) {
        counter = {
          ...(JSON.parse(String(init.body)) as MrnCounter),
          id: "c1",
          meta: { versionId: "1" },
        };
        return json(counter, 201);
      }
      // HAPI, seen on the tenant: a conditional create racing another one answers 409.
      return json({ resourceType: "OperationOutcome" }, 409);
    }
    if (method === "PUT" && url.endsWith("/Basic/c1")) {
      if (headers.get("if-match") !== `W/"${counter!.meta!.versionId}"`) {
        puts.conflict += 1;
        return json({ resourceType: "OperationOutcome" }, 409);
      }
      const v = String(Number(counter!.meta!.versionId) + 1);
      counter = {
        ...(JSON.parse(String(init.body)) as MrnCounter),
        id: "c1",
        meta: { versionId: v },
      };
      puts.ok += 1;
      return json(counter);
    }
    throw new Error(`unexpected ${method} ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  return { fetchMock, puts, last: () => counterLast(counter) };
}

const noSleep = async () => {};

describe("MRNs (spec 12 A1)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("formats, reads and skips the story's block", () => {
    expect(formatMrn(612)).toBe("SWC-0612");
    expect(mrnNumber("SWC-0612")).toBe(612);
    expect(mrnNumber("SWC-12")).toBeNull();
    expect(nextMrnNumber(611)).toBe(612);
    expect(nextMrnNumber(899)).toBe(1000); // SWC-0900…0999 belong to the story (0901 Clarinda)
    expect(counterStart(["SWC-0110", "SWC-0563", "SWC-0901", "SWC-0902", null, "x"])).toBe(563);
    expect(counterLast(withCounterLast(null, 42))).toBe(42);
    expect(withCounterLast(null, 7).extension).toEqual([{ url: MRN_LAST_URL, valueInteger: 7 }]);
  });

  it("stamps the MRN, replacing one the browser sent and keeping other identifiers", () => {
    const abha = { system: "https://phoenix-clinic.lovable.app/id/abha-demo", value: "a@sbx" };
    expect(
      withMrn({ identifier: [{ system: MRN_SYSTEM, value: "SWC-9999" }, abha] }, "SWC-0612"),
    ).toEqual({ identifier: [{ system: MRN_SYSTEM, value: "SWC-0612" }, abha] });
  });

  it("finds the patients a request creates: POST Patient and POST Patient entries only", () => {
    expect(newPatientsIn("POST", "Patient", { resourceType: "Patient" })).toHaveLength(1);
    expect(newPatientsIn("PUT", "Patient/p1", { resourceType: "Patient" })).toHaveLength(0);
    expect(newPatientsIn("POST", "Observation", { resourceType: "Patient" })).toHaveLength(0);
    const bundle = {
      resourceType: "Bundle",
      entry: [
        { resource: { resourceType: "Binary" }, request: { method: "POST", url: "Binary" } },
        { resource: { resourceType: "Patient" }, request: { method: "POST", url: "Patient" } },
        { resource: { resourceType: "Patient" }, request: { method: "PUT", url: "Patient/p2" } },
      ],
    };
    expect(newPatientsIn("POST", "", bundle)).toHaveLength(1);
  });

  it("starts the counter from the highest MRN in use, outside the story's block", async () => {
    const server = fakeServer({ counter: null, mrns: ["SWC-0563", "SWC-0901", "SWC-0120"] });
    expect(await allocateMrns(config, 1, noSleep)).toEqual(["SWC-0564"]);
    expect(server.last()).toBe(564);
  });

  it("the first two registrations ever, at once: one creates the counter, both get a number", async () => {
    fakeServer({ counter: null, mrns: ["SWC-0562"] });
    const mrns = (await Promise.all([1, 2].map(() => allocateMrns(config, 1, noSleep)))).flat();
    expect(mrns.sort()).toEqual(["SWC-0563", "SWC-0564"]);
  });

  it("two registrations in the same moment get different numbers", async () => {
    const server = fakeServer({ counter: 600 });
    const results = await Promise.all(
      Array.from({ length: 8 }, () => allocateMrns(config, 1, noSleep)),
    );
    const mrns = results.flat();
    expect(new Set(mrns).size).toBe(8);
    expect(mrns.sort()).toEqual(Array.from({ length: 8 }, (_, i) => formatMrn(601 + i)));
    expect(server.puts.ok).toBe(8);
    expect(server.puts.conflict).toBeGreaterThan(0); // they really did collide, and retried
  });

  it("stamps a single create and each new patient of a transaction", async () => {
    fakeServer({ counter: 10 });
    const single = { resourceType: "Patient", name: [{ text: "A" }] };
    await assignMrns(config, "POST", "Patient", single, noSleep);
    expect((single as { identifier?: unknown }).identifier).toEqual([
      { system: MRN_SYSTEM, value: "SWC-0011" },
    ]);
    const bundle = {
      resourceType: "Bundle",
      type: "transaction",
      entry: [
        { resource: { resourceType: "Patient" }, request: { method: "POST", url: "Patient" } },
        { resource: { resourceType: "Patient" }, request: { method: "POST", url: "Patient" } },
      ],
    };
    const r = await assignMrns(config, "POST", "", bundle, noSleep);
    expect(r.count).toBe(2);
    expect(
      bundle.entry.map(
        (e) => (e.resource as unknown as { identifier: { value: string }[] }).identifier[0]!.value,
      ),
    ).toEqual(["SWC-0012", "SWC-0013"]);
    const edit = { resourceType: "Patient" };
    expect((await assignMrns(config, "PUT", "Patient/p1", edit, noSleep)).count).toBe(0);
  });

  it("follows paging links on either scheme", () => {
    expect(relativeTo(config.baseUrl, "http://fhir.example/fhir/t1?_getpages=abc")).toBe(
      "?_getpages=abc",
    );
    expect(relativeTo(config.baseUrl, "https://elsewhere.example/x")).toBeNull();
  });

  it("nobody writes the counter through the proxy, the doctor included", () => {
    for (const role of ["doctor", "frontdesk"] as const) {
      expect(
        checkRequest(role, {
          method: "PUT",
          path: "Basic/c1",
          params: new URLSearchParams(),
          body: { resourceType: "Basic" },
        }).allow,
      ).toBe(false);
    }
  });
});
