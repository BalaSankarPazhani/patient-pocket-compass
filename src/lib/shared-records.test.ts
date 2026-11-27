import { describe, expect, it } from "vitest";

import {
  PRESETS,
  buildConsent,
  consentInForce,
  detailedDefault,
  readConsent,
  type ConsentChoice,
} from "./consent";
import {
  buildSharedBatch,
  isDenied,
  pickConsent,
  sharedDate,
  toSharedGroups,
} from "./shared-records";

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

describe("the panel, tidied (spec 12 A5)", () => {
  const all = terms({ ...detailedDefault(), from: "all" as const, leaveOutSensitive: true });

  it("leaves Synthea's social and administrative entries out of Conditions, keeps clinical ones", () => {
    const answers = [
      {
        entry: [
          cond("160903007", "Full-time employment (finding)", "2020-01-01"),
          cond("473461003", "Educated to high school level (finding)", "2020-01-01"),
          cond("105531004", "Housing unsatisfactory (finding)", "2020-01-01"),
          cond("314529007", "Medication review due (situation)", "2020-01-01"),
          cond("714628002", "Prediabetes (finding)", "2021-03-04"),
          cond("315268008", "Suspected prostate cancer (situation)", "2022-05-06"),
        ].map((resource) => ({ resource })),
      },
    ];
    const [conditions] = toSharedGroups(["conditions"], answers, all);
    expect(conditions!.items.map((i) => i.label)).toEqual([
      "Suspected prostate cancer (situation)",
      "Prediabetes (finding)",
    ]);
  });

  it("resolves a medicine held as a reference from the same answer, or leaves the row out", () => {
    const med = (id: string, ref: string) => ({
      resourceType: "MedicationRequest",
      id,
      status: "active",
      authoredOn: "2024-02-03",
      medicationReference: { reference: ref },
    });
    const answers = [
      {
        entry: [
          { resource: med("m1", "Medication/x1") },
          { resource: med("m2", "Medication/missing") },
          {
            resource: {
              resourceType: "Medication",
              id: "x1",
              code: {
                coding: [
                  {
                    system: "http://www.nlm.nih.gov/research/umls/rxnorm",
                    code: "1",
                    display: "sodium fluoride 0.0272 MG/MG Oral Gel",
                  },
                ],
              },
            },
          },
        ],
      },
    ];
    const [medicines] = toSharedGroups(["medicines"], answers, all);
    expect(medicines!.items.map((i) => i.label)).toEqual(["sodium fluoride 0.0272 MG/MG Oral Gel"]);
    expect(JSON.stringify(medicines)).not.toContain("not in the record");
    const { bundle } = buildSharedBatch("net-1", all);
    expect(
      bundle.entry.find((e) => e.request.url.startsWith("MedicationRequest"))!.request.url,
    ).toContain("_include=MedicationRequest:medication");
  });

  it("checks the deny codes on a referenced Medication too", () => {
    const denied = readConsent({
      ...buildConsent({
        ...refs,
        choice: { ...detailedDefault(), from: "all" as const },
        now: NOW,
        denyCodes: [
          { system: "http://www.nlm.nih.gov/research/umls/rxnorm", code: "999", display: "x" },
        ],
      }),
      id: "c2",
    });
    const answers = [
      {
        entry: [
          {
            resource: {
              resourceType: "MedicationRequest",
              authoredOn: "2024-01-01",
              medicationReference: { reference: "Medication/s" },
            },
          },
          {
            resource: {
              resourceType: "Medication",
              id: "s",
              code: {
                coding: [
                  {
                    system: "http://www.nlm.nih.gov/research/umls/rxnorm",
                    code: "999",
                    display: "Sensitive drug",
                  },
                ],
              },
            },
          },
        ],
      },
    ];
    expect(toSharedGroups(["medicines"], answers, denied)[0]!.items).toEqual([]);
  });

  it("one date format: 11 Sept 2025, in rows and in 'resolved'", () => {
    expect(sharedDate("2025-09-11")).toBe("11 Sept 2025");
    expect(sharedDate("2025-06-01T10:00:00Z")).toBe("1 June 2025");
    expect(sharedDate(null)).toBe("Undated");
    const [conditions] = toSharedGroups(
      ["conditions"],
      [
        {
          entry: [
            {
              resource: {
                ...cond("444814009", "Viral sinusitis (disorder)", "2025-09-01"),
                abatementDateTime: "2025-09-11",
              },
            },
          ],
        },
      ],
      all,
    );
    expect(conditions!.items[0]!.detail).toBe("resolved 11 Sept 2025");
  });
});
