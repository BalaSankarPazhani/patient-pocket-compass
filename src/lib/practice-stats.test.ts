import { describe, expect, it } from "vitest";

import { DEFAULT_HOURS } from "./clinic-settings";
import {
  arrivalHeatmap,
  busiestDayTakeaway,
  classifyFollowUps,
  compare,
  dailyRows,
  followUpSummary,
  markNew,
  moneySummary,
  openHoursFrom,
  practiceRange,
  quantile,
  summarise,
  toPracticeVisits,
  topDiagnoses,
  waitOf,
  type PracticeEncounter,
} from "./practice-stats";

const at = (date: string, hhmm: string) => `${date}T${hhmm}:00+05:30`;

/** A finished visit: arrived, triaged, called in after `wait`, `consult` minutes with the doctor. */
function encounter(
  patient: string,
  date: string,
  arrived: string,
  wait: number,
  consult: number,
  status = "finished",
): PracticeEncounter {
  const t = (min: number) => new Date(Date.parse(at(date, arrived)) + min * 60_000).toISOString();
  return {
    resourceType: "Encounter",
    status,
    subject: { reference: `Patient/${patient}` },
    statusHistory: [
      { status: "arrived", period: { start: t(0), end: t(3) } },
      { status: "triaged", period: { start: t(3), end: t(wait) } },
      { status: "in-progress", period: { start: t(wait), end: t(wait + consult) } },
      { status: "finished", period: { start: t(wait + consult) } },
    ],
  };
}

describe("practiceRange", () => {
  it("is the last N complete days before today and the N days before those", () => {
    expect(practiceRange("7", "2026-11-21")).toEqual({
      key: "7",
      days: 7,
      current: { start: "2026-11-14", end: "2026-11-21" },
      previous: { start: "2026-11-07", end: "2026-11-14" },
    });
  });
});

describe("toPracticeVisits", () => {
  it("reads arrival, call-in and consult from statusHistory, in clinic time", () => {
    const [v] = toPracticeVisits([encounter("p1", "2026-11-16", "18:20", 25, 9)]);
    expect(v!.date).toBe("2026-11-16");
    expect(v!.patientId).toBe("p1");
    expect(waitOf(v!)).toBe(25);
    expect(v!.consult).toBe(9);
  });

  it("clamps at 0 when two devices' demo clocks put the call-in before the arrival (spec 13)", () => {
    const e = encounter("p1", "2026-11-29", "11:06", 10, 5);
    const h = e.statusHistory!;
    e.statusHistory = [
      h[0]!,
      h[1]!,
      {
        status: "in-progress",
        period: { start: at("2026-11-29", "11:02"), end: at("2026-11-29", "11:00") },
      },
      { status: "finished", period: { start: at("2026-11-29", "11:00") } },
    ];
    const [v] = toPracticeVisits([e]);
    expect(waitOf(v!)).toBe(0);
    expect(v!.consult).toBe(0);
  });

  it("adds up every stretch with the doctor when the patient was sent out and came back", () => {
    const e = encounter("p1", "2026-11-16", "10:00", 10, 5);
    const h = e.statusHistory!;
    e.statusHistory = [
      h[0]!,
      h[1]!,
      {
        status: "in-progress",
        period: { start: at("2026-11-16", "10:10"), end: at("2026-11-16", "10:15") },
      },
      {
        status: "onleave",
        period: { start: at("2026-11-16", "10:15"), end: at("2026-11-16", "11:00") },
      },
      {
        status: "in-progress",
        period: { start: at("2026-11-16", "11:00"), end: at("2026-11-16", "11:04") },
      },
      { status: "finished", period: { start: at("2026-11-16", "11:04") } },
    ];
    const [v] = toPracticeVisits([e]);
    expect(waitOf(v!)).toBe(10);
    expect(v!.consult).toBe(9);
  });

  it("leaves out cancelled visits and those with no arrival time; unfinished ones have no consult", () => {
    const visits = toPracticeVisits([
      encounter("p1", "2026-11-16", "10:00", 10, 5, "cancelled"),
      { resourceType: "Encounter", status: "finished", statusHistory: [] },
      { ...encounter("p2", "2026-11-16", "10:00", 10, 5), status: "in-progress" },
    ]);
    expect(visits).toHaveLength(1);
    expect(visits[0]!.consult).toBeNull();
  });
});

describe("quantile", () => {
  it("is nearest-rank, null for nothing", () => {
    expect(quantile([5, 1, 3], 0.5)).toBe(3);
    expect(quantile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.9)).toBe(9);
    expect(quantile([], 0.5)).toBeNull();
  });
});

