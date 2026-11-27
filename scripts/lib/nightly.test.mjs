import { describe, expect, it } from "vitest";

import { buildInvoice } from "../../src/lib/checkout.ts";
import { transitionEncounter } from "../../src/lib/visits.ts";
import {
  ABHA_SYSTEM,
  MRN_SYSTEM,
  RECALL_URL,
  checkoutInvoice,
  closeVisit,
  closingTime,
  finishEncounter,
  freeAbhaEntries,
  paymentSettings,
  restorePatient,
  sessionsOn,
  statusLine,
} from "./nightly.mjs";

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
const DATE = "2026-11-26"; // a Thursday
const SESSIONS = sessionsOn(DATE, HOURS);
const clinic = {
  frontDesk: { reference: "Practitioner/desk", display: "Mr. Sheikh Rahman" },
  organization: { reference: "Organization/org", display: "Swasthya Clinic" },
};
const at = (hhmm) => `${DATE}T${hhmm}:00+05:30`;

const appointment = (status, start = at("10:00")) => ({
  resourceType: "Appointment",
  id: "a1",
  meta: { versionId: "3" },
  status,
  start,
});
const encounter = (status, history) => ({
  resourceType: "Encounter",
  id: "e1",
  meta: { versionId: "5" },
  status,
  subject: { reference: "Patient/p1", display: "A Patient" },
  statusHistory: history,
  period: {
    start: history[0].period.start,
    ...(status === "finished" ? { end: history.at(-1).period.start } : {}),
  },
});

