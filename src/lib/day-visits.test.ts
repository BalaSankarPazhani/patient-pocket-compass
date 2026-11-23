import { afterEach, describe, expect, it, vi } from "vitest";

import type { FhirObservation } from "./clinical";
import { DAY_PAGE_SIZE, dayIncludeGaps, getDayVisits } from "./fhir-client";
import type { FhirPatient } from "./patient";
import { toVisits, type FhirAppointment, type FhirEncounter } from "./visits";

/**
 * A fake HAPI for a clinic day (spec 10b task 1). Like the real server it counts
 * `_include`/`_revinclude` results against `_count` and silently drops what doesn't fit, with no
 * `next` link. Plain searches page with `next` links.
 */
type Res = FhirAppointment | FhirEncounter | FhirPatient | FhirObservation;

const DAY = "2026-12-20";
const START = `${DAY}T00:00:00+05:30`;
const END = "2026-12-21T00:00:00+05:30";

function busyDay(visits: number, vitalsPerVisit = 8) {
  const appointments: FhirAppointment[] = [];
  const patients: FhirPatient[] = [];
  const encounters: FhirEncounter[] = [];
  const observations: FhirObservation[] = [];
  const followUps: FhirAppointment[] = [];
  for (let i = 1; i <= visits; i++) {
    patients.push({ resourceType: "Patient", id: `p${i}`, name: [{ family: `ZZTest-${i}` }] });
    appointments.push({
      resourceType: "Appointment",
      id: `a${i}`,
      status: "fulfilled",
      start: `${DAY}T09:${String(i % 60).padStart(2, "0")}:00+05:30`,
      identifier: [{ system: "https://phoenix-clinic.lovable.app/token", value: `${DAY}/${i}` }],
      participant: [{ actor: { reference: `Patient/p${i}` }, status: "accepted" }],
    } as FhirAppointment);
    encounters.push({
      resourceType: "Encounter",
      id: `e${i}`,
      status: "finished",
      subject: { reference: `Patient/p${i}` },
      appointment: [{ reference: `Appointment/a${i}` }],
    });
    for (let v = 0; v < vitalsPerVisit; v++) {
      observations.push({
        resourceType: "Observation",
        id: `o${i}-${v}`,
        status: "final",
        encounter: { reference: `Encounter/e${i}` },
      } as FhirObservation);
    }
    if (i % 2 === 0) {
      followUps.push({
        resourceType: "Appointment",
        id: `f${i}`,
        status: "proposed",
        appointmentType: { coding: [{ code: "FOLLOWUP" }] },
        supportingInformation: [{ reference: `Encounter/e${i}` }],
        participant: [{ actor: { reference: `Patient/p${i}` }, status: "needs-action" }],
      } as FhirAppointment);
    }
  }
  return { appointments, patients, encounters, observations, followUps };
}

type Day = ReturnType<typeof busyDay>;

const pagedSets = new Map<string, Res[]>();

function bundle(entries: { resource: Res; mode: string }[], next?: string) {
  return {
    resourceType: "Bundle",
    type: "searchset",
    entry: entries.map(({ resource, mode }) => ({ resource, search: { mode } })),
    ...(next ? { link: [{ relation: "next", url: next }] } : {}),
  };
}

function page(key: string, all: Res[], offset: number, count: number) {
  const slice = all.slice(offset, offset + count);
  const more = offset + count < all.length;
  return bundle(
    slice.map((resource) => ({ resource, mode: "match" })),
    more
      ? `/api/fhir?_getpages=${key}&_getpagesoffset=${offset + count}&_count=${count}`
      : undefined,
  );
}

function fakeHapi(day: Day, opts: { dropPatient?: string } = {}) {
  const urls: string[] = [];
  const list = (v: string | null) => (v ? v.split(",") : []);
  const fetchMock = vi.fn(async (input: string) => {
    urls.push(input);
    const url = new URL(input, "http://local");
    const p = url.searchParams;
    const count = Number(p.get("_count") ?? 20);
    const type = url.pathname.replace("/api/fhir", "").replace(/^\//, "");
    let body: unknown;
    if (p.has("_getpages")) {
      const key = p.get("_getpages")!;
      body = page(key, pagedSets.get(key)!, Number(p.get("_getpagesoffset")), count);
    } else if (type === "Appointment" && p.has("date")) {
      // The day search: matches, then includes in HAPI's order, cut at _count.
      const encounterIds = new Set(day.encounters.map((e) => e.id));
      const included = [
        ...day.patients.filter((x) => x.id !== opts.dropPatient),
        ...day.encounters,
        ...day.observations,
        ...day.followUps.filter((f) =>
          encounterIds.has(f.supportingInformation![0]!.reference!.split("/")[1]),
        ),
      ];
      const entries = [
        ...day.appointments.map((resource) => ({ resource: resource as Res, mode: "match" })),
        ...included.map((resource) => ({ resource, mode: "include" })),
      ].slice(0, count);
      body = bundle(entries);
    } else {
      let all: Res[] = [];
      if (type === "Encounter") {
        const ids = list(p.get("appointment"));
        all = day.encounters.filter((e) =>
          ids.includes(e.appointment![0]!.reference!.split("/")[1]!),
        );
      } else if (type === "Observation") {
        const ids = list(p.get("encounter"));
        all = day.observations.filter((o) =>
          ids.includes(String((o["encounter"] as { reference: string }).reference.split("/")[1])),
        );
      } else if (type === "Appointment") {
        const refs = list(p.get("supporting-info"));
        all = day.followUps.filter((f) => refs.includes(f.supportingInformation![0]!.reference!));
      } else if (type === "Patient") {
        const ids = list(p.get("_id"));
        all = day.patients.filter((x) => ids.includes(x.id!));
      }
      const key = `k${pagedSets.size}`;
      pagedSets.set(key, all);
      body = page(key, all, 0, count);
    }
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { "content-type": "application/fhir+json" },
    });
  });
  vi.stubGlobal("fetch", fetchMock);
  return urls;
}

