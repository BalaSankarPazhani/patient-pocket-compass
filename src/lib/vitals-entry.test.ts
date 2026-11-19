import { describe, expect, it } from "vitest";

import type { FhirObservation } from "./clinical";
import {
  bmiCategory,
  buildVitalsCorrection,
  buildVitalsTransaction,
  celsiusToFahrenheit,
  checkVitals,
  computeBmi,
  draftFromRecorded,
  emptyVitalsDraft,
  fahrenheitToCelsius,
  recordedVitals,
  vitalsLine,
  type VitalsDraft,
} from "./vitals-entry";
import type { FhirEncounter } from "./visits";

const draft = (fields: Partial<VitalsDraft>, prefill = ""): VitalsDraft => ({
  ...emptyVitalsDraft("F", prefill),
  ...fields,
});

describe("unit conversion and BMI", () => {
  it("converts °F to °C to one decimal, and back", () => {
    expect(fahrenheitToCelsius(98.6)).toBe(37);
    expect(fahrenheitToCelsius(101.3)).toBe(38.5);
    expect(fahrenheitToCelsius(100)).toBe(37.8);
    expect(celsiusToFahrenheit(37)).toBe(98.6);
    expect(celsiusToFahrenheit(37.5)).toBe(99.5);
  });

  it("computes BMI and its Asian category", () => {
    expect(computeBmi(154, 72.4)).toBe(30.5);
    expect(computeBmi(170, 65)).toBe(22.5);
    expect(bmiCategory(18.4)).toBe("Underweight");
    expect(bmiCategory(22.9)).toBe("Normal");
    expect(bmiCategory(23)).toBe("Overweight");
    expect(bmiCategory(24.9)).toBe("Overweight");
    expect(bmiCategory(25)).toBe("Obese");
  });
});

describe("checking the vitals form", () => {
  it("needs at least one vital", () => {
    const check = checkVitals(draft({}));
    expect(check.values).toBeNull();
    expect(check.errors.form).toBe("Enter at least one vital sign.");
  });

  it("does not count last visit's height, unchanged, as a reading", () => {
    expect(checkVitals(draft({}, "154"), "154").errors.form).toBeDefined();
    // A changed height is a new reading.
    expect(checkVitals(draft({ height: "155" }, "154"), "154").values).toEqual({ height: 155 });
  });

  it("saves a partial entry with only what was typed", () => {
    expect(checkVitals(draft({ heartRate: "72" })).values).toEqual({ heartRate: 72 });
  });

  it("stores temperature in °C whichever unit was typed", () => {
    expect(checkVitals(draft({ temperature: "98.6" })).values).toEqual({ temperature: 37 });
    expect(checkVitals(draft({ temperature: "38.24", tempUnit: "C" })).values).toEqual({
      temperature: 38.2,
    });
  });

  it("rejects values outside the hard limits, in the unit typed", () => {
    expect(checkVitals(draft({ heartRate: "260" })).errors.heartRate).toBe(
      "Heart rate must be between 25 and 250 /min.",
    );
    expect(checkVitals(draft({ temperature: "37" })).errors.temperature).toBe(
      "Temperature must be between 90 and 110 °F.",
    );
    expect(
      checkVitals(draft({ temperature: "37", tempUnit: "C" })).errors.temperature,
    ).toBeUndefined();
    expect(checkVitals(draft({ oxygenSaturation: "101" })).errors.oxygenSaturation).toBeDefined();
    expect(checkVitals(draft({ weight: "1.5" })).errors.weight).toBeDefined();
    expect(checkVitals(draft({ height: "231" })).errors.height).toBeDefined();
  });

  it("rejects text and fractional whole-number vitals", () => {
    expect(checkVitals(draft({ heartRate: "seventy" })).errors.heartRate).toBe(
      "Enter heart rate as a number.",
    );
    expect(checkVitals(draft({ heartRate: "72.5" })).errors.heartRate).toBe(
      "Enter heart rate as a whole number.",
    );
  });

  it("accepts a decimal comma", () => {
    expect(checkVitals(draft({ weight: "61,4" })).values).toEqual({ weight: 61.4 });
  });

  it("pairs blood pressure: one without the other is an error", () => {
    expect(checkVitals(draft({ systolic: "120" })).errors.diastolic).toBe(
      "Enter the diastolic pressure too.",
    );
    expect(checkVitals(draft({ diastolic: "80" })).errors.systolic).toBe(
      "Enter the systolic pressure too.",
    );
    expect(checkVitals(draft({ systolic: "80", diastolic: "90" })).errors.systolic).toBe(
      "Systolic must be higher than diastolic.",
    );
    expect(checkVitals(draft({ systolic: "148", diastolic: "92" })).values).toEqual({
      systolic: 148,
      diastolic: 92,
    });
  });

  it("hints when a value is outside the normal band, without blocking the save", () => {
    const check = checkVitals(
      draft({
        heartRate: "110",
        oxygenSaturation: "93",
        temperature: "100.4",
        systolic: "148",
        diastolic: "92",
      }),
    );
    expect(check.values).not.toBeNull();
    expect(check.hints.heartRate).toBe("High — above 100 /min");
    expect(check.hints.oxygenSaturation).toBe("Low — below 95 %");
    expect(check.hints.temperature).toBe("High — above 99.5 °F");
    expect(check.hints.systolic).toBe("High — above 129 mmHg");
    expect(check.hints.diastolic).toBe("High — above 79 mmHg");
    expect(checkVitals(draft({ temperature: "38", tempUnit: "C" })).hints.temperature).toBe(
      "High — above 37.5 °C",
    );
  });

  it("adds BMI from height and weight, and shows it live", () => {
    const check = checkVitals(draft({ weight: "72.4" }, "154"), "154");
    expect(check.bmi).toBe(30.5);
    expect(check.values).toEqual({ height: 154, weight: 72.4, bmi: 30.5 });
    expect(checkVitals(draft({ weight: "72.4" })).values).toEqual({ weight: 72.4 });
  });
});

