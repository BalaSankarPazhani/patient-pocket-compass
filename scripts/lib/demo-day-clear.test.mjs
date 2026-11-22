import { describe as group, expect, it } from "vitest";

import { checkDay, clinicDateOf, describe, planClear } from "./demo-day-clear.mjs";

const TAG = [{ system: "https://phoenix-clinic.lovable.app/tag", code: "demo" }];
const TOKEN = "https://phoenix-clinic.lovable.app/token";
const ENC_EXT = "https://phoenix-clinic.lovable.app/StructureDefinition/invoice-encounter";

const appt = (id, start, extra = {}) => ({
  resourceType: "Appointment",
  id,
  meta: { tag: TAG },
  identifier: [{ system: TOKEN, value: `${start.slice(0, 10)}/${id}` }],
  status: "arrived",
  start,
  ...extra,
});
const enc = (id, apptId, start, end, extra = {}) => ({
  resourceType: "Encounter",
  id,
  meta: { tag: TAG },
  status: end ? "finished" : "triaged",
  subject: { reference: "Patient/p1" },
  appointment: [{ reference: `Appointment/${apptId}` }],
  period: { start, ...(end ? { end } : {}) },
  ...extra,
});
const obs = (id, encId, extra = {}) => ({
  resourceType: "Observation",
  id,
  encounter: { reference: `Encounter/${encId}` },
  effectiveDateTime: "2026-11-25T10:00:00+05:30",
  ...extra,
});

/**
 * A tiny FHIR server over `resources`, with HAPI's search semantics for the parameters the
 * planner may use — including Encounter `date` as period OVERLAP (an open period never ends).
 */
function fakeServer(resources) {
  const searched = [];
  const search = async (path) => {
    searched.push(path);
    const [type, query] = path.split("?");
    const params = new URLSearchParams(query);
    const refs = (name) => params.get(name)?.split(",") ?? null;
    return resources.filter((r) => {
      if (r.resourceType !== type) return false;
      for (const [name, value] of params) {
        if (name === "_count") continue;
        if (name === "_tag" && !r.meta?.tag?.some((t) => `${t.system}|${t.code}` === value)) {
          return false;
        }
        if (name === "date") {
          const op = value.slice(0, 2);
          const at = Date.parse(value.slice(2));
          const [lo, hi] =
            type === "Appointment"
              ? [Date.parse(r.start), Date.parse(r.start)]
              : [Date.parse(r.period.start), r.period.end ? Date.parse(r.period.end) : Infinity];
          if (op === "ge" && !(hi >= at)) return false;
          if (op === "lt" && !(lo < at)) return false;
        }
      }
      const pointsAt = (got, want) => want.includes(got);
      if (
        refs("appointment") &&
        !r.appointment?.some((x) => pointsAt(x.reference, refs("appointment")))
      )
        return false;
      if (
        refs("supporting-info") &&
        !r.supportingInformation?.some((x) => pointsAt(x.reference, refs("supporting-info")))
      )
        return false;
      if (refs("encounter") && !pointsAt(r.encounter?.reference, refs("encounter"))) return false;
      if (refs("subject") && !pointsAt(r.subject?.reference, refs("subject"))) return false;
      return true;
    });
  };
  return { search, searched };
}

/** 20 Nov: one finished visit and one still triaged (open period). 25 Nov: one demo visit. */
function twoDays() {
  return [
    appt("a20-1", "2026-11-20T17:00:00+05:30", { status: "fulfilled" }),
    enc("e20-1", "a20-1", "2026-11-20T17:00:00+05:30", "2026-11-20T17:20:00+05:30"),
    appt("a20-2", "2026-11-20T17:45:00+05:30"),
    enc("e20-2", "a20-2", "2026-11-20T17:45:00+05:30"), // unfinished: overlaps every later day
    obs("o20-2", "e20-2"),
    appt("a25-1", "2026-11-25T10:00:00+05:30"),
    enc("e25-1", "a25-1", "2026-11-25T10:00:00+05:30"),
    obs("o25-1", "e25-1"),
  ];
}

