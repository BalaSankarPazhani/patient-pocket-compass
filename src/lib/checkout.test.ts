import { describe, expect, it } from "vitest";

import {
  INVOICE_ENCOUNTER_URL,
  bookFollowUp,
  buildAppointmentsTransaction,
  buildCheckoutTransaction,
  buildInvoice,
  callList,
  checkPayment,
  collectedTotal,
  followUpRequest,
  followUpSlots,
  followUpsText,
  formatRupees,
  groupByPatient,
  supersede,
  dueText,
  isDeclined,
  lastCallText,
  recordCall,
  toBookList,
  windowText,
  followUpDuePatients,
} from "./checkout";
import type { FhirAppointment } from "./visits";

const proposed: FhirAppointment & { id: string } = {
  resourceType: "Appointment",
  id: "fu1",
  meta: { versionId: "1" },
  status: "proposed",
  appointmentType: { coding: [{ code: "FOLLOWUP" }] },
  reasonCode: [{ text: "BP review" }],
  description: "Follow-up in about 2 weeks",
  requestedPeriod: [{ start: "2026-12-04", end: "2026-12-08" }],
  supportingInformation: [{ reference: "Encounter/e1" }],
  participant: [
    { actor: { reference: "Patient/p1" }, required: "required", status: "needs-action" },
    { actor: { reference: "Practitioner/anu" }, required: "required", status: "needs-action" },
  ],
};
const clinic = {
  location: { reference: "Location/opd", display: "Swasthya Clinic OPD" },
  frontDesk: { reference: "Practitioner/sheikh", display: "Mr. Sheikh Rahman" },
  organization: { reference: "Organization/clinic", display: "Swasthya Clinic" },
};

describe("the follow-up request", () => {
  it("reads the window, reason and 'in about …' from the proposal", () => {
    expect(followUpRequest(proposed)).toEqual({
      start: "2026-12-04",
      end: "2026-12-08",
      reason: "BP review",
      when: "in about 2 weeks",
    });
    expect(windowText(followUpRequest(proposed)!)).toBe("Fri 4 Dec – Tue 8 Dec");
  });

  it("offers the window's days that haven't passed, each with the clinic's slots", () => {
    // 5 Dec 18:50 IST: the 4th is past, the 5th has 19:00–19:45 left.
    const now = new Date("2026-12-05T13:20:00Z");
    const days = followUpSlots(followUpRequest(proposed)!, now);
    expect(days.map((d) => d.date)).toEqual([
      "2026-12-05",
      "2026-12-06",
      "2026-12-07",
      "2026-12-08",
    ]);
    expect(days[0]!.times).toEqual(["19:00", "19:15", "19:30", "19:45"]);
    expect(days[1]!.times[0]).toBe("09:00");
    expect(days[1]!.times).toContain("12:45");
    expect(days[1]!.times).not.toContain("13:00");
  });

  it("offers the next 14 open days from today once the whole window has passed", () => {
    // Mon 23 Nov 2026, 10:00 IST; the clinic is closed on Sundays.
    const at = new Date("2026-11-23T04:30:00Z");
    const am = [{ start: "09:00", end: "13:00" }];
    const hours = { mon: am, tue: am, wed: am, thu: am, fri: am, sat: am, sun: [] };
    const days = followUpSlots({ start: "2026-11-14", end: "2026-11-18" }, at, hours);
    expect(days).toHaveLength(14);
    expect(days[0]).toMatchObject({ date: "2026-11-23" });
    expect(days[0]!.times[0]).toBe("10:15");
    expect(days.map((d) => d.date)).not.toContain("2026-11-29");
    expect(days.at(-1)!.date).toBe("2026-12-08");
  });

  it("skips the clinic's closed days, and widens a closed-days-only window to the next open day", () => {
    const both = [
      { start: "09:00", end: "13:00" },
      { start: "17:00", end: "20:00" },
    ];
    const hours = { mon: both, tue: both, wed: both, thu: both, fri: both, sat: both, sun: [] };
    const now = new Date("2026-12-01T09:00:00+05:30");
    // 4–8 Dec: Sunday the 6th is closed.
    expect(followUpSlots(followUpRequest(proposed)!, now, hours).map((d) => d.date)).toEqual([
      "2026-12-04",
      "2026-12-05",
      "2026-12-07",
      "2026-12-08",
    ]);
    // "Sunday" only → Monday the 7th.
    const sundayOnly = { start: "2026-12-06", end: "2026-12-06" };
    expect(followUpSlots(sundayOnly, now, hours).map((d) => d.date)).toEqual(["2026-12-07"]);
  });

  it("books it: booked, start/end, participants accepted, the OPD added, no token", () => {
    const booked = bookFollowUp(proposed, "2026-12-06", "10:15", clinic);
    expect(booked).toMatchObject({
      status: "booked",
      start: "2026-12-06T10:15:00+05:30",
      end: "2026-12-06T10:30:00+05:30",
      minutesDuration: 15,
    });
    expect(booked.participant?.map((p) => [p.actor?.reference, p.status])).toEqual([
      ["Patient/p1", "accepted"],
      ["Practitioner/anu", "accepted"],
      ["Location/opd", "accepted"],
    ]);
    expect(booked.identifier).toBeUndefined();
    expect(booked.requestedPeriod).toEqual(proposed.requestedPeriod);
  });
});