describe("the vitals transaction", () => {
  const encounter: FhirEncounter & { id: string } = {
    resourceType: "Encounter",
    id: "e1",
    meta: { versionId: "3" },
    status: "arrived",
    statusHistory: [{ status: "arrived", period: { start: "2026-11-19T18:00:00+05:30" } }],
    subject: { reference: "Patient/p1" },
  };
  let n = 0;
  const build = (values: Parameters<typeof buildVitalsTransaction>[0]["values"]) =>
    buildVitalsTransaction({
      values,
      patient: { reference: "Patient/p1", display: "Fathima Beevi" },
      encounter,
      performer: { reference: "Practitioner/sheikh", display: "Mr. Sheikh Rahman" },
      now: new Date("2026-11-19T12:40:00Z"),
      uuid: () => `u${++n}`,
    });

  it("is one transaction: an Observation per vital plus the Encounter update", () => {
    n = 0;
    const bundle = build({
      systolic: 148,
      diastolic: 92,
      heartRate: 72,
      temperature: 37,
      height: 154,
      weight: 72.4,
      bmi: 30.5,
    });
    expect(bundle.type).toBe("transaction");
    expect(bundle.entry.map((e) => `${e.request.method} ${e.request.url}`)).toEqual([
      "POST Observation",
      "POST Observation",
      "POST Observation",
      "POST Observation",
      "POST Observation",
      "POST Observation",
      "PUT Encounter/e1",
    ]);
  });

  it("writes Observations the details page reads, on the visit, by the front desk", () => {
    n = 0;
    const [hr] = build({ heartRate: 110 }).entry;
    expect(hr!.fullUrl).toBe("urn:uuid:u1");
    expect(hr!.resource).toMatchObject({
      resourceType: "Observation",
      status: "final",
      category: [{ coding: [{ code: "vital-signs" }] }],
      code: { coding: [{ system: "http://loinc.org", code: "8867-4" }] },
      subject: { reference: "Patient/p1" },
      encounter: { reference: "Encounter/e1" },
      effectiveDateTime: "2026-11-19T18:10:00+05:30",
      performer: [{ reference: "Practitioner/sheikh" }],
      valueQuantity: {
        value: 110,
        unit: "/min",
        system: "http://unitsofmeasure.org",
        code: "/min",
      },
      interpretation: [{ coding: [{ code: "H" }] }],
    });
  });

  it("writes BP as the 85354-9 panel with systolic and diastolic components", () => {
    const [bp] = build({ systolic: 148, diastolic: 70 }).entry;
    const obs = bp!.resource as FhirObservation;
    expect(obs.code?.coding?.[0]?.code).toBe("85354-9");
    expect(obs.component).toMatchObject([
      {
        code: { coding: [{ code: "8480-6" }] },
        valueQuantity: { value: 148, unit: "mm[Hg]" },
        interpretation: [{ coding: [{ code: "H" }] }],
      },
      { code: { coding: [{ code: "8462-4" }] }, valueQuantity: { value: 70, unit: "mm[Hg]" } },
    ]);
    expect(obs.component?.[1]).not.toHaveProperty("interpretation");
  });

  it("stores temperature in Cel and SpO₂ under 59408-5, without interpretation when normal", () => {
    const entries = build({ temperature: 37, oxygenSaturation: 98 }).entry;
    const [temp, spo2] = entries.map((e) => e.resource as FhirObservation);
    expect(temp!.valueQuantity).toMatchObject({ value: 37, unit: "Cel", code: "Cel" });
    expect(temp).not.toHaveProperty("interpretation");
    expect(spo2!.code?.coding?.[0]?.code).toBe("59408-5");
  });

  it("derives BMI from the height and weight entries in the same bundle", () => {
    n = 0;
    const entries = build({ height: 154, weight: 72.4, bmi: 30.5 }).entry;
    const bmi = entries[2]!.resource as FhirObservation & { derivedFrom?: unknown };
    expect(bmi.code?.coding?.[0]?.code).toBe("39156-5");
    expect(bmi.derivedFrom).toEqual([
      { reference: entries[0]!.fullUrl },
      { reference: entries[1]!.fullUrl },
    ]);
    expect(bmi.valueQuantity).toMatchObject({ value: 30.5, unit: "kg/m2" });
    expect(bmi["interpretation"]).toEqual([
      { coding: [expect.objectContaining({ code: "H", display: "High" })] },
    ]);
  });

  it("moves the Encounter arrived → triaged, guarded by its version", () => {
    const last = build({ heartRate: 72 }).entry.at(-1)!;
    expect(last.request).toEqual({ method: "PUT", url: "Encounter/e1", ifMatch: 'W/"3"' });
    const enc = last.resource as FhirEncounter;
    expect(enc.status).toBe("triaged");
    expect(enc.statusHistory).toEqual([
      {
        status: "arrived",
        period: { start: "2026-11-19T18:00:00+05:30", end: "2026-11-19T18:10:00+05:30" },
      },
      { status: "triaged", period: { start: "2026-11-19T18:10:00+05:30" } },
    ]);
  });

  it("refuses an Encounter that is no longer arrived", () => {
    expect(() =>
      buildVitalsTransaction({
        values: { heartRate: 72 },
        patient: { reference: "Patient/p1" },
        encounter: { ...encounter, status: "finished" },
        performer: { reference: "Practitioner/sheikh" },
        now: new Date(),
      }),
    ).toThrow();
  });
});

