import { QueryClient } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  conditionsQuery,
  medicationsQuery,
  patientQuery,
  prefetchPatientDetails,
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

  it("prefetches exactly the four queries the details page reads, and only those", async () => {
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

    prefetchPatientDetails(client, "p1");
    await vi.waitFor(() => expect(urls).toHaveLength(4));
    await vi.waitFor(() =>
      expect(client.getQueryData(medicationsQuery("p1").queryKey)).toBeDefined(),
    );

    for (const key of [
      patientQuery("p1").queryKey,
      vitalsQuery("p1").queryKey,
      conditionsQuery("p1").queryKey,
      medicationsQuery("p1").queryKey,
    ]) {
      expect(client.getQueryData(key)).toBeDefined();
    }
    expect(client.getQueryData(conditionsQuery("p1", true).queryKey)).toBeUndefined();
    expect(urls.some((u) => u.includes("clinical-status=active"))).toBe(true);
    expect(urls.some((u) => u.includes("status=active&_include"))).toBe(true);

    // Fresh data is not fetched again.
    prefetchPatientDetails(client, "p1");
    await new Promise((r) => setTimeout(r, 20));
    expect(urls).toHaveLength(4);
  });
});