function expectComplete(
  result: Awaited<ReturnType<typeof getDayVisits>>,
  day: Day,
  vitalsPerVisit = 8,
) {
  const visits = toVisits(result);
  expect(visits).toHaveLength(day.appointments.length);
  for (const v of visits) {
    expect(v.patient?.id).toBe(v.patientId);
    expect(v.encounter?.id).toBe(`e${v.id.slice(1)}`);
    expect(v.observations).toHaveLength(vitalsPerVisit);
    expect(Boolean(v.followUp)).toBe(Number(v.id.slice(1)) % 2 === 0);
  }
  expect(result.followUps).toHaveLength(day.followUps.length);
}

afterEach(() => {
  vi.unstubAllGlobals();
  pagedSets.clear();
});

describe("getDayVisits on a server that drops includes past _count (spec 10b)", () => {
  it("loads a busy day — 40 visits with full vitals — in ONE request", async () => {
    const day = busyDay(40);
    const urls = fakeHapi(day);
    const result = await getDayVisits(START, END);
    expect(urls).toHaveLength(1);
    expect(new URL(urls[0]!, "http://local").searchParams.get("_count")).toBe(
      String(DAY_PAGE_SIZE),
    );
    expectComplete(result, day);
  });

  it("fetches everything the server dropped when the page comes back full", async () => {
    const day = busyDay(100); // 100 + 100 + 100 + 800 + 50 entries: 1150 > 1000
    const urls = fakeHapi(day);
    const result = await getDayVisits(START, END);
    expectComplete(result, day);
    // The day search, then Encounters (100 appointment ids, one search), then vitals and follow-ups.
    expect(urls.map((u) => u.split("?")[0])).toEqual([
      "/api/fhir/Appointment",
      "/api/fhir/Encounter",
      "/api/fhir/Observation",
      "/api/fhir/Appointment",
    ]);
    const vitals = new URL(urls[2]!, "http://local").searchParams;
    expect(vitals.get("category")).toBe("vital-signs"); // the front desk's proxy policy
  });

  it("follows next links when a refetch spans pages", async () => {
    const day = busyDay(100, 12); // 1200 vitals: two pages
    const urls = fakeHapi(day);
    const result = await getDayVisits(START, END);
    expectComplete(result, day, 12);
    expect(urls.some((u) => u.includes("_getpages"))).toBe(true);
  });

  it("fetches a patient the include left out by id, with the queue's fields only", async () => {
    const day = busyDay(5);
    const urls = fakeHapi(day, { dropPatient: "p3" });
    const result = await getDayVisits(START, END);
    expectComplete(result, day);
    expect(urls).toHaveLength(2);
    const second = new URL(urls[1]!, "http://local");
    expect(second.pathname).toBe("/api/fhir/Patient");
    expect(second.searchParams.get("_id")).toBe("p3");
    expect(second.searchParams.get("_elements")).toBe("name,gender,birthDate,photo");
  });
});

describe("dayIncludeGaps", () => {
  const empty = { appointments: [], encounters: [], patients: [], observations: [], followUps: [] };

  it("treats a full page as truncated", () => {
    expect(dayIncludeGaps({ ...empty, truncated: false }, DAY_PAGE_SIZE).full).toBe(true);
    expect(dayIncludeGaps({ ...empty, truncated: false }, DAY_PAGE_SIZE - 1).full).toBe(false);
  });

  it("treats an Observation pointing at a missing Encounter as truncated", () => {
    const day = busyDay(1);
    const result = { ...day, encounters: [], truncated: false };
    expect(dayIncludeGaps(result, 12).full).toBe(true);
  });

  it("lists missing patients once each", () => {
    const day = busyDay(2);
    const twice = [...day.appointments, { ...day.appointments[0]!, id: "a9" }];
    const result = { ...day, appointments: twice, patients: [], truncated: false };
    expect(dayIncludeGaps(result, 12).patientIds).toEqual(["p1", "p2"]);
  });
});