describe("payment", () => {
  const draft = { paid: true, fee: "300", method: "upi" as const };

  it("records nothing when off, or when not marked paid", () => {
    expect(checkPayment("off", draft)).toEqual({ payment: null, error: null });
    expect(checkPayment("amounts", { ...draft, paid: false })).toEqual({
      payment: null,
      error: null,
    });
  });

  it("records only 'paid' in Mark as paid mode, and the amount and method in amounts mode", () => {
    expect(checkPayment("paid-flag", draft).payment).toEqual({ amount: null, method: null });
    expect(checkPayment("amounts", draft).payment).toEqual({ amount: 300, method: "upi" });
    expect(checkPayment("amounts", { ...draft, fee: "" }).error).toMatch(/whole rupees/);
    expect(checkPayment("amounts", { ...draft, fee: "12.5" }).error).toMatch(/whole rupees/);
    expect(checkPayment("amounts", { ...draft, fee: "0" }).error).toMatch(/whole rupees/);
  });

  it("an amounts-mode Invoice: balanced, totalGross INR, method as a note, linked to the visit", () => {
    const invoice = buildInvoice({
      payment: { amount: 300, method: "upi" },
      patient: { reference: "Patient/p1", display: "P. Shruthi" },
      encounterId: "e1",
      clinic,
      now: new Date("2026-11-22T05:15:00Z"),
    });
    expect(invoice).toMatchObject({
      resourceType: "Invoice",
      status: "balanced",
      subject: { reference: "Patient/p1" },
      participant: [{ actor: { reference: "Practitioner/sheikh" } }],
      issuer: { reference: "Organization/clinic" },
      date: "2026-11-22T10:45:00+05:30",
      totalGross: { value: 300, currency: "INR" },
      note: [{ text: "Paid by UPI" }],
      extension: [{ url: INVOICE_ENCOUNTER_URL, valueReference: { reference: "Encounter/e1" } }],
    });
    expect(invoice["lineItem"]).toEqual([
      {
        sequence: 1,
        chargeItemCodeableConcept: { text: "Consultation" },
        priceComponent: [{ type: "base", amount: { value: 300, currency: "INR" } }],
      },
    ]);
  });

  it("a Mark-as-paid Invoice has no amount at all", () => {
    const invoice = buildInvoice({
      payment: { amount: null, method: null },
      patient: { reference: "Patient/p1" },
      encounterId: "e1",
      clinic,
      now: new Date(),
    });
    expect(invoice["totalGross"]).toBeUndefined();
    expect(JSON.stringify(invoice)).not.toContain("priceComponent");
    expect(invoice["note"]).toEqual([{ text: "Paid" }]);
  });

  it("sums the day's collected amounts", () => {
    expect(
      collectedTotal([
        { status: "balanced", totalGross: { value: 300, currency: "INR" } },
        { status: "balanced", totalGross: { value: 250 } },
        { status: "balanced" },
        { status: "cancelled", totalGross: { value: 999, currency: "INR" } },
      ]),
    ).toBe(550);
    expect(formatRupees(125000)).toBe("₹1,25,000");
  });
});

describe("the checkout transaction", () => {
  const visit: FhirAppointment & { id: string } = {
    resourceType: "Appointment",
    id: "a1",
    meta: { versionId: "3" },
    status: "arrived",
  };

  it("fulfils the visit's Appointment with If-Match; nothing else when nothing else was chosen", () => {
    const bundle = buildCheckoutTransaction({ appointment: visit });
    expect(bundle.type).toBe("transaction");
    expect(bundle.entry).toHaveLength(1);
    expect(bundle.entry[0]!.request).toEqual({
      method: "PUT",
      url: "Appointment/a1",
      ifMatch: 'W/"3"',
    });
    expect(bundle.entry[0]!.resource["status"]).toBe("fulfilled");
  });

  it("adds the booked follow-up (If-Match on the proposal) and the Invoice", () => {
    const booked = { ...bookFollowUp(proposed, "2026-12-06", "10:15", clinic), id: "fu1" };
    const bundle = buildCheckoutTransaction({
      appointment: visit,
      followUp: booked,
      invoice: { resourceType: "Invoice", status: "balanced" },
      uuid: () => "u1",
    });
    expect(
      bundle.entry.map((e) => `${e.request.method} ${e.request.url} ${e.request.ifMatch ?? ""}`),
    ).toEqual(['PUT Appointment/a1 W/"3"', 'PUT Appointment/fu1 W/"1"', "POST Invoice "]);
    expect(bundle.entry[2]!.fullUrl).toBe("urn:uuid:u1");
  });

  it("refuses to check out a visit that isn't arrived", () => {
    expect(() =>
      buildCheckoutTransaction({ appointment: { ...visit, status: "fulfilled" } }),
    ).toThrow();
  });
});

