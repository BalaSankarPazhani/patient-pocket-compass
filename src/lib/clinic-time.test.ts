import { afterEach, describe, expect, it } from "vitest";

import {
  clinicNow,
  clinicNowFrom,
  demoClockAnchor,
  isDemoClock,
  parseDemoClockStart,
  readClockAnchor,
  setClinicClock,
  subscribeClinicClock,
  addDays,
  availableSlots,
  clinicClock,
  clinicDate,
  clinicDayBounds,
  clinicInstant,
  formatClinicDay,
  formatClinicTime,
  formatDuration,
  isOpenOn,
  minutesBetween,
  parseInstant,
  slotTimes,
  toClinicIso,
  weekdayOf,
  type OpeningHours,
} from "./clinic-time";

describe("clinic day", () => {
  it("puts a booking at 23:50 IST on that IST day, though UTC is still the same day", () => {
    const booking = new Date("2026-11-19T23:50:00+05:30");
    expect(booking.toISOString()).toBe("2026-11-19T18:20:00.000Z");
    expect(clinicDate(booking)).toBe("2026-11-19");
    expect(clinicClock(booking)).toBe("23:50");
  });

  it("puts 00:10 IST on the new IST day, though UTC is still the previous day", () => {
    const early = new Date("2026-11-20T00:10:00+05:30");
    expect(early.toISOString().slice(0, 10)).toBe("2026-11-19");
    expect(clinicDate(early)).toBe("2026-11-20");
  });

  it("uses clinic time whatever the instant's written offset", () => {
    expect(clinicDate(new Date("2026-11-19T20:00:00Z"))).toBe("2026-11-20");
    expect(clinicClock(new Date("2026-11-19T20:00:00Z"))).toBe("01:30");
  });

  it("gives half-open day bounds as +05:30 instants", () => {
    expect(clinicDayBounds("2026-11-19")).toEqual({
      start: "2026-11-19T00:00:00+05:30",
      end: "2026-11-20T00:00:00+05:30",
    });
    expect(clinicDayBounds("2026-12-31").end).toBe("2027-01-01T00:00:00+05:30");
  });

  it("compares instants, not strings: a Z echo of the same moment is equal", () => {
    const a = parseInstant("2026-11-19T09:15:00+05:30");
    const b = parseInstant("2026-11-19T03:45:00Z");
    expect(a?.getTime()).toBe(b?.getTime());
  });

  it("adds days across month and year ends", () => {
    expect(addDays("2026-11-30", 1)).toBe("2026-12-01");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });
});

describe("clinic instants and formatting", () => {
  it("writes instants with the clinic offset", () => {
    expect(clinicInstant("2026-11-19", "09:15")).toBe("2026-11-19T09:15:00+05:30");
    expect(toClinicIso(new Date("2026-11-19T18:20:05Z"))).toBe("2026-11-19T23:50:05+05:30");
  });

  it("formats times and durations", () => {
    expect(formatClinicTime(new Date("2026-11-19T09:05:00+05:30"))).toBe("9:05 am");
    expect(formatClinicTime(new Date("2026-11-19T12:30:00+05:30"))).toBe("12:30 pm");
    expect(formatClinicTime(new Date("2026-11-19T00:10:00+05:30"))).toBe("12:10 am");
    expect(formatClinicTime(null)).toBe("—");
    expect(formatDuration(7)).toBe("7 min");
    expect(formatDuration(65)).toBe("1 h 05 min");
    expect(formatDuration(null)).toBe("—");
    expect(formatClinicDay("2026-11-19")).toBe("Thursday, 19 November");
  });

  it("never returns a negative wait", () => {
    const t = new Date("2026-11-19T10:00:00+05:30");
    expect(minutesBetween(t, new Date(t.getTime() + 125_000))).toBe(2);
    expect(minutesBetween(t, new Date(t.getTime() - 60_000))).toBe(0);
  });
});

describe("booking slots", () => {
  it("offers 15-minute starts inside 09:00–13:00 and 17:00–20:00", () => {
    const slots = slotTimes();
    expect(slots[0]).toBe("09:00");
    expect(slots).toContain("12:45");
    expect(slots).not.toContain("13:00");
    expect(slots).toContain("17:00");
    expect(slots.at(-1)).toBe("19:45");
    expect(slots).toHaveLength(16 + 12);
  });

  it("offers only slots that have not started today, none in the past, all on a later day", () => {
    const now = new Date("2026-11-19T12:40:00+05:30");
    expect(availableSlots("2026-11-19", null, now)[0]).toBe("12:45");
    expect(availableSlots("2026-11-18", null, now)).toEqual([]);
    expect(availableSlots("2026-11-20", null, now)).toHaveLength(28);
    expect(availableSlots("2026-11-19", null, new Date("2026-11-19T23:50:00+05:30"))).toEqual([]);
  });
});

