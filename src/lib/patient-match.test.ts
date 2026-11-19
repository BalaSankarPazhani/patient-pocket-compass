import { describe, expect, it } from "vitest";

import {
  birthYearWindow,
  lastVisitDates,
  matchSummary,
  matchTerms,
  rankMatches,
  type MatchDraft,
} from "./patient-match";
import { BIRTHDATE_ESTIMATED_URL, type FhirPatient } from "./patient";

const TODAY = "2026-11-19";
const draft = (over: Partial<MatchDraft> = {}): MatchDraft => ({
  given: "",
  gender: "",
  birthMode: "exact",
  birthDate: "",
  age: "",
  mobile: "",
  email: "",
  ...over,
});

const patient = (
  id: string,
  text: string,
  given: string[],
  gender: string,
  birthDate?: string,
  extra: Partial<FhirPatient> = {},
): FhirPatient => ({
  resourceType: "Patient",
  id,
  name: [{ text, given }],
  gender,
  ...(birthDate ? { birthDate } : {}),
  ...extra,
});

const karthikeyan = patient("k1", "R. Karthikeyan", ["Karthikeyan"], "male", "1976-02-11");
const karthikeyen = patient("k2", "Karthikeyen S", ["Karthikeyen"], "male", "1977-06-01");
const karthik = patient("k3", "R. Karthik", ["Karthik"], "male", "1990-01-01");
const karthika = patient("k4", "Karthika Devi", ["Karthika"], "female", "1976-05-05");
const aishwarya = patient("a1", "Aishwarya Nair", ["Aishwarya"], "female", "2002-03-08", {
  telecom: [{ system: "email", value: "aishwarya.nair@example.com" }],
});

describe("matchTerms", () => {
  it("waits for three letters, then sends the first four of the first given name", () => {
    expect(matchTerms(draft({ given: "Ka" }), TODAY).givenPrefix).toBeNull();
    expect(matchTerms(draft({ given: "Kar" }), TODAY).givenPrefix).toBe("kar");
    expect(matchTerms(draft({ given: "Karthikeyan Raja" }), TODAY).givenPrefix).toBe("kart");
  });

  it("only searches a full, valid mobile or email", () => {
    expect(matchTerms(draft({ mobile: "98765" }), TODAY).phone).toBeNull();
    expect(matchTerms(draft({ mobile: "98765 43210" }), TODAY).phone).toBe("+919876543210");
    expect(matchTerms(draft({ mobile: "+91 98765 43210" }), TODAY).phone).toBe("+919876543210");
    expect(matchTerms(draft({ mobile: "5876543210" }), TODAY).phone).toBeNull();
    expect(matchTerms(draft({ email: "aishwarya.nair@" }), TODAY).email).toBeNull();
    expect(matchTerms(draft({ email: " Aishwarya.Nair@Example.com " }), TODAY).email).toBe(
      "aishwarya.nair@example.com",
    );
  });

  it("takes the birth year from the date, or from the age (estimated)", () => {
    expect(matchTerms(draft({ birthDate: "1976-02-11" }), TODAY)).toMatchObject({
      birthYear: 1976,
      estimated: false,
    });
    expect(matchTerms(draft({ birthMode: "age", age: "75" }), TODAY)).toMatchObject({
      birthYear: 1951,
      estimated: true,
    });
  });
});

