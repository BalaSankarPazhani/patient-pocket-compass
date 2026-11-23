import { describe, expect, it } from "vitest";

import {
  PRESETS,
  buildConsent,
  consentInForce,
  detailedDefault,
  readConsent,
  type ConsentChoice,
} from "./consent";
import { buildSharedBatch, isDenied, pickConsent, toSharedGroups } from "./shared-records";

const NOW = new Date("2026-11-26T05:00:00Z");
const refs = {
  patient: { reference: "Patient/local-1" },
  performer: { reference: "Patient/local-1" },
  organization: { reference: "Organization/org-1" },
};
const STRESS = { system: "http://snomed.info/sct", code: "73595000", display: "Stress (finding)" };
const terms = (choice: ConsentChoice = PRESETS.recent) =>
  readConsent({ ...buildConsent({ ...refs, choice, now: NOW, denyCodes: [STRESS] }), id: "c1" });

const cond = (code: string, display: string, onset: string) => ({
  resourceType: "Condition",
  code: { coding: [{ system: "http://snomed.info/sct", code, display }] },
  onsetDateTime: onset,
});

describe("what the consent lets the server fetch (spec 10 F1)", () => {
  it("one batch, only the permitted classes, narrowed to the data period", () => {
    const choice = {
      ...detailedDefault(),
      classes: ["conditions" as const, "labs" as const],
      from: "2y" as const,
    };
    const { classes, bundle } = buildSharedBatch("net-1", terms(choice));
    expect(classes).toEqual(["conditions", "labs"]);
    expect(bundle.entry.map((e) => e.request.url.split("?")[0])).toEqual([
      "Condition",
      "Observation",
    ]);
    expect(bundle.entry[1]!.request.url).toContain("patient=Patient/net-1");
    expect(bundle.entry[1]!.request.url).toContain("category=laboratory");
    expect(bundle.entry[1]!.request.url).toContain("date=ge2024-11-26");
  });

  it("details only: nothing to fetch", () => {
    expect(buildSharedBatch("net-1", terms(PRESETS.details)).classes).toEqual([]);
  });
});

describe("the rows (spec 10 F1)", () => {
  it("drops denied codes and anything before the data period, newest first", () => {
    const t = terms(); // from 2025-11-26
    const answers = [
      {
        entry: [
          {
            resource: {
              resourceType: "Encounter",
              type: [{ text: "Prenatal visit" }],
              period: { start: "2026-01-02T10:00:00Z" },
            },
          },
        ],
      },
      {
        entry: [
          { resource: cond("73595000", "Stress (finding)", "2026-03-01") },
          { resource: cond("44054006", "Diabetes mellitus type 2", "2026-02-01") },
          { resource: cond("38341003", "Hypertension", "2020-02-01") },
          { resource: cond("195662009", "Acute viral pharyngitis", "2026-06-01") },
        ],
      },
    ];
    const groups = toSharedGroups(["visits", "conditions"], answers, t);
    expect(groups[1]!.items.map((i) => i.label)).toEqual([
      "Acute viral pharyngitis",
      "Diabetes mellitus type 2",
    ]);
    expect(JSON.stringify(groups)).not.toContain("73595000");
    expect(JSON.stringify(groups)).not.toContain("Stress");
    expect(groups[0]!.items[0]!.date).toBe("2026-01-02");
  });

  it("checks deny codes on encounter reasons and medicines too", () => {
    const denied = new Set(["http://www.nlm.nih.gov/research/umls/rxnorm|748856"]);
    expect(
      isDenied(
        {
          resourceType: "MedicationRequest",
          medicationCodeableConcept: {
            coding: [{ system: "http://www.nlm.nih.gov/research/umls/rxnorm", code: "748856" }],
          },
        },
        denied,
      ),
    ).toBe(true);
    expect(
      isDenied(
        {
          resourceType: "Encounter",
          reasonCode: [{ coding: [{ system: "http://snomed.info/sct", code: "73595000" }] }],
        },
        terms().denied,
      ),
    ).toBe(true);
  });

  it("never lets a record of another class through", () => {
    const groups = toSharedGroups(
      ["labs"],
      [{ entry: [{ resource: cond("1", "x", "2026-06-01") }] }],
      terms(),
    );
    expect(groups[0]!.items).toEqual([]);
  });
});

describe("which consent counts (spec 10 G2)", () => {
  it("the newest in force, else the newest one (to say when sharing ended)", () => {
    const old = {
      ...buildConsent({
        ...refs,
        choice: PRESETS.all,
        now: new Date("2026-09-01T05:00:00Z"),
        denyCodes: [],
      }),
      id: "old",
    };
    const current = {
      ...buildConsent({ ...refs, choice: PRESETS.recent, now: NOW, denyCodes: [] }),
      id: "new",
    };
    expect(pickConsent([old, current], NOW, consentInForce)).toMatchObject({
      inForce: true,
      terms: { id: "new" },
    });
    const later = new Date("2027-02-01T00:00:00Z");
    expect(pickConsent([old, current], later, consentInForce)).toMatchObject({
      inForce: false,
      terms: { id: "new" },
    });
    expect(pickConsent([], NOW, consentInForce)).toBeNull();
  });
});