describe("toBookList", () => {
  const row = (id: string, start: string, end = start) => ({
    id,
    request: { start, end, reason: "Review", when: "in 2 weeks" },
  });
  const today = "2026-11-22";

  it("lists up to 14 days overdue and 14 days ahead, soonest first; older ones apart", () => {
    const { shown, older } = toBookList(
      [
        row("ahead-14", "2026-12-06", "2026-12-10"),
        row("ahead-15", "2026-12-07", "2026-12-11"),
        row("today", "2026-11-20", "2026-11-24"),
        row("overdue-14", "2026-11-04", "2026-11-08"),
        row("overdue-15", "2026-11-03", "2026-11-07"),
        row("overdue-40", "2026-10-09", "2026-10-13"),
      ],
      today,
    );
    expect(shown.map((r) => r.id)).toEqual(["overdue-14", "today", "ahead-14"]);
    expect(older.map((r) => r.id)).toEqual(["overdue-40", "overdue-15"]);
  });

  it("keeps those due more than 14 days ahead for Later, soonest first", () => {
    const { later } = toBookList(
      [row("ahead-40", "2026-12-31"), row("ahead-15", "2026-12-07"), row("today", "2026-11-22")],
      today,
    );
    expect(later.map((r) => r.id)).toEqual(["ahead-15", "ahead-40"]);
  });
});

describe("callList (the desk's follow-up calls)", () => {
  const row = (id: string, start: string, end = start) => ({
    id,
    request: { start, end, reason: "Review", when: "in 2 weeks" },
  });
  const today = "2026-11-23";

  it("puts the overdue first, oldest due first, then those due within 14 days, soonest first", () => {
    const { shown, older, later } = callList(
      [
        row("due-soon", "2026-11-25", "2026-11-29"),
        row("due-today", "2026-11-20", "2026-11-23"),
        row("overdue-5", "2026-11-14", "2026-11-18"),
        row("overdue-60", "2026-09-20", "2026-09-24"),
        row("overdue-61", "2026-09-19", "2026-09-23"),
        row("overdue-30", "2026-10-20", "2026-10-24"),
        row("ahead-14", "2026-12-07", "2026-12-11"),
        row("ahead-15", "2026-12-08", "2026-12-12"),
      ],
      today,
    );
    expect(shown.map((r) => r.id)).toEqual([
      "overdue-60",
      "overdue-30",
      "overdue-5",
      "due-today",
      "due-soon",
      "ahead-14",
    ]);
    expect(older.map((r) => r.id)).toEqual(["overdue-61"]);
    expect(later.map((r) => r.id)).toEqual(["ahead-15"]);
  });
});

describe("dueText", () => {
  const today = "2026-11-23";
  it("says 'was due by' once the window has ended", () => {
    expect(dueText({ start: "2026-11-14", end: "2026-11-18" }, today)).toBe("was due by 18 Nov");
  });
  it("gives the window before it ends, across months too", () => {
    expect(dueText({ start: "2026-11-25", end: "2026-11-29" }, today)).toBe("due 25–29 Nov");
    expect(dueText({ start: "2026-11-28", end: "2026-12-02" }, today)).toBe("due 28 Nov – 2 Dec");
    expect(dueText({ start: "2026-11-23", end: "2026-11-23" }, today)).toBe("due 23 Nov");
  });
});