describe("rankMatches", () => {
  const byName = [karthik, karthikeyen, karthika, karthikeyan];

  it("Karthikeyan, Karthikeyen and R. Karthik all share 'Kart'; closest spelling first", () => {
    const out = rankMatches(draft({ given: "Karthikeyan" }), { byName }, TODAY);
    expect(out.map((m) => m.patient.id)).toEqual(["k1", "k2", "k4", "k3"]);
    expect(out.every((m) => m.label === null)).toBe(true);
  });

  it("'Karth' with sex Male shows R. Karthikeyan and drops the women", () => {
    const out = rankMatches(draft({ given: "Karth", gender: "male" }), { byName }, TODAY);
    expect(out.map((m) => m.patient.id)).toContain("k1");
    expect(out.map((m) => m.patient.id)).not.toContain("k4");
  });

  it("keeps name hits within ±1 year of an exact date of birth", () => {
    const out = rankMatches(
      draft({ given: "Karthikeyan", birthDate: "1976-08-01" }),
      { byName },
      TODAY,
    );
    // 1976 and 1977 stay (closest year first among equal spellings); 1990 goes.
    expect(out.map((m) => m.patient.id)).toEqual(["k1", "k2", "k4"]);
  });

  it("widens to ±2 years when either side is an estimate", () => {
    const estimated = patient("e1", "Murugan", ["Murugan"], "male", "1951", {
      _birthDate: { extension: [{ url: BIRTHDATE_ESTIMATED_URL, valueBoolean: true }] },
    });
    const exact = patient("e2", "Murugesan", ["Murugesan"], "male", "1953-04-04");
    const far = patient("e3", "Murali", ["Murali"], "male", "1955-04-04");
    const out = rankMatches(
      draft({ given: "Muru", birthMode: "age", age: "75" }),
      { byName: [estimated, exact, far] },
      TODAY,
    );
    expect(out.map((m) => m.patient.id)).toEqual(["e1", "e2"]);
    // Exact against exact: 1953 vs 1951 is outside ±1.
    expect(
      rankMatches(draft({ given: "Muru", birthDate: "1951-01-01" }), { byName: [exact] }, TODAY),
    ).toEqual([]);
    expect(birthYearWindow(false, estimated)).toBe(2);
    expect(birthYearWindow(false, exact)).toBe(1);
  });

  it("a phone or email hit outranks a name hit, is labelled as a hint, and is never filtered", () => {
    const relative = patient("m1", "Meenakshi Ammal", ["Meenakshi"], "female", "1948-01-01", {
      telecom: [{ system: "phone", use: "mobile", value: "+919876543210" }],
    });
    const out = rankMatches(
      draft({
        given: "Karthikeyan",
        gender: "male",
        birthDate: "1976-02-11",
        mobile: "9876543210",
      }),
      { byName: [karthikeyan], byPhone: [relative] },
      TODAY,
    );
    expect(out.map((m) => m.patient.id)).toEqual(["m1", "k1"]);
    expect(out[0]!.label).toBe("Same mobile — may be a family member's");
  });

  it("an email hit says 'Same email — may be shared'", () => {
    const out = rankMatches(
      draft({ email: "aishwarya.nair@example.com" }),
      { byEmail: [aishwarya] },
      TODAY,
    );
    expect(out).toHaveLength(1);
    expect(out[0]!.label).toBe("Same email — may be shared");
  });

  it("lists a patient once with every reason, and shows at most five", () => {
    const both = rankMatches(
      draft({ given: "Aishwarya", email: "aishwarya.nair@example.com" }),
      { byName: [aishwarya], byEmail: [aishwarya] },
      TODAY,
    );
    expect(both).toHaveLength(1);
    expect(both[0]!.reasons).toEqual(["email", "name"]);
    const many = Array.from({ length: 8 }, (_, i) =>
      patient(`p${i}`, `Kartik ${i}`, ["Kartik"], "male"),
    );
    expect(rankMatches(draft({ given: "Kartik" }), { byName: many }, TODAY)).toHaveLength(5);
  });

  it("ignores stale results for searches the draft no longer asks for", () => {
    expect(rankMatches(draft({ given: "Ka" }), { byName }, TODAY)).toEqual([]);
  });
});

describe("match rows", () => {
  it("summarises age (with ~ when estimated) and sex", () => {
    expect(matchSummary(karthikeyan, TODAY)).toBe("50 y · Male");
    const est = patient("e", "X", ["X"], "female", "1951", {
      _birthDate: { extension: [{ url: BIRTHDATE_ESTIMATED_URL, valueBoolean: true }] },
    });
    expect(matchSummary(est, TODAY)).toBe("~75 y · Female");
  });

  it("takes each patient's latest visit from a newest-first Encounter search", () => {
    const dates = lastVisitDates([
      { subject: { reference: "Patient/a" }, period: { start: "2026-11-01T10:00:00+05:30" } },
      { subject: { reference: "Patient/b" }, period: { start: "2026-10-01T10:00:00+05:30" } },
      { subject: { reference: "Patient/a" }, period: { start: "2025-01-01T10:00:00+05:30" } },
    ]);
    expect(dates.get("a")).toBe("2026-11-01T10:00:00+05:30");
    expect(dates.get("b")).toBe("2026-10-01T10:00:00+05:30");
  });
});