describe("the queue's vitals line", () => {
  const obs = (
    code: string,
    value: number,
    unit: string,
    at = "2026-11-19T18:10:00+05:30",
  ): FhirObservation => ({
    resourceType: "Observation",
    status: "final",
    code: { coding: [{ system: "http://loinc.org", code }] },
    effectiveDateTime: at,
    valueQuantity: { value, unit },
  });
  const bp: FhirObservation = {
    resourceType: "Observation",
    status: "final",
    code: { coding: [{ system: "http://loinc.org", code: "85354-9" }] },
    effectiveDateTime: "2026-11-19T18:10:00+05:30",
    component: [
      { code: { coding: [{ code: "8480-6" }] }, valueQuantity: { value: 148, unit: "mm[Hg]" } },
      { code: { coding: [{ code: "8462-4" }] }, valueQuantity: { value: 92, unit: "mm[Hg]" } },
    ],
  };

  it("reads BP, HR, temperature in the device unit and SpO₂, with flags", () => {
    const line = vitalsLine(
      [bp, obs("8867-4", 72, "/min"), obs("8310-5", 37, "Cel"), obs("59408-5", 96, "%")],
      "F",
    );
    expect(line).toEqual([
      { label: "BP", text: "148/92", flag: "H" },
      { label: "HR", text: "72", flag: null },
      { label: "", text: "98.6 °F", flag: null },
      { label: "SpO₂", text: "96 %", flag: null },
    ]);
    expect(vitalsLine([obs("8310-5", 37, "Cel")], "C")).toEqual([
      { label: "", text: "37 °C", flag: null },
    ]);
  });

  it("adds respiratory rate and BMI only when out of band, and uses the latest reading", () => {
    const line = vitalsLine(
      [
        obs("9279-1", 16, "/min"),
        obs("39156-5", 27.1, "kg/m2"),
        obs("8867-4", 80, "/min", "2026-11-19T18:00:00+05:30"),
        obs("8867-4", 120, "/min", "2026-11-19T18:20:00+05:30"),
      ],
      "F",
    );
    expect(line).toEqual([
      { label: "HR", text: "120", flag: "H" },
      { label: "BMI", text: "27.1", flag: "H" },
    ]);
  });

  it("is empty with no vitals", () => {
    expect(vitalsLine([], "F")).toEqual([]);
  });
});

