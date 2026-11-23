import { describe, expect, it } from "vitest";

import {
  PRESETS,
  buildConsent,
  consentEnd,
  consentInForce,
  dataFromDate,
  detailedDefault,
  formatConsentUntil,
  linkAndCopy,
  linkedNetworkRef,
  parseChoice,
  readConsent,
} from "./consent";
import type { FhirPatient } from "./patient";

const NOW = new Date("2026-11-26T05:00:00Z"); // 10:30 at the clinic
const refs = {
  patient: { reference: "Patient/local-1" },
  performer: { reference: "Patient/local-1" },
  organization: { reference: "Organization/org-1", display: "Swasthya Clinic" },
};
const deny = [{ system: "http://snomed.info/sct", code: "73595000", display: "Stress (finding)" }];

describe("the three presets (spec 10 E1)", () => {
  it("all leave sensitive records out, last 30 days, for treatment, agreed by the patient, no address", () => {
    for (const preset of Object.values(PRESETS)) {
      expect(preset.leaveOutSensitive).toBe(true);
      expect(preset.duration).toBe("30d");
      expect(preset.agreedBy).toEqual({ kind: "patient" });
      expect(preset.details).toEqual(["name", "birthDate", "gender"]);
      expect(preset.details).not.toContain("address");
    }
    expect(PRESETS.recent.from).toBe("12m");
    expect(PRESETS.all.from).toBe("all");
    expect(PRESETS.details.classes).toEqual([]);
  });

  it("Share recent records only → 12-month data period, 30-day access, sensitive deny", () => {
    const c = buildConsent({ ...refs, choice: PRESETS.recent, now: NOW, denyCodes: deny });
    expect(c.status).toBe("active");
    expect(c.scope.coding[0]!.code).toBe("patient-privacy");
    expect(c.category[0]!.coding[0]!.code).toBe("59284-0");
    expect(c.provision.type).toBe("permit");
    expect(c.provision.purpose[0]!.code).toBe("TREAT");
    expect(c.provision.actor[0]!.reference.reference).toBe("Organization/org-1");
    expect(c.provision.actor[0]!.role.coding[0]!.code).toBe("IRCP");
    expect(c.provision.period).toEqual({
      start: "2026-11-26T10:30:00+05:30",
      end: "2026-12-26T10:30:00+05:30",
    });
    expect(c.provision.dataPeriod).toEqual({ start: "2025-11-26" });
    expect(c.provision.class.map((x) => x.code)).toEqual([
      "Patient",
      "Encounter",
      "Condition",
      "MedicationRequest",
      "Observation",
      "AllergyIntolerance",
      "Immunization",
    ]);
    expect(c.provision.provision?.[0]!.type).toBe("deny");
    expect(c.provision.provision?.[0]!.code[0]!.coding[0]!.code).toBe("73595000");
    expect(c.verification[0]!.extension[0]!.valueString).toBe(
      "approved at the clinic counter (assisted)",
    );
  });

  it("Share my details only → Patient class only, never an empty (= everything) class list", () => {
    const c = buildConsent({ ...refs, choice: PRESETS.details, now: NOW, denyCodes: deny });
    expect(c.provision.class.map((x) => x.code)).toEqual(["Patient"]);
    expect(c.provision.dataPeriod).toBeUndefined();
  });

  it("no deny provision when the patient shares sensitive records too", () => {
    const choice = { ...detailedDefault(), leaveOutSensitive: false };
    const c = buildConsent({ ...refs, choice, now: NOW, denyCodes: deny });
    expect(c.provision.provision).toBeUndefined();
  });
});

describe("periods", () => {
  it("this visit only ends at the end of the clinic day (Asia/Kolkata)", () => {
    expect(consentEnd(NOW, "visit")).toBe("2026-11-27T00:00:00+05:30");
    // 23:50 IST on the 26th is still the 26th.
    expect(consentEnd(new Date("2026-11-26T18:20:00Z"), "visit")).toBe("2026-11-27T00:00:00+05:30");
    expect(formatConsentUntil("2026-11-27T00:00:00+05:30")).toBe("26 Nov 2026");
    expect(formatConsentUntil("2026-12-23T10:30:00+05:30")).toBe("23 Dec 2026");
  });

  it("data periods count back from the clinic day", () => {
    expect(dataFromDate(NOW, "2y")).toBe("2024-11-26");
    expect(dataFromDate(NOW, "5y")).toBe("2021-11-26");
    expect(dataFromDate(NOW, "all")).toBeNull();
  });
});