describe("markNew", () => {
  it("counts a patient new only at their first visit, and never if seen before the periods", () => {
    const visits = toPracticeVisits([
      encounter("a", "2026-11-02", "10:00", 10, 5),
      encounter("a", "2026-11-16", "10:00", 10, 5),
      encounter("b", "2026-11-16", "11:00", 10, 5),
    ]);
    const marked = markNew(visits, new Set(["b"]));
    expect(marked.map((v) => [v.patientId, v.date, v.isNew])).toEqual([
      ["a", "2026-11-02", true],
      ["a", "2026-11-16", false],
      ["b", "2026-11-16", false],
    ]);
  });
});

describe("compare", () => {
  it("colours by what is good, not by up or down", () => {
    expect(compare(30, 20, "minutes", "lower")).toEqual({
      text: "▲ 10 min",
      better: false,
      direction: "up",
    });
    expect(compare(120, 100, "count", "higher")).toEqual({
      text: "▲ 20%",
      better: true,
      direction: "up",
    });
    expect(compare(0.08, 0.12, "rate", "lower")).toEqual({
      text: "▼ 4 pts",
      better: true,
      direction: "down",
    });
    expect(compare(10, 9, "minutes", "neither").better).toBeNull();
    expect(compare(5, null, "count", "higher").text).toBe("no earlier data");
    expect(compare(5, 5, "count", "higher").text).toBe("no change");
  });
});

describe("daily rows and takeaways", () => {
  const visits = markNew(
    toPracticeVisits([
      // Two Mondays with 3 visits, a Tuesday and a Saturday with 1.
      ...["a", "b", "c"].map((p) => encounter(p, "2026-11-09", "10:00", 10, 5)),
      ...["a", "d", "e"].map((p) => encounter(p, "2026-11-16", "18:00", 40, 5)),
      encounter("f", "2026-11-10", "10:00", 10, 5),
      encounter("g", "2026-11-14", "10:00", 10, 5),
    ]),
    new Set(),
  );
  const rows = dailyRows(visits, { start: "2026-11-01", end: "2026-11-21" });

  it("has one row per day with visits, closed days absent, Saturdays marked", () => {
    expect(rows.map((r) => r.date)).toEqual([
      "2026-11-09",
      "2026-11-10",
      "2026-11-14",
      "2026-11-16",
    ]);
    expect(rows.find((r) => r.date === "2026-11-14")!.weekend).toBe(true);
    expect(rows.find((r) => r.date === "2026-11-16")).toMatchObject({
      newVisits: 2,
      returning: 1,
      medianWait: 40,
    });
  });

  it("writes the busiest-day takeaway from the averages", () => {
    // Monday average 3 vs overall 2 → 50% busier.
    expect(busiestDayTakeaway(rows)).toBe(
      "Mondays are 50% busier than the average day (2 visits).",
    );
  });

  it("puts arrivals in open hours only, early arrivals in the first hour", () => {
    const early = toPracticeVisits([encounter("z", "2026-11-09", "08:52", 10, 5)]);
    const { cells, hours } = arrivalHeatmap(
      early,
      { start: "2026-11-01", end: "2026-11-21" },
      openHoursFrom({ ...DEFAULT_HOURS, sun: [] }),
    );
    expect(hours).toEqual([9, 10, 11, 12, 17, 18, 19]);
    expect(cells.find((c) => c.weekday === 1 && c.hour === 9)!.total).toBe(1);
    expect(cells.some((c) => c.weekday === 0)).toBe(false);
  });
});

describe("follow-ups", () => {
  const fu = (id: string, status: string, end: string, start?: string) => ({
    resourceType: "Appointment",
    id,
    status,
    ...(start ? { start } : {}),
    requestedPeriod: [{ start: end, end }],
    reasonCode: [{ text: "BP review" }],
    participant: [{ actor: { reference: `Patient/${id}-p`, display: `Patient ${id}` } }],
  });
  const rows = classifyFollowUps(
    [
      fu("k", "fulfilled", "2026-11-10"),
      fu("m", "noshow", "2026-11-11"),
      fu("o", "proposed", "2026-11-12"),
      fu("d", "proposed", "2026-11-30"),
      fu("b", "booked", "2026-11-12", at("2026-11-12", "10:00")),
      fu("f", "booked", "2026-11-28", at("2026-11-28", "10:00")),
      {
        ...fu("x", "cancelled", "2026-11-15"),
        cancelationReason: { text: "Patient declined follow-up" },
      },
      fu("c", "cancelled", "2026-11-15"),
      {
        ...fu("s", "cancelled", "2026-11-14"),
        cancelationReason: { text: "Superseded by a later follow-up" },
      },
    ],
    "2026-11-21",
  );

  it("classifies kept, missed, overdue, declined and still due; other cancellations (superseded too) left out", () => {
    expect(Object.fromEntries(rows.map((r) => [r.id, r.outcome]))).toEqual({
      k: "kept",
      m: "missed",
      o: "overdue",
      d: "due",
      b: "missed",
      f: "due",
      x: "declined",
    });
  });

  it("rates kept among those due in the period and lists the overdue with names", () => {
    const s = followUpSummary(rows, { start: "2026-11-01", end: "2026-11-21" });
    expect(s).toMatchObject({ kept: 1, missed: 2, overdue: 1, declined: 1, due: 2, keptRate: 0.2 });
    expect(s.overdueList.map((r) => [r.patientId, r.patientName])).toEqual([["o-p", "Patient o"]]);
  });
});

