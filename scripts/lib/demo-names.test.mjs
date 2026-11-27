import { describe, expect, it } from "vitest";

import { NAME_PATTERN } from "../../src/lib/patient.ts";
import { planHistory, sessionsByWeekday } from "./demo-history.mjs";
import {
  COMMUNITIES,
  MAX_FIRST_NAME_USES,
  demoEmail,
  firstNameOf,
  humanName,
  isBareName,
  nameDealer,
  nameStats,
  planRename,
} from "./demo-names.mjs";

const HOURS = [
  {
    daysOfWeek: ["mon", "tue", "wed", "thu", "fri", "sat"],
    openingTime: "09:00:00",
    closingTime: "13:00:00",
  },
  {
    daysOfWeek: ["mon", "tue", "wed", "thu", "fri", "sat"],
    openingTime: "17:00:00",
    closingTime: "20:00:00",
  },
];
const plan = planHistory({ today: "2026-11-21", sessions: sessionsByWeekday(HOURS) });

describe("realistic names (spec 12 A3)", () => {
  it("has at least 60 first names per sex in every community", () => {
    expect(COMMUNITIES.map((c) => c.key)).toEqual([
      "tamil",
      "kerala-hindu",
      "kerala-christian",
      "kerala-muslim",
      "pondy-christian",
      "french-tamil",
      "pondy-muslim",
    ]);
    for (const c of COMMUNITIES) {
      expect(new Set(c.female).size, c.key).toBeGreaterThanOrEqual(60);
      expect(new Set(c.male).size, c.key).toBeGreaterThanOrEqual(60);
    }
  });

  it("every patient has a surname or initials; no duplicate full names; no first name over 4 times", () => {
    const people = plan.patients;
    expect(people.length).toBeGreaterThan(300);
    for (const p of people) expect(Boolean(p.family || p.initials), p.text).toBe(true);
    const texts = people.map((p) => p.text.toLowerCase());
    expect(new Set(texts).size).toBe(texts.length);
    const uses = new Map();
    for (const p of people) uses.set(firstNameOf(p), (uses.get(firstNameOf(p)) ?? 0) + 1);
    expect(Math.max(...uses.values())).toBeLessThanOrEqual(MAX_FIRST_NAME_USES);
  });

  it("names the app would accept, in the app's shape", () => {
    for (const p of plan.patients) {
      for (const word of [...p.given, p.family].filter(Boolean)) expect(word).toMatch(NAME_PATTERN);
      expect(humanName(p).text).toBe(p.text);
    }
  });

  it("is deterministic from the MRN order, and never deals a taken name", () => {
    const a = nameDealer();
    const b = nameDealer();
    const mrns = ["SWC-0111", "SWC-0112", "SWC-0113"];
    expect(mrns.map((m) => a.next(m, "female").text)).toEqual(
      mrns.map((m) => b.next(m, "female").text),
    );
    const first = nameDealer().next("SWC-0111", "male").text;
    expect(nameDealer([first]).next("SWC-0111", "male").text).not.toBe(first);
  });

  it("builds the email from the name and the MRN, ASCII only", () => {
    expect(demoEmail({ given: ["Hélène"], family: "Coumarassamy" }, "SWC-0412")).toBe(
      "helene.coumarassamy412@example.com",
    );
  });

  it("--rename: name and email only, never SWC-09xx or a skipped id, and a second run changes nothing", () => {
    const MRN = "https://phoenix-clinic.lovable.app/mrn";
    const patient = (id, mrn, gender, text, extra = {}) => ({
      resourceType: "Patient",
      id,
      meta: { versionId: "2" },
      identifier: [{ system: MRN, value: mrn }],
      gender,
      birthDate: "1970",
      name: [{ use: "official", text, given: [text.split(" ").at(-1)] }],
      ...extra,
    });
    const history = [
      patient("a", "SWC-0112", "female", "Selvi", {
        telecom: [
          { system: "phone", value: "+915000000112" },
          { system: "email", value: "selvi112@example.com" },
        ],
      }),
      patient("b", "SWC-0111", "male", "K. Murugan"),
      patient("c", "SWC-0901", "female", "Clarinda O'Connell"),
      patient("d", "SWC-0113", "male", "Claudio Ponti"),
    ];
    const { changes, after } = planRename(history, { skipIds: ["d"] });
    expect(changes.map((c) => c.mrn)).toEqual(["SWC-0111", "SWC-0112"]);
    const a = changes.find((c) => c.id === "a").next;
    expect(a.birthDate).toBe("1970");
    expect(a.gender).toBe("female");
    expect(a.telecom[0]).toEqual({ system: "phone", value: "+915000000112" });
    expect(a.telecom[1].value).toMatch(/112@example\.com$/);
    expect(a.meta).toEqual({ versionId: "2" });
    expect(isBareName(a.name[0])).toBe(false);
    expect(planRename(after, { skipIds: ["d"] }).changes).toEqual([]);
    expect(nameStats(history).bare).toBe(3);
  });
});