group("clinicDateOf", () => {
  it("gives the IST date, across UTC midnight", () => {
    expect(clinicDateOf("2026-11-20T23:30:00+05:30")).toBe("2026-11-20");
    expect(clinicDateOf("2026-11-19T19:00:00Z")).toBe("2026-11-20");
    expect(clinicDateOf("2026-11-20")).toBe("2026-11-20");
    expect(clinicDateOf(undefined)).toBeNull();
  });
});

group("planClear", () => {
  it("the fake server reproduces the trap: Encounter?date for 25 Nov returns 20 Nov's open visit", async () => {
    const { search } = fakeServer(twoDays());
    const found = await search(
      `Encounter?date=ge${encodeURIComponent("2026-11-25T00:00:00+05:30")}` +
        `&date=lt${encodeURIComponent("2026-11-26T00:00:00+05:30")}`,
    );
    expect(found.map((e) => e.id).sort()).toEqual(["e20-2", "e25-1"]);
  });

  it("clearing 25 Nov touches only 25 Nov, never 20 Nov's unfinished Encounter", async () => {
    const { search, searched } = fakeServer(twoDays());
    const { problems, order } = await planClear("2026-11-25", search);
    expect(problems).toEqual([]);
    expect(order.map((r) => r.id)).toEqual(["o25-1", "e25-1", "a25-1"]);
    expect(searched.some((p) => p.startsWith("Encounter?date"))).toBe(false);
  });

  it("clearing 20 Nov takes both of 20 Nov's visits and their vitals, nothing of 25 Nov", async () => {
    const { search } = fakeServer(twoDays());
    const { problems, order } = await planClear("2026-11-20", search);
    expect(problems).toEqual([]);
    expect(order.map((r) => r.id).sort()).toEqual(
      ["a20-1", "a20-2", "e20-1", "e20-2", "o20-2"].sort(),
    );
  });

  it("ignores untagged appointments and those the date search returns for another day", async () => {
    const data = [...twoDays(), { ...appt("a25-untagged", "2026-11-25T11:00:00+05:30"), meta: {} }];
    const lenient = async (path) =>
      path.startsWith("Appointment?date")
        ? data.filter((r) => r.resourceType === "Appointment")
        : [];
    const { order } = await planClear("2026-11-25", lenient);
    expect(order.map((r) => r.id)).toEqual(["a25-1"]);
  });

  it("deletes a follow-up the day's visit booked (dated later), before the Encounter", async () => {
    const data = [
      ...twoDays(),
      appt("f-1", "2026-12-09T10:00:00+05:30", {
        status: "booked",
        supportingInformation: [{ reference: "Encounter/e25-1" }],
      }),
    ];
    const { problems, order } = await planClear("2026-11-25", fakeServer(data).search);
    expect(problems).toEqual([]);
    const ids = order.map((r) => r.id);
    expect(ids).toContain("f-1");
    expect(ids.indexOf("f-1")).toBeLessThan(ids.indexOf("e25-1"));
    expect(ids.indexOf("e25-1")).toBeLessThan(ids.indexOf("a25-1"));
  });

  it("refuses when a follow-up has already been checked in (a visit on another day)", async () => {
    const data = [
      ...twoDays(),
      appt("f-1", "2026-12-09T10:00:00+05:30", {
        supportingInformation: [{ reference: "Encounter/e25-1" }],
      }),
      enc("ef-1", "f-1", "2026-12-09T10:05:00+05:30"),
    ];
    const { problems } = await planClear("2026-11-25", fakeServer(data).search);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/Encounter\/ef-1 .*2026-12-09.*follow-up already checked in/);
  });

  it("finds Invoices by their encounter extension, only for the day's Encounters", async () => {
    const inv = (id, encId) => ({
      resourceType: "Invoice",
      id,
      subject: { reference: "Patient/p1" },
      date: "2026-11-25T10:30:00+05:30",
      extension: [{ url: ENC_EXT, valueReference: { reference: `Encounter/${encId}` } }],
    });
    const data = [...twoDays(), inv("i25", "e25-1"), inv("i20", "e20-1")];
    const { order } = await planClear("2026-11-25", fakeServer(data).search);
    expect(order.map((r) => r.id)).toEqual(["i25", "o25-1", "e25-1", "a25-1"]);
  });

  it("puts derived Observations (BMI) before the ones they cite", async () => {
    const data = [
      ...twoDays(),
      obs("bmi", "e25-1", { derivedFrom: [{ reference: "Observation/o25-1" }] }),
    ];
    const { order } = await planClear("2026-11-25", fakeServer(data).search);
    const ids = order.map((r) => r.id);
    expect(ids.indexOf("bmi")).toBeLessThan(ids.indexOf("o25-1"));
  });
});