describe("recording a follow-up call", () => {
  // 2:10 pm in the clinic (IST).
  const at = new Date("2026-11-23T08:40:00Z");

  it("adds a 'No answer' line to the comment and keeps the follow-up proposed", () => {
    const tried = recordCall(proposed, "no-answer", at);
    expect(tried.comment).toBe("23 Nov 2:10 pm · No answer · front desk");
    expect(tried.status).toBe("proposed");
    expect(tried.meta).toEqual(proposed.meta);
    expect(lastCallText(tried)).toBe("Tried 23 Nov, no answer");
    const again = recordCall(tried, "no-answer", new Date("2026-11-25T05:00:00Z"));
    expect(again.comment!.split("\n")).toHaveLength(2);
    expect(lastCallText(again)).toBe("Tried 25 Nov, no answer");
  });

  it("cancels a declined follow-up with the reason", () => {
    const declined = recordCall(proposed, "declined", at);
    expect(declined).toMatchObject({
      status: "cancelled",
      cancelationReason: { text: "Patient declined follow-up" },
      comment: "23 Nov 2:10 pm · Declined · front desk",
    });
    expect(isDeclined(declined)).toBe(true);
    expect(isDeclined({ status: "cancelled" })).toBe(false);
    expect(lastCallText(declined)).toBeNull();
  });

  it("refuses a follow-up that is no longer proposed", () => {
    expect(() => recordCall({ ...proposed, status: "booked" }, "no-answer", at)).toThrow();
  });

  it("has no last attempt without a call line", () => {
    expect(lastCallText(proposed)).toBeNull();
    expect(lastCallText({ ...proposed, comment: "Bring old reports" })).toBeNull();
  });
});

describe("one call-list row per patient (spec 10a)", () => {
  const fu = (id: string, patient: string, created: string, start: string, reason = "Review") => ({
    a: {
      ...proposed,
      id,
      created,
      participant: [{ actor: { reference: `Patient/${patient}` } }],
    } as FhirAppointment & { id: string },
    request: { start, end: start, reason, when: "in 2 weeks" },
  });
  const key = (r: { a: FhirAppointment }) => r.a.participant![0]!.actor!.reference!;

  it("leads with the newest request and keeps the older ones, newest first", () => {
    const groups = groupByPatient(
      [
        fu("old", "marie", "2026-09-26T10:00:00+05:30", "2026-10-03", "BP review"),
        fu("solo", "ravi", "2026-11-01T10:00:00+05:30", "2026-11-15"),
        fu("new", "marie", "2026-10-09T10:00:00+05:30", "2026-10-16", "Sugar review"),
        fu("mid", "marie", "2026-10-01T10:00:00+05:30", "2026-10-08", "BP review"),
      ],
      key,
    );
    expect(groups.map((g) => [g.a.id, g.older.map((o) => o.a.id)])).toEqual([
      ["new", ["mid", "old"]],
      ["solo", []],
    ]);
    const marie = groups[0]!;
    expect(followUpsText([marie.request, ...marie.older.map((o) => o.request)])).toBe(
      "3 follow-ups: Sugar review, BP review",
    );
    expect(followUpsText([groups[1]!.request])).toBe("Review");
  });

  it("breaks a created tie by the later window", () => {
    const same = "2026-10-01T10:00:00+05:30";
    const [g] = groupByPatient(
      [fu("a", "p", same, "2026-10-08"), fu("b", "p", same, "2026-10-20")],
      key,
    );
    expect(g!.a.id).toBe("b");
  });

  it("supersedes an older follow-up as cancelled with the reason, and refuses a booked one", () => {
    const s = supersede(proposed);
    expect(s).toMatchObject({
      status: "cancelled",
      cancelationReason: { text: "Superseded by a later follow-up" },
    });
    expect(s.meta).toEqual(proposed.meta);
    expect(isDeclined(s)).toBe(false);
    expect(() => supersede({ ...proposed, status: "booked" })).toThrow();
  });

  it("saves several follow-ups in one transaction, each PUT with its version", () => {
    const bundle = buildAppointmentsTransaction([
      proposed,
      { ...proposed, id: "fu2", meta: { versionId: "4" } },
    ]);
    expect(bundle.type).toBe("transaction");
    expect(bundle.entry.map((e) => e.request)).toEqual([
      { method: "PUT", url: "Appointment/fu1", ifMatch: 'W/"1"' },
      { method: "PUT", url: "Appointment/fu2", ifMatch: 'W/"4"' },
    ]);
  });
});

describe("follow-up due on the register (spec 12 A6)", () => {
  const fu = (id: string, patient: string, start: string, end: string) =>
    ({
      resourceType: "Appointment",
      id,
      status: "proposed",
      requestedPeriod: [{ start, end }],
      supportingInformation: [{ reference: "Encounter/e1" }],
      participant: [{ actor: { reference: `Patient/${patient}` } }],
    }) as never;
  it("marks the patients the Follow-up calls list shows, from its own data", () => {
    const due = followUpDuePatients(
      [
        fu("a", "p-overdue", "2026-11-10", "2026-11-20"),
        fu("b", "p-soon", "2026-11-30", "2026-12-05"),
        fu("c", "p-later", "2027-03-01", "2027-03-10"),
      ],
      "2026-11-27",
    );
    expect([...due].sort()).toEqual(["p-overdue", "p-soon"]);
  });
});
