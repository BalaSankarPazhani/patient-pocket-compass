import { describe, expect, it } from "vitest";

import {
  CHRONIC_CODES,
  fillTarget,
  planFill,
  rng,
  sessionsByWeekday,
  weekdayOf,
} from "./demo-history.mjs";
import { nameDealer } from "./demo-names.mjs";

const HOURS = [
  {
    daysOfWeek: ["mon", "tue", "wed", "thu", "fri", "sat", "sun"],
    openingTime: "09:00:00",
    closingTime: "13:00:00",
  },
  {
    daysOfWeek: ["mon", "tue", "wed", "thu", "fri", "sat"],
    openingTime: "17:00:00",
    closingTime: "20:00:00",
  },
];
const sessions = sessionsByWeekday(HOURS);
const existing = Array.from({ length: 300 }, (_, i) => ({
  key: `e-${i}`,
  id: `p${i}`,
  name: [{ text: `Existing ${i}` }],
  text: `Existing ${i}`,
  gender: i % 2 ? "male" : "female",
  age: 20 + (i % 60),
  chronic: i % 3 ? [] : [[...CHRONIC_CODES][i % CHRONIC_CODES.size]],
  lastDay: `2026-11-${String(1 + (i % 19)).padStart(2, "0")}`,
}));
const mrns = Array.from({ length: 200 }, (_, i) => `SWC-${String(600 + i).padStart(4, "0")}`);
const plan = (already = {}) =>
  planFill({
    dates: ["2026-11-21", "2026-11-23", "2026-11-24", "2026-11-25", "2026-11-26"],
    sessions,
    today: "2026-11-27",
    existing,
    already,
    newMrns: mrns,
    names: nameDealer(),
  });

describe("topping closed days up to a history-like volume (spec 12 C-1)", () => {
  it("brings each day to its target, counting what is already there", () => {
    const { perDay } = plan({ "2026-11-25": 13 });
    for (const d of perDay) expect(d.already + d.added).toBe(d.target);
    expect(perDay.find((d) => d.date === "2026-11-25").added).toBe(
      perDay.find((d) => d.date === "2026-11-25").target - 13,
    );
  });

  it("is deterministic per date, whatever the MRNs are", () => {
    const a = plan();
    const b = planFill({
      ...{
        dates: ["2026-11-21", "2026-11-23", "2026-11-24", "2026-11-25", "2026-11-26"],
        sessions,
        today: "2026-11-27",
        existing,
        already: {},
        names: nameDealer(),
      },
      newMrns: mrns.map((m) => m.replace("SWC-0", "SWC-9")),
    });
    const shape = (p) =>
      p.plan.visits.map((v) =>
        [v.date, v.type, v.status, v.startMin, v.codes?.join("+")].join("|"),
      );
    expect(shape(b)).toEqual(shape(a));
    expect(b.newPatients).toBe(a.newPatients);
  });

  it("looks like the history: weekday volume, ~a quarter new, no-shows, times in session, payments", () => {
    const { plan: p, perDay } = plan();
    const done = p.visits.filter((v) => v.status === "fulfilled");
    const noShows = p.visits.filter((v) => v.status === "noshow");
    expect(perDay.find((d) => d.date === "2026-11-23").target).toBeGreaterThanOrEqual(30); // Monday
    expect(p.patients.length / done.length).toBeGreaterThan(0.12);
    expect(p.patients.length / done.length).toBeLessThan(0.4);
    expect(noShows.length).toBeGreaterThan(0);
    for (const v of done) {
      expect(v.finished).toBeGreaterThan(v.calledIn);
      expect(v.payment).toBeTruthy();
      expect(v.codes.length).toBeGreaterThan(0);
    }
    expect(p.proposals).toEqual([]);
    // Tokens 1…n per day, in start order.
    for (const d of perDay) {
      const day = p.visits.filter((v) => v.date === d.date);
      expect(day.map((v) => v.tokenNo).sort((a, b) => a - b)).toEqual(day.map((_, i) => i + 1));
    }
  });

  it("never plans today or later, and a target is history-like for every weekday", () => {
    expect(() =>
      planFill({
        dates: ["2026-11-27"],
        sessions,
        today: "2026-11-27",
        existing,
        already: {},
        newMrns: mrns,
        names: nameDealer(),
      }),
    ).toThrow();
    for (const date of ["2026-11-23", "2026-11-24", "2026-11-28", "2026-11-29"]) {
      const t = fillTarget(date, rng(1));
      expect(t, `${date} ${weekdayOf(date)}`).toBeGreaterThanOrEqual(
        weekdayOf(date) === "sun" ? 10 : 20,
      );
      expect(t).toBeLessThanOrEqual(40);
    }
  });
});