describe("reading a Consent back (spec 10 F1, G2)", () => {
  const stored = {
    ...buildConsent({ ...refs, choice: PRESETS.recent, now: NOW, denyCodes: deny }),
    id: "c1",
  };

  it("in force only while active, for treatment, inside its period", () => {
    const terms = readConsent(stored);
    expect(terms.denied.has("http://snomed.info/sct|73595000")).toBe(true);
    expect(terms.dataFrom).toBe("2025-11-26");
    expect(consentInForce(terms, NOW)).toBe(true);
    expect(consentInForce(terms, new Date("2026-12-26T05:00:00Z"))).toBe(false);
    expect(consentInForce(terms, new Date("2026-11-26T04:59:00Z"))).toBe(false);
    expect(consentInForce(readConsent({ ...stored, status: "inactive" }), NOW)).toBe(false);
  });
});

describe("the choice the browser sends", () => {
  it("accepts a preset and a guardian, refuses anything else", () => {
    expect(parseChoice(PRESETS.recent)).toMatchObject({ from: "12m", preset: "recent" });
    const guardian = {
      ...detailedDefault(),
      agreedBy: { kind: "guardian", relationship: "child", name: "  Lakshmi   Varma " },
    };
    expect(parseChoice(guardian)).toMatchObject({
      agreedBy: { kind: "guardian", relationship: "child", name: "Lakshmi Varma" },
    });
    expect(
      typeof parseChoice({
        ...guardian,
        agreedBy: { kind: "guardian", relationship: "boss", name: "X Y" },
      }),
    ).toBe("string");
    expect(typeof parseChoice({ ...PRESETS.recent, classes: ["everything"] })).toBe("string");
    expect(typeof parseChoice({ ...PRESETS.recent, classes: [], details: [] })).toBe("string");
    expect(typeof parseChoice({ ...PRESETS.recent, duration: "forever" })).toBe("string");
    expect(typeof parseChoice(null)).toBe("string");
  });
});

describe("linking and copying the ticked details (spec 10 E2)", () => {
  const local: FhirPatient & { address?: unknown[] } = {
    resourceType: "Patient",
    id: "local-1",
    meta: { versionId: "3" },
    name: [{ text: "Eliseo Nader", given: ["Eliseo"], family: "Nader" }],
    gender: "male",
    birthDate: "1973",
    _birthDate: { extension: [{ url: "x", valueBoolean: true }] },
    address: [{ text: "Auroville, Tamil Nadu 605101" }],
    telecom: [{ system: "phone", use: "mobile", value: "+919876543210" }],
  };
  const network = {
    name: [{ prefix: ["Mr."], given: ["Eliseo", "Laverne"], family: "Nader" }],
    gender: "male",
    birthDate: "1973-08-02",
    address: [{ line: ["1 Main St"], city: "Revere", state: "MA" }],
    telecom: [{ system: "phone", value: "555-111-2222", use: "home" }],
  };

  it("links, copies name/birth date/sex, keeps the local address and phone", () => {
    const out = linkAndCopy(local, network, "Patient/net-1", ["name", "birthDate", "gender"]);
    expect(out.link).toEqual([{ other: { reference: "Patient/net-1" }, type: "seealso" }]);
    expect(out.birthDate).toBe("1973-08-02");
    expect("_birthDate" in out).toBe(false);
    expect(out.name?.[0]).toEqual({
      use: "official",
      text: "Eliseo Laverne Nader",
      given: ["Eliseo", "Laverne"],
      family: "Nader",
    });
    expect(out.address).toEqual([{ text: "Auroville, Tamil Nadu 605101" }]);
    expect(out.telecom).toEqual(local.telecom);
    expect("meta" in out).toBe(false);
    expect(linkedNetworkRef(out)).toBe("Patient/net-1");
  });

  it("adds (never replaces) the address and phone when asked, and links once", () => {
    const once = linkAndCopy(local, network, "Patient/net-1", ["address", "phone"]);
    const twice = linkAndCopy(once, network, "Patient/net-1", ["address", "phone"]);
    expect(twice.address).toHaveLength(2);
    expect(twice.address![0]).toEqual({ text: "Auroville, Tamil Nadu 605101" });
    expect(twice.telecom).toHaveLength(2);
    expect(twice.link).toHaveLength(1);
    expect(twice.birthDate).toBe("1973");
  });
});
