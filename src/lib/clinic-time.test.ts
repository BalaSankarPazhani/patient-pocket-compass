import { describe, expect, it } from "vitest";

import {
  addDays,
  availableSlots,
  clinicClock,
  clinicDate,
  clinicDayBounds,
  clinicInstant,
  formatClinicDay,
  formatClinicTime,
  formatDuration,
  minutesBetween,
  parseInstant,
  slotTimes,
  toClinicIso,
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
    expect(availableSlots("2026-11-19", now)[0]).toBe("12:45");
    expect(availableSlots("2026-11-18", now)).toEqual([]);
    expect(availableSlots("2026-11-20", now)).toHaveLength(28);
    expect(availableSlots("2026-11-19", new Date("2026-11-19T23:50:00+05:30"))).toEqual([]);
  });
});