describe("opening hours (spec 07 D2)", () => {
  const both = [
    { start: "09:00", end: "13:00" },
    { start: "17:00", end: "20:00" },
  ];
  const hours: OpeningHours = {
    mon: both,
    tue: both,
    // A custom Wednesday: one long morning.
    wed: [{ start: "08:30", end: "14:00" }],
    thu: both,
    fri: both,
    sat: [{ start: "09:00", end: "13:00" }],
    sun: [],
  };
  const now = new Date("2026-11-19T08:00:00+05:30");

  it("knows the weekday of a clinic date", () => {
    expect(weekdayOf("2026-11-19")).toBe("thu");
    expect(weekdayOf("2026-11-22")).toBe("sun");
    expect(weekdayOf("2026-11-23")).toBe("mon");
  });

  it("offers no slots on a closed Sunday", () => {
    expect(isOpenOn("2026-11-22", hours)).toBe(false);
    expect(availableSlots("2026-11-22", hours, now)).toEqual([]);
  });

  it("offers Saturday morning only, when that is how it is configured", () => {
    const sat = availableSlots("2026-11-21", hours, now);
    expect(sat[0]).toBe("09:00");
    expect(sat.at(-1)).toBe("12:45");
    expect(sat).toHaveLength(16);
  });

  it("follows a custom Wednesday's session", () => {
    const wed = availableSlots("2026-11-25", hours, now);
    expect(wed[0]).toBe("08:30");
    expect(wed.at(-1)).toBe("13:45");
    expect(wed).not.toContain("17:00");
  });

  it("falls back to SESSIONS every day when the Location has no hours", () => {
    expect(availableSlots("2026-11-22", null, now)).toHaveLength(28);
    expect(availableSlots("2026-11-22", undefined, now)).toEqual(slotTimes());
    expect(isOpenOn("2026-11-22", null)).toBe(true);
  });

  it("filters today's slots by the clinic's own sessions", () => {
    expect(availableSlots("2026-11-21", hours, new Date("2026-11-21T12:20:00+05:30"))).toEqual([
      "12:30",
      "12:45",
    ]);
  });
});

describe("the demo clinic clock (spec 12 0.1)", () => {
  afterEach(() => setClinicClock(null));

  it("reads DEMO_CLOCK_START as HH:MM, or null", () => {
    expect(parseDemoClockStart("11:00")).toBe("11:00");
    expect(parseDemoClockStart(" 9:30 ")).toBe("09:30");
    expect(parseDemoClockStart("")).toBeNull();
    expect(parseDemoClockStart(undefined)).toBeNull();
    expect(parseDemoClockStart("25:00")).toBeNull();
    expect(parseDemoClockStart("eleven")).toBeNull();
  });

  it("a sign-in at real 02:00 IST starts at 11:00 that same clinic date, and runs at real speed", () => {
    const signIn = new Date("2026-11-27T20:30:00Z"); // 28 Nov, 02:00 IST
    const anchor = demoClockAnchor("11:00", signIn);
    expect(toClinicIso(new Date(anchor.start))).toBe("2026-11-28T11:00:00+05:30");
    expect(toClinicIso(clinicNowFrom(anchor, signIn))).toBe("2026-11-28T11:00:00+05:30");
    const later = new Date(signIn.getTime() + 47 * 60_000);
    expect(toClinicIso(clinicNowFrom(anchor, later))).toBe("2026-11-28T11:47:00+05:30");
  });

  it("a sign-in at real 23:30 IST starts at 11:00 of that day, and stays on it past real midnight", () => {
    const signIn = new Date("2026-11-27T18:00:00Z"); // 27 Nov, 23:30 IST
    const anchor = demoClockAnchor("11:00", signIn);
    expect(toClinicIso(clinicNowFrom(anchor, signIn))).toBe("2026-11-27T11:00:00+05:30");
    const afterMidnight = new Date(signIn.getTime() + 45 * 60_000); // 28 Nov, 00:15 IST
    expect(clinicDate(afterMidnight)).toBe("2026-11-28");
    expect(clinicDate(clinicNowFrom(anchor, afterMidnight))).toBe("2026-11-27");
    expect(clinicClock(clinicNowFrom(anchor, afterMidnight))).toBe("11:45");
  });

  it("without an anchor, clinic time is real time", () => {
    const real = new Date("2026-11-27T10:00:00Z");
    expect(clinicNowFrom(null, real)).toBe(real);
    expect(isDemoClock()).toBe(false);
    expect(Math.abs(clinicNow().getTime() - Date.now())).toBeLessThan(1000);
  });

  it("the browser clock follows the session, tells listeners, and drives the defaults", () => {
    const anchor = { at: Date.now(), start: new Date("2026-11-24T11:00:00+05:30").getTime() };
    let calls = 0;
    const unsubscribe = subscribeClinicClock(() => calls++);
    setClinicClock(anchor);
    setClinicClock({ ...anchor }); // same anchor: no change
    expect(calls).toBe(1);
    expect(isDemoClock()).toBe(true);
    expect(clinicDate()).toBe("2026-11-24");
    expect(clinicClock(clinicNow())).toMatch(/^11:0[01]$/);
    setClinicClock(null);
    expect(calls).toBe(2);
    unsubscribe();
  });

  it("accepts only a well-formed anchor", () => {
    expect(readClockAnchor({ at: 1, start: 2 })).toEqual({ at: 1, start: 2 });
    expect(readClockAnchor({ at: "1", start: 2 })).toBeNull();
    expect(readClockAnchor(null)).toBeNull();
  });
});
