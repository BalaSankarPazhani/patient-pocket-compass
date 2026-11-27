import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";

import { buildDayVisitsUrl, type DayVisitsResult } from "./fhir-client";
import { clinicDate } from "./clinic-time";
import {
  bookVisit,
  clinicQuery,
  dayVisitsKey,
  dayVisitsQuery,
  patientDayVisitsQuery,
  useRecordVitals,
  useVisitActions,
} from "./visit-queries";
import { TOKEN_SYSTEM, queueStats, toVisits, type FhirAppointment, type Visit } from "./visits";

// A fixed clinic morning: the visits below arrive "10 minutes ago" on "today", which fails just
// after midnight IST with the real clock. Only Date is faked; timers stay real for waitFor.
vi.useFakeTimers({ toFake: ["Date"] });
vi.setSystemTime(new Date("2026-11-24T11:30:00+05:30"));

afterEach(() => {
  vi.unstubAllGlobals();
});

afterAll(() => {
  vi.useRealTimers();
});

const clinic = {
  doctor: { reference: "Practitioner/anu" },
  frontDesk: { reference: "Practitioner/sheikh" },
  location: { reference: "Location/opd" },
  organization: { reference: "Organization/clinic" },
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

describe("the day query", () => {
  it("is one request with the includes and only Patient fields subsetted", () => {
    const url = decodeURIComponent(
      buildDayVisitsUrl("2026-11-19T00:00:00+05:30", "2026-11-20T00:00:00+05:30"),
    );
    expect(url).toBe(
      "/api/fhir/Appointment?date=ge2026-11-19T00:00:00+05:30&date=lt2026-11-20T00:00:00+05:30" +
        "&_include=Appointment:patient&_revinclude=Encounter:appointment" +
        "&_revinclude:iterate=Observation:encounter" +
        "&_revinclude:iterate=Appointment:supporting-info" +
        "&_elements=Patient.name,Patient.gender,Patient.birthDate,Patient.photo&_count=1000",
    );
    expect(dayVisitsQuery("2026-11-19").queryKey).toEqual(["visits", "day", "2026-11-19"]);
  });
});

describe("booking", () => {
  it("takes the next token, and the one after if another device just took it", async () => {
    const date = clinicDate();
    const posts: { url: string; ifNoneExist: string | null; body: FhirAppointment }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit) => {
        const headers = new Headers(init.headers);
        const body = JSON.parse(String(init.body));
        posts.push({ url, ifNoneExist: headers.get("If-None-Exist"), body });
        if (url === "/api/fhir/Appointment") {
          // Token 3 already exists on the server (taken elsewhere): 200 with theirs.
          return body.identifier[0].value.endsWith("/3")
            ? json({ ...body, id: "theirs" }, 200)
            : json({ ...body, id: "a-new", meta: { versionId: "1" } }, 201);
        }
        return json({ ...body, id: "e-new", meta: { versionId: "1" } }, 201);
      }),
    );
    const client = new QueryClient();
    client.setQueryData(clinicQuery.queryKey, clinic);
    const day: DayVisitsResult = {
      appointments: [1, 2].map((n) => ({
        resourceType: "Appointment",
        id: `a${n}`,
        status: "fulfilled",
        identifier: [{ system: TOKEN_SYSTEM, value: `${date}/${n}` }],
      })),
      encounters: [],
      patients: [],
      observations: [],
      followUps: [],
      truncated: false,
    };
    client.setQueryData(dayVisitsKey(date), day);

    const result = await bookVisit(client, {
      patient: { resourceType: "Patient", id: "p1", name: [{ given: ["Asha"], family: "R" }] },
      type: "walk-in",
      date,
      start: new Date(),
      reason: "Fever",
    });

    expect(result.token).toBe(4);
    expect(posts.map((p) => p.ifNoneExist)).toEqual([
      `identifier=${TOKEN_SYSTEM}|${date}/3`,
      `identifier=${TOKEN_SYSTEM}|${date}/4`,
      null,
    ]);
    expect(posts[2]?.url).toBe("/api/fhir/Encounter");
    // The new visit is in the cached day at once, checked in, with its patient.
    const cached = client.getQueryData<DayVisitsResult>(dayVisitsKey(date))!;
    const visits = toVisits(cached);
    expect(visits.find((v) => v.id === "a-new")?.stage).toBe("front-desk");
    expect(visits.find((v) => v.id === "a-new")?.patient?.id).toBe("p1");
  });
});