describe("summarise", () => {
  it("builds the tiles and says what each is based on", () => {
    const visits = markNew(
      toPracticeVisits([
        encounter("a", "2026-11-16", "10:00", 20, 8),
        encounter("b", "2026-11-16", "10:05", 30, 6),
      ]),
      new Set(["a"]),
    );
    expect(summarise(visits, { booked: 50, noShows: 4 }, null)).toMatchObject({
      visits: 2,
      newPatients: 1,
      newShare: 0.5,
      medianWait: 20,
      waitBase: 2,
      medianConsult: 6,
      noShowRate: 0.08,
      noShowBase: 50,
      followUpsKept: null,
    });
  });
});

describe("topDiagnoses", () => {
  const cond = (code: string | null, text: string, date: string) => ({
    resourceType: "Condition",
    code: { ...(code ? { coding: [{ system: "http://snomed.info/sct", code }] } : {}), text },
    recordedDate: at(date, "10:00"),
  });
  it("counts by SNOMED code (free text by its text) and compares with the previous period", () => {
    const range = practiceRange("7", "2026-11-21");
    const { rows, total } = topDiagnoses(
      [
        cond("34014006", "Viral fever", "2026-11-16"),
        cond("34014006", "Viral fever", "2026-11-17"),
        cond("34014006", "Viral fever", "2026-11-10"),
        cond(null, "Heat rash", "2026-11-16"),
        cond("44054006", "Type 2 diabetes mellitus", "2026-10-01"),
      ],
      range,
    );
    expect(total).toBe(3);
    expect(rows.map((r) => [r.label, r.count, r.previous, r.change.text])).toEqual([
      ["Viral fever", 2, 1, "▲ 100%"],
      ["Heat rash", 1, 0, "no earlier data"],
    ]);
  });
});

describe("moneySummary", () => {
  const period = { start: "2026-11-14", end: "2026-11-21" };
  const days = dailyRows(
    markNew(
      toPracticeVisits(["a", "b", "c", "d"].map((p) => encounter(p, "2026-11-16", "10:00", 10, 5))),
      new Set(),
    ),
    period,
  );
  const inv = (amount: number | null, note: string, date = "2026-11-16") => ({
    resourceType: "Invoice",
    date: at(date, "10:30"),
    ...(amount !== null ? { totalGross: { value: amount, currency: "INR" } } : {}),
    note: [{ text: note }],
  });

  it("amounts: totals, average per visit, cash vs UPI and waived visits", () => {
    const m = moneySummary(
      [inv(250, "Paid by Cash"), inv(250, "Paid by UPI"), inv(0, "Waived")],
      days,
      period,
      "amounts",
    );
    expect(m).toMatchObject({
      total: 500,
      cash: 250,
      upi: 250,
      waived: 1,
      averagePerVisit: 125,
      paidVisits: 3,
    });
    expect(m.days[0]).toMatchObject({ collected: 500, paid: 3, unpaid: 1 });
  });

  it("says from when amounts were recorded when the setting changed during the period", () => {
    const m = moneySummary(
      [inv(null, "Paid", "2026-11-15"), inv(250, "Paid by UPI", "2026-11-16")],
      days,
      period,
      "amounts",
    );
    expect(m.amountsFrom).toBe("2026-11-16");
  });

  it("paid-flag: counts only, never an amount", () => {
    const m = moneySummary([inv(null, "Paid"), inv(null, "Paid")], days, period, "paid-flag");
    expect(m).toMatchObject({ paidVisits: 2, paidShare: 0.5, total: 0, averagePerVisit: null });
  });
});
