import { QueryClient } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";

import { notePatientSaved, searchPatients } from "./fhir-client";
import {
  allergiesQuery,
  conditionsQuery,
  labsQuery,
  medicationsQuery,
  mergePatientPages,
  nextPatientPage,
  patientQuery,
  latestPrescriptionQuery,
  prefetchPatientDetails,
  recentEncountersQuery,
  smokingStatusQuery,
  vitalsQuery,
} from "./patient-queries";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("patient detail queries", () => {
  it("keeps every key under the patient's detail key", () => {
    expect(patientQuery("p1").queryKey).toEqual(["patients", "detail", "p1"]);
    expect(vitalsQuery("p1").queryKey).toEqual(["patients", "detail", "p1", "vitals"]);
    expect(conditionsQuery("p1").queryKey).toEqual(["patients", "detail", "p1", "conditions"]);
    expect(conditionsQuery("p1", true).queryKey).toEqual([
      "patients",
      "detail",
      "p1",
      "conditions",
      "all",
    ]);
    expect(medicationsQuery("p1", true).queryKey).toEqual([
      "patients",
      "detail",
      "p1",
      "medications",
      "all",
    ]);
  });

  it("prefetches exactly the eight queries the details page starts with, and only those", async () => {
    const urls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        urls.push(url);
        const body = url.startsWith("/api/fhir/Patient/")
          ? { resourceType: "Patient", id: "p1" }
          : { resourceType: "Bundle", entry: [] };
        return new Response(JSON.stringify(body), { status: 200 });
      }),
    );
    const client = new QueryClient({ defaultOptions: { queries: { staleTime: 60_000 } } });

    prefetchPatientDetails(client, "p1", "doctor");
    await vi.waitFor(() => expect(urls).toHaveLength(8));
    await vi.waitFor(() =>
      expect(client.getQueryData(smokingStatusQuery("p1").queryKey)).toBeDefined(),
    );

    for (const key of [
      patientQuery("p1").queryKey,
      vitalsQuery("p1").queryKey,
      conditionsQuery("p1").queryKey,
      medicationsQuery("p1").queryKey,
      labsQuery("p1").queryKey,
      allergiesQuery("p1").queryKey,
      recentEncountersQuery("p1").queryKey,
      smokingStatusQuery("p1").queryKey,
    ]) {
      expect(client.getQueryData(key)).toBeDefined();
    }
    expect(client.getQueryData(conditionsQuery("p1", true).queryKey)).toBeUndefined();
    expect(urls.some((u) => u.includes("clinical-status=active"))).toBe(true);
    expect(urls.some((u) => u.includes("status=active&_include"))).toBe(true);
    expect(urls).toContain(
      "/api/fhir/Observation?patient=p1&category=laboratory&_sort=-date&_count=100",
    );
    expect(urls).toContain("/api/fhir/AllergyIntolerance?patient=p1&clinical-status=active");
    expect(urls).toContain("/api/fhir/Encounter?patient=p1&_sort=-date&_count=5");
    expect(urls).toContain("/api/fhir/Observation?patient=p1&code=72166-2&_sort=-date&_count=1");

    // Fresh data is not fetched again.
    prefetchPatientDetails(client, "p1", "doctor");
    await new Promise((r) => setTimeout(r, 20));
    expect(urls).toHaveLength(8);
  });

  it("prefetches only the patient, vitals and latest slip for the front desk (08 B4, 10b)", async () => {
    const urls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        urls.push(url);
        const body = url.startsWith("/api/fhir/Patient/")
          ? { resourceType: "Patient", id: "p1" }
          : { resourceType: "Bundle", entry: [] };
        return new Response(JSON.stringify(body), { status: 200 });
      }),
    );
    const client = new QueryClient({ defaultOptions: { queries: { staleTime: 60_000 } } });

    prefetchPatientDetails(client, "p1", "front-desk");
    await vi.waitFor(() => expect(client.getQueryData(vitalsQuery("p1").queryKey)).toBeDefined());
    await new Promise((r) => setTimeout(r, 20));
    expect(urls).toHaveLength(3);
    expect(urls[0]).toBe("/api/fhir/Patient/p1");
    expect(urls[1]).toMatch(/^\/api\/fhir\/Observation\?/);
    expect(urls[2]).toBe(
      "/api/fhir/Encounter?patient=p1&status=finished&_sort=-date&_count=1&_elements=id%2Cappointment%2Cperiod",
    );
    expect(client.getQueryData(latestPrescriptionQuery("p1").queryKey)).toBeNull();
  });
});