describe("status changes", () => {
  const date = clinicDate();
  const arrivedAt = new Date(Date.now() - 10 * 60_000).toISOString();
  const seed = (): DayVisitsResult => ({
    appointments: [
      {
        resourceType: "Appointment",
        id: "a1",
        meta: { versionId: "2" },
        status: "arrived",
        start: arrivedAt,
        identifier: [{ system: TOKEN_SYSTEM, value: `${date}/1` }],
        participant: [{ actor: { reference: "Patient/p1" }, status: "accepted" }],
      },
    ],
    encounters: [
      {
        resourceType: "Encounter",
        id: "e1",
        meta: { versionId: "1" },
        status: "arrived",
        appointment: [{ reference: "Appointment/a1" }],
        period: { start: arrivedAt },
        statusHistory: [{ status: "arrived", period: { start: arrivedAt } }],
      },
    ],
    patients: [],
    observations: [],
    followUps: [],
    truncated: false,
  });

  function setup(respond: (url: string, init: RequestInit) => Response | Promise<Response>) {
    const calls: { method: string; url: string; ifMatch: string | null }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit = {}) => {
        calls.push({
          method: init.method ?? "GET",
          url,
          ifMatch: new Headers(init.headers).get("If-Match"),
        });
        return respond(url, init);
      }),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(dayVisitsKey(date), seed());
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(() => useVisitActions(), { wrapper });
    const visit = () => toVisits(client.getQueryData<DayVisitsResult>(dayVisitsKey(date))!)[0]!;
    const stats = () =>
      queueStats(toVisits(client.getQueryData<DayVisitsResult>(dayVisitsKey(date))!), new Date());
    return { calls, client, result, visit, stats };
  }

  it("moves the tiles before the server answers, then saves with one PUT using If-Match", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const { calls, result, visit, stats } = setup(async (_url, init) => {
      await gate;
      const body = JSON.parse(String(init.body));
      return json({ ...body, meta: { versionId: "2" } });
    });
    expect(stats()).toMatchObject({ frontDesk: 1, waiting: 1 });

    act(() => result.current.run("send-to-doctor", visit()));
    await waitFor(() => expect(visit().stage).toBe("ready"));
    expect(stats()).toMatchObject({ frontDesk: 0, waiting: 1 });

    release();
    await waitFor(() => expect(visit().encounter?.meta?.versionId).toBe("2"));
    const writes = calls.filter((c) => c.method !== "GET");
    expect(writes).toEqual([{ method: "PUT", url: "/api/fhir/Encounter/e1", ifMatch: 'W/"1"' }]);
  });

  it("rolls back when the server reports a conflict", async () => {
    const { result, visit, stats } = setup((url, init) =>
      init.method === "PUT"
        ? json({ resourceType: "OperationOutcome", issue: [{ diagnostics: "HAPI-0989" }] }, 409)
        : json({ resourceType: "Bundle", entry: [] }),
    );
    act(() => result.current.run("call-in", visit()));
    await waitFor(() => expect(result.current.pendingIds.size).toBe(0));
    expect(visit().stage).toBe("front-desk");
    expect(stats()).toMatchObject({ withDoctor: 0, frontDesk: 1 });
  });
});

