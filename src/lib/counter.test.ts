import { afterEach, describe, expect, it, vi } from "vitest";

import {
  COUNTER_IDLE_MS,
  checkoutPayload,
  counterClinic,
  createCounterScreen,
  enrolmentPayload,
  isCounterMessage,
  isCounterPayload,
  prescriptionPayload,
  type CounterPayload,
  type EnrolmentDraft,
} from "./counter";
import type { VisitRecord } from "./visit-record";

const clinic = counterClinic({
  name: "Swasthya Clinic",
  tagline: "Family medicine, White Town",
  website: "https://swasthya-clinic.example",
  social: ["https://www.instagram.com/test.only/"],
});

const draft: EnrolmentDraft = {
  initials: "G.",
  given: "Subramania",
  family: "Iyer",
  gender: "male",
  birthMode: "exact",
  birthDate: "1968-03-12",
  age: "",
  mobile: "98765 43210",
  email: " g.iyer@example.com ",
};

describe("the counter's clinic", () => {
  it("names the clinic and lists its links as text", () => {
    expect(clinic).toEqual({
      name: "Swasthya Clinic",
      tagline: "Family medicine, White Town",
      links: ["swasthya-clinic.example", "instagram.com/test.only"],
    });
  });
});

describe("enrolment view (spec 07 B1)", () => {
  const opts = { editingMobile: false, photo: null, today: "2026-11-25" };

  it("shows the name as it will print, age, sex and email", () => {
    expect(enrolmentPayload(clinic, draft, opts)).toEqual({
      mode: "enrolment",
      clinic,
      photo: null,
      name: "G. Subramania Iyer",
      age: "58 years",
      sex: "Male",
      mobile: null,
      email: "g.iyer@example.com",
    });
  });

  it("says 'about N years' when only the age is known", () => {
    const p = enrolmentPayload(clinic, { ...draft, birthMode: "age", age: "70" }, opts);
    expect(p.age).toBe("about 70 years");
    expect(enrolmentPayload(clinic, { ...draft, birthMode: "age", age: "x" }, opts).age).toBeNull();
  });

  it("shows the mobile only while the desk is editing it", () => {
    expect(enrolmentPayload(clinic, draft, opts).mobile).toBeNull();
    expect(enrolmentPayload(clinic, draft, { ...opts, editingMobile: true }).mobile).toBe(
      "+91 9876543210",
    );
  });

  it("takes only same-origin photo paths", () => {
    expect(enrolmentPayload(clinic, draft, { ...opts, photo: "/photos/x.webp" }).photo).toBe(
      "/photos/x.webp",
    );
    expect(enrolmentPayload(clinic, draft, { ...opts, photo: "//evil.example/x" }).photo).toBe(
      null,
    );
    expect(enrolmentPayload(clinic, draft, { ...opts, photo: "https://e.example/x" }).photo).toBe(
      null,
    );
  });
});

describe("checkout view", () => {
  it("shows the amount only in amounts mode", () => {
    expect(checkoutPayload(clinic, { recordsAmounts: true, fee: "250", qr: null })).toMatchObject({
      amount: 250,
      qr: null,
    });
    expect(checkoutPayload(clinic, { recordsAmounts: false, fee: "250", qr: null }).amount).toBe(
      null,
    );
    expect(checkoutPayload(clinic, { recordsAmounts: true, fee: "", qr: null }).amount).toBe(null);
  });
});

describe("prescription view", () => {
  const record = {
    diagnoses: [{ id: "c1", label: "Essential hypertension", suspected: false }],
    note: { plan: "Low salt" },
    medicines: [
      {
        id: "m1",
        drug: "Amlodipine 5 mg tablet",
        dosage: "1-0-0 · 30 days",
        days: 30,
        instruction: "Take 1 tablet in the morning, for 30 days",
      },
      { id: "m2", drug: "Paracetamol 650 mg tablet", dosage: "SOS", days: 3, instruction: "" },
    ],
    investigations: [{ id: "s1", label: "HbA1c" }],
    followUp: null,
  } as unknown as VisitRecord;

  it("gives each medicine's plain line (old records: the dosage text), tests and follow-up", () => {
    expect(prescriptionPayload(clinic, record)).toEqual({
      mode: "prescription",
      clinic,
      medicines: [
        {
          name: "Amlodipine 5 mg tablet",
          instruction: "Take 1 tablet in the morning, for 30 days",
        },
        { name: "Paracetamol 650 mg tablet", instruction: "SOS · 3 days" },
      ],
      tests: ["HbA1c"],
      followUp: null,
    });
  });

  it("falls back to the dosage text without repeating the days it already states", () => {
    const both = {
      ...record,
      medicines: [
        { id: "m1", drug: "Amlodipine 5 mg tablet", dosage: "1-0-0 · 30 days", days: 30 },
        { id: "m2", drug: "Paracetamol 650 mg tablet", dosage: "SOS · 3 days", days: 3 },
      ].map((m) => ({ ...m, instruction: "" })),
    } as unknown as VisitRecord;
    expect(prescriptionPayload(clinic, both).medicines.map((m) => m.instruction)).toEqual([
      "1-0-0 · 30 days",
      "SOS · 3 days",
    ]);
  });

  it("never carries the diagnosis or notes", () => {
    const text = JSON.stringify(prescriptionPayload(clinic, record));
    expect(text).not.toContain("hypertension");
    expect(text).not.toContain("Low salt");
  });
});