describe("correcting vitals", () => {
  const encounter: FhirEncounter & { id: string } = {
    resourceType: "Encounter",
    id: "e1",
    meta: { versionId: "5" },
    status: "triaged",
    subject: { reference: "Patient/p1" },
  };
  // What the front desk saved: BP 148/92, HR 72, 37 °C, height 154, weight 72.4, BMI 30.5.
  let i = 0;
  const saved = buildVitalsTransaction({
    values: {
      systolic: 148,
      diastolic: 92,
      heartRate: 72,
      temperature: 37,
      height: 154,
      weight: 72.4,
      bmi: 30.5,
    },
    patient: { reference: "Patient/p1" },
    encounter: { ...encounter, status: "arrived" },
    performer: { reference: "Practitioner/sheikh" },
    now: new Date("2026-11-22T05:00:00Z"),
    uuid: () => `s${++i}`,
  })
    .entry.filter((e) => e.resource.resourceType === "Observation")
    .map((e, k) => ({ ...(e.resource as FhirObservation), id: `o${k}`, meta: { versionId: "1" } }));
  const recorded = recordedVitals(saved);
  let n = 0;
  const correct = (fields: Partial<VitalsDraft>) => {
    const check = checkVitals({ ...draftFromRecorded(recorded, "C"), ...fields });
    expect(check.errors).toEqual({});
    return buildVitalsCorrection({
      values: check.values!,
      recorded,
      patient: { reference: "Patient/p1" },
      encounter,
      performer: { reference: "Practitioner/sheikh" },
      now: new Date("2026-11-22T05:10:00Z"),
      uuid: () => `u${++n}`,
    });
  };

  it("prefills the form from what was recorded, temperature in the device's unit", () => {
    expect(draftFromRecorded(recorded, "F")).toMatchObject({
      systolic: "148",
      diastolic: "92",
      heartRate: "72",
      temperature: "98.6",
      height: "154",
      weight: "72.4",
      respiratoryRate: "",
      tempUnit: "F",
    });
  });

  it("changes nothing when nothing changed", () => {
    expect(correct({})).toBeNull();
  });

  it("amends a changed value with If-Match and sends the Encounter unchanged with If-Match", () => {
    const bundle = correct({ heartRate: "78" })!;
    expect(
      bundle.entry.map((e) => `${e.request.method} ${e.request.url} ${e.request.ifMatch}`),
    ).toEqual(['PUT Observation/o1 W/"1"', 'PUT Encounter/e1 W/"5"']);
    expect(bundle.entry[0]!.resource).toMatchObject({
      status: "amended",
      valueQuantity: { value: 78 },
    });
    expect(bundle.entry[1]!.resource).toEqual(encounter);
  });

  it("adds a newly typed vital and marks a cleared one entered-in-error", () => {
    const bundle = correct({ respiratoryRate: "18", temperature: "" })!;
    const summary = bundle.entry.map((e) => [e.request.method, e.request.url, e.resource.status]);
    expect(summary).toEqual([
      ["PUT", "Observation/o2", "entered-in-error"],
      ["POST", "Observation", "final"],
      ["PUT", "Encounter/e1", "triaged"],
    ]);
  });

  it("amends BMI with the weight, citing the height and weight", () => {
    const bundle = correct({ weight: "70" })!;
    const bmi = bundle.entry.find((e) => e.request.url === "Observation/o5")!.resource;
    expect(bmi).toMatchObject({
      status: "amended",
      valueQuantity: { value: 29.5 },
      derivedFrom: [{ reference: "Observation/o3" }, { reference: "Observation/o4" }],
    });
    // A cleared weight takes BMI with it.
    const cleared = correct({ weight: "" })!;
    expect(
      cleared.entry
        .filter((e) => e.resource.status === "entered-in-error")
        .map((e) => e.request.url),
    ).toEqual(["Observation/o4", "Observation/o5"]);
  });

  it("amends blood pressure as one panel with fresh flags", () => {
    const bundle = correct({ systolic: "128", diastolic: "78" })!;
    expect(bundle.entry[0]!.request.url).toBe("Observation/o0");
    expect(bundle.entry[0]!.resource).toMatchObject({
      status: "amended",
      component: [{ valueQuantity: { value: 128 } }, { valueQuantity: { value: 78 } }],
    });
    expect(
      (bundle.entry[0]!.resource as FhirObservation).component?.some((c) => c.interpretation),
    ).toBe(false);
  });
});
