import { QueryClient } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  allergiesQuery,
  conditionsQuery,
  labsQuery,
  medicationsQuery,
  patientQuery,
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

  it("prefetches only the patient and vitals for the front desk (spec 08 B4)", async () => {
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
    expect(urls).toHaveLength(2);
    expect(urls[0]).toBe("/api/fhir/Patient/p1");
    expect(urls[1]).toMatch(/^\/api\/fhir\/Observation\?/);
  });
});