describe("channel messages", () => {
  it("accepts well-formed messages and rejects anything else", () => {
    const enrol = enrolmentPayload(clinic, draft, { editingMobile: false, photo: null });
    expect(isCounterMessage({ type: "hello" })).toBe(true);
    expect(isCounterMessage({ type: "show", payload: enrol })).toBe(true);
    expect(isCounterMessage({ type: "clear", clinic })).toBe(true);
    expect(
      isCounterMessage({ type: "show", payload: { ...enrol, photo: "https://x.example" } }),
    ).toBe(false);
    expect(isCounterMessage({ type: "show", payload: { mode: "diagnosis", clinic } })).toBe(false);
    expect(isCounterMessage({ type: "run", code: "x" })).toBe(false);
    expect(isCounterMessage(null)).toBe(false);
    expect(isCounterPayload({ mode: "idle", clinic: { name: 1 } })).toBe(false);
  });
});

describe("auto-clear (spec 07 B1)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("goes back to idle 60 s after the last message, and at once on Clear", () => {
    vi.useFakeTimers();
    const seen: CounterPayload["mode"][] = [];
    const screen = createCounterScreen((p) => seen.push(p.mode));
    screen.show(checkoutPayload(clinic, { recordsAmounts: true, fee: "250", qr: null }));
    vi.advanceTimersByTime(COUNTER_IDLE_MS - 1000);
    // A new message restarts the minute.
    screen.show(prescriptionPayload(clinic, { medicines: [], investigations: [], followUp: null }));
    vi.advanceTimersByTime(COUNTER_IDLE_MS - 1000);
    expect(seen).toEqual(["checkout", "prescription"]);
    vi.advanceTimersByTime(1000);
    expect(seen).toEqual(["checkout", "prescription", "idle"]);
    screen.show(checkoutPayload(clinic, { recordsAmounts: false, fee: "", qr: null }));
    screen.clear();
    expect(seen.at(-1)).toBe("idle");
    vi.advanceTimersByTime(COUNTER_IDLE_MS * 2);
    expect(seen.filter((m) => m === "idle")).toHaveLength(2);
    screen.dispose();
  });

  it("remembers the clinic for the idle screen", () => {
    const seen: CounterPayload[] = [];
    const screen = createCounterScreen((p) => seen.push(p));
    screen.clear(clinic);
    expect(seen[0]).toEqual({ mode: "idle", clinic });
  });

  it("takes the clinic's name without interrupting what is shown", () => {
    const seen: CounterPayload[] = [];
    const screen = createCounterScreen((p) => seen.push(p));
    screen.setClinic(clinic);
    expect(seen).toEqual([{ mode: "idle", clinic }]);
    screen.show(checkoutPayload(clinic, { recordsAmounts: false, fee: "", qr: null }));
    screen.setClinic({ ...clinic, name: "Renamed" });
    expect(seen.map((p) => p.mode)).toEqual(["idle", "checkout"]);
    screen.dispose();
  });
});

describe("OTP and consent payloads (spec 10 D3, E1)", () => {
  const clinic = { name: "Swasthya Clinic", tagline: "", links: [] };
  it("accepts a 6-digit OTP and a well-formed consent screen, nothing else", () => {
    expect(isCounterPayload({ mode: "otp", clinic, code: "042917" })).toBe(true);
    expect(isCounterPayload({ mode: "otp", clinic, code: "4291" })).toBe(false);
    const consent = {
      mode: "consent",
      clinic,
      facility: "Synthea General Hospital",
      asker: "Dr. Anu Darshini, Swasthya Clinic",
      step: "choices",
      selected: "recent",
      detail: null,
      until: null,
    };
    expect(isCounterPayload(consent)).toBe(true);
    expect(isCounterPayload({ ...consent, step: "hack" })).toBe(false);
    expect(isCounterPayload({ ...consent, detail: { details: [], records: [] } })).toBe(false);
  });
});