describe("closing a day (spec 12 0.2 step 1)", () => {
  it("reads the sessions of the day, Sunday morning included", () => {
    expect(SESSIONS).toEqual([
      [540, 780],
      [1020, 1200],
    ]);
    expect(sessionsOn("2026-11-29", HOURS)).toEqual([[540, 780]]);
  });

  it("ends a visit at the close of the session it arrived in, never before its last step", () => {
    expect(closingTime(DATE, at("10:05"), at("10:30"), SESSIONS).toISOString()).toBe(
      new Date(at("13:00")).toISOString(),
    );
    expect(closingTime(DATE, at("17:40"), at("17:50"), SESSIONS).toISOString()).toBe(
      new Date(at("20:00")).toISOString(),
    );
    // Arrived between sessions: the next session's close.
    expect(closingTime(DATE, at("14:10"), at("14:20"), SESSIONS).toISOString()).toBe(
      new Date(at("20:00")).toISOString(),
    );
    // After the last session (a demo clock run late): 15 minutes after the last step.
    expect(closingTime(DATE, at("21:00"), at("21:10"), SESSIONS).toISOString()).toBe(
      new Date(at("21:25")).toISOString(),
    );
    // A last step after the session's close.
    expect(closingTime(DATE, at("12:30"), at("13:20"), SESSIONS).toISOString()).toBe(
      new Date(at("13:21")).toISOString(),
    );
  });

  it("booked, never arrived → no-show, with If-Match", () => {
    const r = closeVisit({
      date: DATE,
      appointment: appointment("booked"),
      encounter: null,
      sessions: SESSIONS,
      payment: { mode: "off", fee: null },
      clinic,
    });
    expect(r.kind).toBe("no-show");
    expect(r.entries).toEqual([
      {
        fullUrl: "Appointment/a1",
        resource: { ...appointment("booked"), status: "noshow" },
        request: { method: "PUT", url: "Appointment/a1", ifMatch: 'W/"3"' },
      },
    ]);
  });

  it.each(["arrived", "triaged", "in-progress", "onleave"])(
    "an open visit (%s) → Encounter finished at the session's close, Appointment fulfilled",
    (status) => {
      const enc = encounter(status, [
        { status: "arrived", period: { start: at("10:00"), end: at("10:12") } },
        { status, period: { start: at("10:12") } },
      ]);
      const r = closeVisit({
        date: DATE,
        appointment: appointment("arrived"),
        encounter: enc,
        sessions: SESSIONS,
        payment: { mode: "amounts", fee: 400 },
        clinic,
      });
      expect(r.kind).toBe("finished");
      const [e, a] = r.entries;
      expect(e.request).toEqual({ method: "PUT", url: "Encounter/e1", ifMatch: 'W/"5"' });
      expect(e.resource.status).toBe("finished");
      expect(e.resource.period.end).toBe(at("13:00"));
      expect(e.resource.statusHistory.at(-2).period.end).toBe(at("13:00"));
      expect(e.resource.statusHistory.at(-1)).toEqual({
        status: "finished",
        period: { start: at("13:00") },
      });
      expect(a.resource.status).toBe("fulfilled");
      expect(r.entries).toHaveLength(2); // no invoice for a visit nobody checked out
    },
  );

  it("finishes an Encounter the way the app's transition does (in-progress → finished)", () => {
    const enc = encounter("in-progress", [
      { status: "arrived", period: { start: at("10:00"), end: at("10:20") } },
      { status: "in-progress", period: { start: at("10:20") } },
    ]);
    const when = new Date(at("13:00"));
    expect(finishEncounter(enc, when)).toEqual(transitionEncounter(enc, "finished", when));
  });

  it("drops the recall of a visit sent out", () => {
    const enc = {
      ...encounter("onleave", [{ status: "onleave", period: { start: at("10:00") } }]),
      extension: [{ url: RECALL_URL, valueDateTime: at("11:00") }],
    };
    expect(finishEncounter(enc, new Date(at("13:00"))).extension).toBeUndefined();
  });

  it("at checkout → fulfilled with the desk's Invoice, per the clinic's payment setting", () => {
    const enc = encounter("finished", [
      { status: "in-progress", period: { start: at("10:00"), end: at("10:15") } },
      { status: "finished", period: { start: at("10:15") } },
    ]);
    const close = (payment) =>
      closeVisit({
        date: DATE,
        appointment: appointment("arrived"),
        encounter: enc,
        sessions: SESSIONS,
        payment,
        clinic,
      });
    expect(close({ mode: "off", fee: null }).entries).toHaveLength(1);
    const flag = close({ mode: "paid-flag", fee: null });
    expect(flag.kind).toBe("checked-out");
    expect(flag.entries[1].resource.totalGross).toBeUndefined();
    const amounts = close({ mode: "amounts", fee: 350 });
    expect(amounts.entries[0].resource.status).toBe("fulfilled");
    expect(amounts.entries[1].request).toEqual({ method: "POST", url: "Invoice" });
    expect(amounts.entries[1].resource.totalGross).toEqual({ value: 350, currency: "INR" });
    expect(amounts.entries[1].resource.date).toBe(at("10:18"));
  });

  it("the Invoice is the one the desk's checkout writes", () => {
    const common = {
      patient: { reference: "Patient/p1" },
      encounterId: "e1",
      clinic,
    };
    const when = new Date(at("10:18"));
    expect(
      checkoutInvoice({ ...common, payment: { mode: "amounts", fee: 350 }, at: when }),
    ).toEqual(buildInvoice({ ...common, payment: { amount: 350, method: "cash" }, now: when }));
    expect(
      checkoutInvoice({ ...common, payment: { mode: "paid-flag", fee: null }, at: when }),
    ).toEqual(buildInvoice({ ...common, payment: { amount: null, method: null }, now: when }));
  });

  it("leaves closed visits alone (a second run changes nothing)", () => {
    for (const status of ["fulfilled", "noshow", "cancelled"]) {
      expect(
        closeVisit({
          date: DATE,
          appointment: appointment(status),
          encounter: null,
          sessions: SESSIONS,
          payment: { mode: "off", fee: null },
          clinic,
        }),
      ).toBeNull();
    }
  });

  it("reads the payment setting off the Organization", () => {
    const base = "https://phoenix-clinic.lovable.app/StructureDefinition/";
    expect(paymentSettings({})).toEqual({ mode: "off", fee: null });
    expect(
      paymentSettings({
        extension: [
          { url: `${base}payment-recording`, valueCode: "amounts" },
          { url: `${base}default-fee`, valueMoney: { value: 300, currency: "INR" } },
        ],
      }),
    ).toEqual({ mode: "amounts", fee: 300 });
  });
});

