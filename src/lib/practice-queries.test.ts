import { afterEach, describe, expect, it, vi } from "vitest";

import {
  buildNoShowCountsBatch,
  buildPracticeDiagnosesUrl,
  buildPracticeFollowUpsUrl,
  buildPracticeInvoicesUrl,
  buildPracticeVisitsUrl,
  buildSeenBeforeUrl,
  postCountBatch,
  searchPages,
} from "./fhir-client";
import { practiceVisitsQuery } from "./practice-queries";

const S = "2026-10-22T00:00:00+05:30";
const E = "2026-11-21T00:00:00+05:30";

afterEach(() => vi.unstubAllGlobals());

describe("the practice searches (spec 09 B)", () => {
  it("anchors visits on the Appointment's date, never Encounter?date or a revinclude", () => {
    const url = decodeURIComponent(buildPracticeVisitsUrl(S, E));
    expect(url).toBe(
      `/api/fhir/Encounter?appointment.date=ge${S}&appointment.date=lt${E}` +
        "&_elements=status,statusHistory,subject&_count=1000",
    );
    expect(url).not.toMatch(/[?&]date=/);
  });

  it("asks only for the fields each section needs", () => {
    expect(decodeURIComponent(buildPracticeDiagnosesUrl(S, E))).toBe(
      `/api/fhir/Condition?category=encounter-diagnosis&recorded-date=ge${S}&recorded-date=lt${E}` +
        "&_elements=code,recordedDate&_count=1000",
    );
    expect(decodeURIComponent(buildPracticeFollowUpsUrl())).toBe(
      "/api/fhir/Appointment?appointment-type=FOLLOWUP" +
        "&_elements=status,start,requestedPeriod,reasonCode,participant,cancelationReason&_count=1000",
    );
    expect(decodeURIComponent(buildSeenBeforeUrl(S))).toBe(
      `/api/fhir/Patient?_has:Appointment:patient:date=lt${S}&_elements=id&_count=1000`,
    );
  });

  it("asks for no amounts unless the clinic records them", () => {
    expect(decodeURIComponent(buildPracticeInvoicesUrl(S, E, false))).toMatch(/_elements=date&/);
    expect(decodeURIComponent(buildPracticeInvoicesUrl(S, E, true))).toMatch(
      /_elements=date,totalGross,note&/,
    );
  });

  it("counts no-shows for both periods in one batch of _summary=count searches", async () => {
    const batch = buildNoShowCountsBatch([
      { start: S, end: E },
      { start: "2026-09-22T00:00:00+05:30", end: S },
    ]);
    expect(batch.type).toBe("batch");
    expect(batch.entry).toHaveLength(4);
    expect(batch.entry.every((e) => e.request.url.endsWith("&_summary=count"))).toBe(true);
    expect(decodeURIComponent(batch.entry[1]!.request.url)).toBe(
      `Appointment?date=ge${S}&date=lt${E}&status=noshow&_summary=count`,
    );

    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            resourceType: "Bundle",
            type: "batch-response",
            entry: [413, 52, 333, 33].map((total) => ({
              response: { status: "200 OK" },
              resource: { resourceType: "Bundle", type: "searchset", total },
            })),
          }),
        ),
    );
    vi.stubGlobal("fetch", fetchMock);
    expect(await postCountBatch(batch)).toEqual([413, 52, 333, 33]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("follows next links and reports the running count", async () => {
    const page = (ids: string[], next?: string) =>
      new Response(
        JSON.stringify({
          resourceType: "Bundle",
          entry: ids.map((id) => ({ resource: { resourceType: "Encounter", id } })),
          link: next ? [{ relation: "next", url: next }] : [],
        }),
      );
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(page(["a", "b"], "/api/fhir?_getpages=x"))
        .mockResolvedValueOnce(page(["c"])),
    );
    const seen: number[] = [];
    const { resources } = await searchPages("/api/fhir/Encounter", (n) => seen.push(n));
    expect(resources.map((r) => (r as { id: string }).id)).toEqual(["a", "b", "c"]);
    expect(seen).toEqual([2, 3]);
  });

  it("caches 5 minutes under [practice] and doesn't refetch on focus", () => {
    const q = practiceVisitsQuery({ start: "2026-10-22", end: "2026-11-21" });
    expect(q.queryKey).toEqual(["practice", "visits", "2026-10-22", "2026-11-21"]);
    expect(q.staleTime).toBe(300_000);
    expect(q.refetchOnWindowFocus).toBe(false);
  });
});