group("planClear and the history seed (spec 09 A8)", () => {
  const HISTORY = [{ system: "https://phoenix-clinic.lovable.app/tag", code: "demo-history" }];
  const history = (r) => ({ ...r, meta: { tag: HISTORY } });

  it("clearing a demo day never selects history on the same day", async () => {
    const data = [
      ...twoDays(),
      history(appt("h25-1", "2026-11-25T09:30:00+05:30", { status: "fulfilled" })),
      history(enc("eh25-1", "h25-1", "2026-11-25T09:30:00+05:30", "2026-11-25T09:50:00+05:30")),
      history(obs("oh25-1", "eh25-1")),
    ];
    const { problems, order } = await planClear("2026-11-25", fakeServer(data).search);
    expect(problems).toEqual([]);
    expect(order.map((r) => r.id)).toEqual(["o25-1", "e25-1", "a25-1"]);
  });

  it("a day with only history has nothing to clear", async () => {
    const data = [
      history(appt("h24-1", "2026-11-24T09:30:00+05:30", { status: "fulfilled" })),
      history(enc("eh24-1", "h24-1", "2026-11-24T09:30:00+05:30", "2026-11-24T09:50:00+05:30")),
    ];
    const { order } = await planClear("2026-11-24", fakeServer(data).search);
    expect(order).toEqual([]);
  });
});

group("checkDay", () => {
  it("refuses an Encounter whose Appointment is dated another day", () => {
    const a20 = appt("a20-2", "2026-11-20T17:45:00+05:30");
    const e20 = enc("e20-2", "a20-2", "2026-11-20T17:45:00+05:30");
    const problems = checkDay("2026-11-25", new Map([["a20-2", a20]]), new Map([["e20-2", e20]]));
    expect(problems).toHaveLength(2);
    expect(problems[0]).toMatch(/Appointment\/a20-2 .*dated 2026-11-20, not 2026-11-25/);
    expect(problems[1]).toMatch(/Encounter\/e20-2 .*Appointment\/a20-2 dated 2026-11-20/);
  });

  it("refuses an Encounter that belongs to no Appointment of the day", () => {
    const e = enc("lone", "elsewhere", "2026-11-25T09:00:00+05:30");
    const problems = checkDay("2026-11-25", new Map(), new Map([["lone", e]]));
    expect(problems[0]).toMatch(/no Appointment of this day/);
  });
});

group("describe", () => {
  it("lists type/id, the resource's date and an Appointment's token", () => {
    const line = describe(appt("a25-1", "2026-11-25T10:00:00+05:30"));
    expect(line).toMatch(
      /^Appointment\/a25-1 +2026-11-25T10:00:00\+05:30 2026-11-25\/a25-1 arrived$/,
    );
    expect(describe(obs("o", "e"))).toMatch(/Observation\/o +2026-11-25T10:00:00\+05:30$/);
  });
});