describe("the patient list's paging (spec 09c D)", () => {
  // A server whose pages overlap and whose last page still has a next link (the reported bug).
  const pages: Record<string, { ids: string[]; next: string | null }> = {
    first: { ids: ["a", "b", "c"], next: "/api/fhir/Patient?_offset=3" },
    "/api/fhir/Patient?_offset=3": { ids: ["c", "d", "e"], next: "/api/fhir/Patient?_offset=6" },
    "/api/fhir/Patient?_offset=6": { ids: ["e", "f"], next: "/api/fhir/Patient?_offset=9" },
    "/api/fhir/Patient?_offset=9": { ids: ["a", "b"], next: "/api/fhir/Patient?_offset=12" },
  };
  function fakeServer() {
    const calls: { url: string; cache: string | null }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit = {}) => {
        calls.push({ url, cache: new Headers(init.headers).get("cache-control") });
        const page = pages[url.includes("_offset") ? url : "first"]!;
        const body = {
          resourceType: "Bundle",
          total: 6,
          entry: page.ids.map((id) => ({ resource: { resourceType: "Patient", id } })),
          link: page.next ? [{ relation: "next", url: page.next }] : [],
        };
        return new Response(JSON.stringify(body), { status: 200 });
      }),
    );
    return calls;
  }

  it("shows each patient once and stops when the count reaches the total", async () => {
    const calls = fakeServer();
    const client = new QueryClient();
    const data = await client.fetchInfiniteQuery({
      queryKey: ["patients", ""],
      queryFn: ({ pageParam }) => searchPatients({ name: "", pageUrl: pageParam }),
      initialPageParam: undefined as string | undefined,
      getNextPageParam: nextPatientPage,
      pages: 10,
    });
    const merged = mergePatientPages(data.pages);
    expect(merged.patients.map((p) => p.id)).toEqual(["a", "b", "c", "d", "e", "f"]);
    expect(merged.hasMore).toBe(false);
    // Three pages, not ten: the fourth (repeats, with a next link) is never asked for.
    expect(calls).toHaveLength(3);
    expect(calls[0]!.url).toContain("_sort=given%2C_id");
  });

  it("hides Load more when the last page has no next link, even below the total", () => {
    const page = (ids: string[], nextUrl: string | null) => ({
      patients: ids.map((id) => ({ resourceType: "Patient" as const, id })),
      nextUrl,
      total: 10,
    });
    expect(mergePatientPages([page(["a"], "/n")]).hasMore).toBe(true);
    expect(mergePatientPages([page(["a"], null)]).hasMore).toBe(false);
    expect(mergePatientPages([]).hasMore).toBe(false);
  });

  it("asks HAPI not to use its search cache only on a first page soon after a save", async () => {
    const calls = fakeServer();
    const now = Date.now();
    await searchPatients({ name: "", now: now + 10 * 60_000 });
    notePatientSaved(now);
    await searchPatients({ name: "", now: now + 1_000 });
    await searchPatients({ name: "", pageUrl: "/api/fhir/Patient?_offset=3", now: now + 1_000 });
    await searchPatients({ name: "", now: now + 61_000 });
    expect(calls.map((c) => c.cache)).toEqual([null, "no-cache", null, null]);
  });
});