describe("recording vitals", () => {
  const date = clinicDate();
  const arrivedAt = new Date(Date.now() - 10 * 60_000).toISOString();
  const seed = (): DayVisitsResult => ({
    appointments: [
      {
        resourceType: "Appointment",
        id: "a1",
        meta: { versionId: "2" },
        status: "arrived",
        start: arrivedAt,
        identifier: [{ system: TOKEN_SYSTEM, value: `${date}/1` }],
        participant: [{ actor: { reference: "Patient/p1" }, status: "accepted" }],
      },
    ],
    encounters: [
      {
        resourceType: "Encounter",
        id: "e1",
        meta: { versionId: "4" },
        status: "arrived",
        appointment: [{ reference: "Appointment/a1" }],
        statusHistory: [{ status: "arrived", period: { start: arrivedAt } }],
      },
    ],
    patients: [],
    observations: [],
    followUps: [],
    truncated: false,
  });

  function setup(
    respond: (body: {
      entry: { resource: { resourceType: string } }[];
    }) => Response | Promise<Response>,
  ) {
    const calls: { method: string; url: string }[] = [];
    // What a refetch of the day returns: the seed plus whatever a successful save stored.
    let server = seed();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit = {}) => {
        calls.push({ method: init.method ?? "GET", url });
        if ((init.method ?? "GET") === "GET") {
          return json({
            resourceType: "Bundle",
            entry: [...server.appointments, ...server.encounters, ...server.observations].map(
              (resource) => ({ resource }),
            ),
          });
        }
        const response = await respond(JSON.parse(String(init.body)));
        if (response.ok) {
          const saved = (await response.clone().json()) as {
            entry: { resource: { resourceType: string } }[];
          };
          const resources = saved.entry.map((e) => e.resource);
          server = {
            ...server,
            encounters: resources.filter(
              (r) => r.resourceType === "Encounter",
            ) as DayVisitsResult["encounters"],
            observations: resources.filter(
              (r) => r.resourceType === "Observation",
            ) as DayVisitsResult["observations"],
          };
        }
        return response;
      }),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(dayVisitsKey(date), seed());
    client.setQueryData(clinicQuery.queryKey, clinic);
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(() => useRecordVitals(), { wrapper });
    const visit = () => toVisits(client.getQueryData<DayVisitsResult>(dayVisitsKey(date))!)[0]!;
    return { calls, client, result, visit };
  }

  it("saves everything in one transaction POST and moves the visit to Ready at once", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const { calls, result, visit } = setup(async (body) => {
      await gate;
      return json({
        resourceType: "Bundle",
        type: "transaction-response",
        entry: body.entry.map((e, i) => ({
          resource:
            e.resource.resourceType === "Encounter"
              ? { ...e.resource, meta: { versionId: "5" } }
              : { ...e.resource, id: `saved-${i}`, meta: { versionId: "1" } },
          response: { status: "201 Created" },
        })),
      });
    });

    let saving: Promise<unknown> = Promise.resolve();
    act(() => {
      saving = result.current.mutateAsync({
        visit: visit(),
        values: { heartRate: 110, temperature: 37 },
      });
    });
    await waitFor(() => expect(visit().stage).toBe("ready"));
    expect(visit().observations).toHaveLength(2);

    release();
    await act(() => saving);
    const writes = calls.filter((c) => c.method !== "GET");
    expect(writes).toEqual([{ method: "POST", url: "/api/fhir" }]);
    expect(visit().observations.map((o) => o.id)).toEqual(["saved-0", "saved-1"]);
    expect(visit().observations[0]?.["performer"]).toEqual([{ reference: "Practitioner/sheikh" }]);
  });

  it("saves nothing and rolls back on a version conflict", async () => {
    const { calls, result, visit } = setup(() =>
      json({ resourceType: "OperationOutcome", issue: [{ diagnostics: "HAPI-0989" }] }, 409),
    );
    await act(async () => {
      await expect(
        result.current.mutateAsync({ visit: visit(), values: { heartRate: 72 } }),
      ).rejects.toMatchObject({ status: 409 });
    });
    expect(visit().stage).toBe("front-desk");
    expect(visit().observations).toEqual([]);
    expect(calls.filter((c) => c.method !== "GET")).toHaveLength(1);
  });
});

describe("today's visits on the patient page (spec 12 B1)", () => {
  it("refreshes every 15 s for a live visit, never for a done one, and on focus", () => {
    const client = new QueryClient();
    const live = { stage: "ready" } as Visit;
    const done = { stage: "done" } as Visit;
    const interval = (visit: Visit | null) => {
      const options = patientDayVisitsQuery("2026-11-27", client, () => visit);
      const fn = options.refetchInterval as (q: unknown) => number | false;
      return fn({ state: { data: { appointments: [] } } });
    };
    expect(interval(live)).toBe(15_000);
    expect(interval(done)).toBe(false);
    expect(interval(null)).toBe(false);
    const options = patientDayVisitsQuery("2026-11-27", client, () => live);
    expect(options.refetchOnWindowFocus).toBe(true);
    expect(options.refetchIntervalInBackground).toBeUndefined(); // React Query's default: not in the background
    expect(options.queryKey).toEqual(["visits", "day", "2026-11-27"]); // the queue's own cache
  });
});