describe("freeing a demo ABHA (spec 12 0.3)", () => {
  const now = new Date("2026-11-27T18:35:00Z");
  const patient = {
    resourceType: "Patient",
    id: "p9",
    meta: { versionId: "4" },
    identifier: [
      { system: MRN_SYSTEM, value: "SWC-0777" },
      { system: ABHA_SYSTEM, value: "jody.monahan@sbx" },
    ],
    link: [{ other: { reference: "Patient/net-2" }, type: "seealso" }],
    name: [{ text: "Jody Monahan" }],
  };
  const consent = (id, status, end) => ({
    resourceType: "Consent",
    id,
    meta: { versionId: "1" },
    status,
    provision: { period: { start: "2026-11-27T10:00:00+05:30", end } },
  });

  it("ends every consent now, drops the link and the ABHA, keeps the patient and the MRN", () => {
    const entries = freeAbhaEntries(
      patient,
      [
        consent("c1", "active", "2026-12-27T10:00:00+05:30"),
        consent("c2", "inactive", "2026-11-26T10:00:00+05:30"), // already over
        consent("c3", "inactive", "2026-12-20T10:00:00+05:30"), // withdrawn, end in future
      ],
      now,
    );
    expect(entries.map((e) => e.request.url)).toEqual(["Consent/c1", "Consent/c3", "Patient/p9"]);
    expect(entries[0].resource.status).toBe("inactive");
    expect(entries[0].resource.provision.period.end).toBe("2026-11-28T00:05:00+05:30");
    expect(entries[0].request.ifMatch).toBe('W/"1"');
    const saved = entries[2].resource;
    expect(saved.identifier).toEqual([{ system: MRN_SYSTEM, value: "SWC-0777" }]);
    expect(saved.link).toBeUndefined();
    expect(saved.name).toEqual(patient.name);
    expect(entries[2].request.ifMatch).toBe('W/"4"');
  });

  it("changes nothing the second time", () => {
    const freed = { ...patient, identifier: [patient.identifier[0]] };
    delete freed.link;
    expect(
      freeAbhaEntries(freed, [consent("c1", "inactive", "2026-11-28T00:05:00+05:30")], now),
    ).toEqual([]);
  });
});

describe("restoring the story (spec 12 0.2 step 3)", () => {
  const seeded = {
    resourceType: "Patient",
    name: [{ use: "official", text: "Fathima Beevi", given: ["Fathima"], family: "Beevi" }],
    gender: "female",
    birthDate: "1964-03-02",
    address: [{ text: "Mudaliarpet", city: "Puducherry" }],
    photo: [{ url: "https://phoenix-clinic.lovable.app/photos/fathima.webp" }],
    telecom: [{ system: "phone", use: "mobile", value: "+915000000103" }],
  };
  const current = {
    ...seeded,
    id: "p3",
    meta: { versionId: "9" },
    telecom: [...seeded.telecom, { system: "email", value: "f@example.com" }],
  };

  it("changes nothing when the story fields match (an added email stays)", () => {
    expect(restorePatient(current, seeded)).toEqual({ changed: [], next: null });
  });

  it("puts back each edited field, and only those", () => {
    const edited = {
      ...current,
      name: [{ text: "Judge Was Here" }],
      birthDate: "1990-01-01",
      _birthDate: { extension: [{ url: "x", valueBoolean: true }] },
      telecom: [
        { system: "phone", use: "mobile", value: "+919876543210" },
        { system: "email", value: "f@example.com" },
      ],
      photo: [{ url: "Binary/judge-photo" }],
    };
    const { changed, next } = restorePatient(edited, seeded);
    expect(changed).toEqual(["name", "birthDate", "_birthDate", "mobile", "photo"]);
    expect(next.name).toEqual(seeded.name);
    expect(next._birthDate).toBeUndefined();
    expect(next.telecom).toEqual([...seeded.telecom, { system: "email", value: "f@example.com" }]);
    expect(next.meta).toEqual({ versionId: "9" });
    expect(next.id).toBe("p3");
  });

  it("restores extra fields when asked (the linked cast's ABHA and link)", () => {
    const linked = { ...seeded, link: [{ other: { reference: "Patient/n" }, type: "seealso" }] };
    const { changed, next } = restorePatient({ ...seeded, id: "x" }, linked, ["link"]);
    expect(changed).toEqual(["link"]);
    expect(next.link).toEqual(linked.link);
  });
});

describe("the status line", () => {
  it("reads as one line", () => {
    expect(
      statusLine({
        date: "2026-12-03",
        ok: true,
        seededAt: "00:05",
        visits: 13,
        abhas: { judges: 7, judgesFree: 7, total: 10, ok: 10 },
      }),
    ).toBe("2026-12-03 seeded 00:05, 13 visits, ABHAs free 7/7, 10/10 free or seeded");
    expect(statusLine({ date: "2026-12-03", ok: false, error: "fetch failed" })).toBe(
      "2026-12-03 FAILED, error: fetch failed",
    );
  });
});
