import { describe, expect, it } from "vitest";

import {
  IllegalTransitionError,
  RECALL_URL,
  TOKEN_SYSTEM,
  isRecallDue,
  recallMinutes,
  recallOf,
  sendOutEncounter,
  sendOutReasonText,
  buildAppointment,
  buildCheckInEncounter,
  canCheckIn,
  canMarkNoShow,
  groupByLane,
  minutesInStage,
  stageSince,
  nextToCall,
  nextToken,
  patientVisitToday,
  queueStats,
  sortQueue,
  toVisits,
  tokenNumber,
  transitionAppointment,
  transitionEncounter,
  waitingMinutes,
  type ClinicRefs,
  type EncounterStatus,
  type FhirAppointment,
  type FhirEncounter,
  visitRecordMissing,
  pollsPatientPage,
} from "./visits";

const clinic: ClinicRefs = {
  doctor: { reference: "Practitioner/anu", display: "Dr. Anu Darshini" },
  frontDesk: { reference: "Practitioner/sheikh", display: "Mr. Sheikh Rahman" },
  location: { reference: "Location/opd", display: "Swasthya Clinic OPD" },
  organization: { reference: "Organization/clinic", display: "Swasthya Clinic" },
};
const at = (hhmm: string) => new Date(`2026-11-19T${hhmm}:00+05:30`);

function appt(id: string, n: number, extra: Partial<FhirAppointment> = {}): FhirAppointment {
  return {
    resourceType: "Appointment",
    id,
    status: "booked",
    identifier: [{ system: TOKEN_SYSTEM, value: `2026-11-19/${n}` }],
    start: "2026-11-19T09:00:00+05:30",
    participant: [{ actor: { reference: `Patient/p-${id}` }, status: "accepted" }],
    ...extra,
  };
}

/** An Encounter that went through `steps` ([status, HH:MM] in order) for appointment `id`. */
function enc(id: string, steps: [EncounterStatus, string][]): FhirEncounter {
  let e = buildCheckInEncounter(appt(id, 0), clinic, at(steps[0]![1]));
  e = { ...e, id: `e-${id}` };
  for (const [status, hhmm] of steps.slice(1)) e = transitionEncounter(e, status, at(hhmm));
  return e;
}

describe("tokens", () => {
  it("takes 1 + the highest token used that day, ignoring other days and other systems", () => {
    const list = [
      appt("a", 3),
      appt("b", 7),
      { ...appt("c", 99), identifier: [{ system: TOKEN_SYSTEM, value: "2026-11-18/99" }] },
      { ...appt("d", 50), identifier: [{ system: "other", value: "2026-11-19/50" }] },
    ];
    expect(nextToken("2026-11-19", list)).toBe(8);
    expect(nextToken("2026-11-20", list)).toBe(1);
    expect(tokenNumber(appt("x", 12))).toBe(12);
  });
});

describe("booking", () => {
  const base = {
    patient: { reference: "Patient/p1", display: "Asha" },
    reason: "  Fever for 3 days ",
    token: "2026-11-19/4",
    now: at("10:02"),
  };

  it("books a walk-in as arrived, starting now, 15 minutes, WALKIN", () => {
    const a = buildAppointment({ ...base, type: "walk-in", start: at("10:02") }, clinic);
    expect(a.status).toBe("arrived");
    expect(a.appointmentType?.coding?.[0]?.code).toBe("WALKIN");
    expect(a.start).toBe("2026-11-19T10:02:00+05:30");
    expect(a.end).toBe("2026-11-19T10:17:00+05:30");
    expect(a.reasonCode).toEqual([{ text: "Fever for 3 days" }]);
    expect(a.identifier).toEqual([{ system: TOKEN_SYSTEM, value: "2026-11-19/4" }]);
    expect(a.participant?.map((p) => p.actor?.reference)).toEqual([
      "Patient/p1",
      "Practitioner/anu",
      "Location/opd",
    ]);
  });

  it("books a later slot as booked, ROUTINE", () => {
    const a = buildAppointment({ ...base, type: "routine", start: at("17:30") }, clinic);
    expect(a.status).toBe("booked");
    expect(a.appointmentType?.coding?.[0]?.code).toBe("ROUTINE");
  });

  it("requires a reason of at most 200 characters", () => {
    const start = at("10:02");
    expect(() =>
      buildAppointment({ ...base, type: "walk-in", start, reason: " " }, clinic),
    ).toThrow();
    expect(() =>
      buildAppointment({ ...base, type: "walk-in", start, reason: "x".repeat(201) }, clinic),
    ).toThrow();
  });
});

describe("check-in", () => {
  it("creates an arrived ambulatory Encounter linked to the appointment", () => {
    const e = buildCheckInEncounter(appt("a1", 1), clinic, at("09:05"));
    expect(e.status).toBe("arrived");
    expect(e.class?.code).toBe("AMB");
    expect(e.subject).toEqual({ reference: "Patient/p-a1" });
    expect(e.appointment).toEqual([{ reference: "Appointment/a1" }]);
    expect(e.participant).toEqual([{ individual: clinic.doctor }]);
    expect(e.serviceProvider).toEqual(clinic.organization);
    expect(e.location).toEqual([{ location: clinic.location }]);
    expect(e.period).toEqual({ start: "2026-11-19T09:05:00+05:30" });
    expect(e.statusHistory).toEqual([
      { status: "arrived", period: { start: "2026-11-19T09:05:00+05:30" } },
    ]);
  });

  it("moves the appointment booked → arrived", () => {
    expect(transitionAppointment(appt("a", 1), "arrived").status).toBe("arrived");
  });
});

describe("encounter transitions", () => {
  it("appends to statusHistory and closes the previous entry", () => {
    const e = enc("a", [
      ["arrived", "09:05"],
      ["triaged", "09:12"],
    ]);
    expect(e.status).toBe("triaged");
    expect(e.statusHistory).toEqual([
      {
        status: "arrived",
        period: { start: "2026-11-19T09:05:00+05:30", end: "2026-11-19T09:12:00+05:30" },
      },
      { status: "triaged", period: { start: "2026-11-19T09:12:00+05:30" } },
    ]);
    expect(e.period?.end).toBeUndefined();
  });

  it("sets period.end on finish and keeps period.start", () => {
    const e = enc("a", [
      ["arrived", "09:05"],
      ["triaged", "09:12"],
      ["in-progress", "09:30"],
      ["finished", "09:41"],
    ]);
    expect(e.status).toBe("finished");
    expect(e.period).toEqual({
      start: "2026-11-19T09:05:00+05:30",
      end: "2026-11-19T09:41:00+05:30",
    });
    expect(e.statusHistory?.map((h) => h.status)).toEqual([
      "arrived",
      "triaged",
      "in-progress",
      "finished",
    ]);
    expect(e.statusHistory?.[2]?.period.end).toBe("2026-11-19T09:41:00+05:30");
  });

  it("lets the doctor call in straight from arrived", () => {
    const e = enc("a", [
      ["arrived", "09:05"],
      ["in-progress", "09:10"],
    ]);
    expect(e.status).toBe("in-progress");
  });

  it("does not modify the encounter it was given", () => {
    const before = enc("a", [["arrived", "09:05"]]);
    const snapshot = JSON.stringify(before);
    transitionEncounter(before, "triaged", at("09:06"));
    expect(JSON.stringify(before)).toBe(snapshot);
  });

  it("starts a history for an encounter that has none", () => {
    const bare: FhirEncounter = {
      resourceType: "Encounter",
      status: "arrived",
      period: { start: "2026-11-19T09:00:00+05:30" },
    };
    const e = transitionEncounter(bare, "triaged", at("09:20"));
    expect(e.statusHistory?.[0]).toEqual({
      status: "arrived",
      period: { start: "2026-11-19T09:00:00+05:30", end: "2026-11-19T09:20:00+05:30" },
    });
  });

  it("throws on illegal transitions", () => {
    const finished = enc("a", [
      ["arrived", "09:05"],
      ["in-progress", "09:10"],
      ["finished", "09:20"],
    ]);
    expect(() => transitionEncounter(finished, "in-progress", at("09:30"))).toThrow(
      IllegalTransitionError,
    );
    const arrived = enc("b", [["arrived", "09:05"]]);
    expect(() => transitionEncounter(arrived, "finished", at("09:30"))).toThrow(
      IllegalTransitionError,
    );
    expect(() => transitionAppointment(appt("c", 1, { status: "fulfilled" }), "arrived")).toThrow(
      IllegalTransitionError,
    );
    expect(() => transitionAppointment(appt("d", 1, { status: "noshow" }), "cancelled")).toThrow(
      IllegalTransitionError,
    );
  });
});

describe("the queue", () => {
  const appointments = [
    appt("done", 1, { status: "fulfilled" }),
    appt("doc", 2, { status: "arrived" }),
    appt("ready1", 3, { status: "arrived" }),
    appt("ready2", 4, { status: "arrived" }),
    appt("desk", 5, { status: "arrived" }),
    appt("later", 6, { start: "2026-11-19T17:30:00+05:30" }),
    appt("soon", 7, { start: "2026-11-19T11:00:00+05:30" }),
    appt("noshow", 8, { status: "noshow" }),
  ];
  const encounters = [
    enc("done", [
      ["arrived", "09:00"],
      ["triaged", "09:05"],
      ["in-progress", "09:20"],
      ["finished", "09:31"],
    ]),
    enc("doc", [
      ["arrived", "09:10"],
      ["triaged", "09:15"],
      ["in-progress", "09:40"],
    ]),
    enc("ready1", [
      ["arrived", "09:30"],
      ["triaged", "09:35"],
    ]),
    enc("ready2", [
      ["arrived", "09:20"],
      ["triaged", "09:45"],
    ]),
    enc("desk", [["arrived", "09:50"]]),
  ];
  const visits = toVisits({ appointments, encounters, patients: [] });
  const now = at("10:00");

  it("orders with doctor → ready (by arrival) → front desk → booked (by time) → done → no-show", () => {
    expect(sortQueue(visits).map((v) => v.id)).toEqual([
      "doc",
      "ready2",
      "ready1",
      "desk",
      "soon",
      "later",
      "done",
      "noshow",
    ]);
  });

  it("counts the four tiles from encounters", () => {
    expect(queueStats(visits, now)).toEqual({
      done: 1,
      checkout: 0,
      frontDesk: 1,
      withDoctor: 1,
      waiting: 3,
      sentOut: 0,
      // Called in: done waited 20 min, doc waited 30 min.
      averageWait: 25,
      // ready2 arrived 09:20.
      longestWait: 40,
    });
  });

  it("shows no wait figures on an empty day", () => {
    expect(queueStats([], now)).toMatchObject({ averageWait: null, longestWait: null, waiting: 0 });
  });

  it("calls the longest-waiting ready patient next, else the longest arrived", () => {
    expect(nextToCall(visits)?.id).toBe("ready2");
    const noneReady = visits.filter((v) => v.stage !== "ready");
    expect(nextToCall(noneReady)?.id).toBe("desk");
    expect(nextToCall(visits.filter((v) => v.stage === "done"))).toBeNull();
  });

  it("gives live waiting minutes only to patients still waiting", () => {
    const byId = new Map(visits.map((v) => [v.id, v]));
    expect(waitingMinutes(byId.get("desk")!, now)).toBe(10);
    expect(waitingMinutes(byId.get("doc")!, now)).toBeNull();
  });

  it("allows no-show only after a booked start time, check-in only on the day", () => {
    const byId = new Map(visits.map((v) => [v.id, v]));
    expect(canMarkNoShow(byId.get("later")!, now)).toBe(false);
    expect(canMarkNoShow(byId.get("later")!, at("17:31"))).toBe(true);
    expect(canMarkNoShow(byId.get("desk")!, now)).toBe(false);
    expect(canCheckIn(byId.get("later")!, now)).toBe(true);
    expect(canCheckIn(byId.get("later")!, new Date("2026-11-18T10:00:00+05:30"))).toBe(false);
    expect(canCheckIn(byId.get("desk")!, now)).toBe(false);
  });

  it("treats an arrived appointment whose Encounter is missing as front desk, re-check-in-able", () => {
    const [v] = toVisits({
      appointments: [appt("orphan", 9, { status: "arrived" })],
      encounters: [],
      patients: [],
    });
    expect(v?.stage).toBe("front-desk");
    expect(canCheckIn(v!, now)).toBe(true);
    expect(visitRecordMissing(v!)).toBe(true);
  });

  it("flags only arrived appointments without an Encounter as missing their visit record", () => {
    const visits = toVisits({
      appointments: [
        appt("booked", 1),
        appt("arrived", 2, { status: "arrived" }),
        appt("checked-in", 3, { status: "checked-in" }),
        appt("ok", 4, { status: "arrived" }),
        appt("noshow", 5, { status: "noshow" }),
        appt("done", 6, { status: "fulfilled" }),
      ],
      encounters: [enc("ok", [["arrived", "09:05"]])],
      patients: [],
    });
    const missing = visits.filter(visitRecordMissing).map((v) => v.id);
    expect(missing.sort()).toEqual(["arrived", "checked-in"]);
    // Still in Waiting for vitals, so it is seen, not hidden.
    const lanes = groupByLane(visits, now);
    expect(lanes["front-desk"].map((v) => v.id).sort()).toEqual(["arrived", "checked-in", "ok"]);
  });

  it("joins patients by reference", () => {
    const [v] = toVisits({
      appointments: [appt("a", 1)],
      encounters: [],
      patients: [{ resourceType: "Patient", id: "p-a", name: [{ given: ["Asha"] }] }],
    });
    expect(v?.patient?.name?.[0]?.given).toEqual(["Asha"]);
    expect(v?.patientId).toBe("p-a");
  });
});

describe("the patient's visit today", () => {
  const same = {
    participant: [{ actor: { reference: "Patient/p1" }, status: "accepted" as const }],
  };
  const visits = toVisits({
    appointments: [
      appt("earlier", 1, { status: "fulfilled", ...same }),
      appt("now", 2, { status: "arrived", ...same }),
      appt("booked", 3, same),
      appt("other", 4, { status: "arrived" }),
    ],
    encounters: [
      enc("earlier", [
        ["arrived", "09:00"],
        ["in-progress", "09:10"],
        ["finished", "09:20"],
      ]),
      enc("now", [
        ["arrived", "10:00"],
        ["triaged", "10:05"],
      ]),
      enc("other", [["arrived", "10:00"]]),
    ],
    patients: [],
  });

  it("picks the open visit over a finished one, and ignores visits without an Encounter", () => {
    expect(patientVisitToday(visits, "p1")?.id).toBe("now");
    expect(patientVisitToday(visits, "p1", "earlier")?.id).toBe("earlier");
    expect(patientVisitToday(visits, "p1", "booked")?.id).toBe("now");
    expect(patientVisitToday(visits, "nobody")).toBeNull();
  });
});

describe("checkout (spec 05)", () => {
  const finishedSteps: [EncounterStatus, string][] = [
    ["arrived", "09:00"],
    ["in-progress", "09:20"],
    ["finished", "09:35"],
  ];
  const followUp = (status: FhirAppointment["status"], encId = "e-co"): FhirAppointment => ({
    resourceType: "Appointment",
    id: `fu-${status}`,
    status,
    appointmentType: { coding: [{ code: "FOLLOWUP" }] },
    requestedPeriod: [{ start: "2026-12-01", end: "2026-12-05" }],
    supportingInformation: [{ reference: `Encounter/${encId}` }],
    participant: [{ actor: { reference: "Patient/p-co" }, status: "needs-action" }],
  });

  it("a finished visit waits at Checkout until its Appointment is fulfilled", () => {
    const encounters = [enc("co", finishedSteps), enc("done", finishedSteps)];
    const visits = toVisits({
      appointments: [
        appt("co", 1, { status: "arrived" }),
        appt("done", 2, { status: "fulfilled" }),
      ],
      encounters,
      patients: [],
    });
    expect(visits.map((v) => v.stage)).toEqual(["checkout", "done"]);
    expect(queueStats(visits, at("10:00"))).toMatchObject({ done: 1, checkout: 1, waiting: 0 });
    expect(patientVisitToday(visits, "p-co")?.id).toBe("co");
  });

  it("labels the desk stage 'Waiting for vitals'", async () => {
    const { STAGE_LABELS } = await import("./visits");
    expect(STAGE_LABELS["front-desk"]).toBe("Waiting for vitals");
    expect(STAGE_LABELS.checkout).toBe("Checkout");
  });

  it("queues Checkout after the waiting patients and before booked ones", () => {
    const visits = toVisits({
      appointments: [
        appt("bk", 3, { status: "booked", start: "2026-11-19T11:00:00+05:30" }),
        appt("co", 1, { status: "arrived" }),
        appt("desk", 2, { status: "arrived" }),
      ],
      encounters: [enc("co", finishedSteps), enc("desk", [["arrived", "09:40"]])],
      patients: [],
    });
    expect(sortQueue(visits).map((v) => v.stage)).toEqual(["front-desk", "checkout", "booked"]);
  });

  it("links the doctor's follow-up to its visit, from the include or the day itself", () => {
    const visits = toVisits({
      appointments: [appt("co", 1, { status: "arrived" })],
      encounters: [enc("co", finishedSteps)],
      patients: [],
      followUps: [followUp("proposed")],
    });
    expect(visits).toHaveLength(1);
    expect(visits[0]!.followUp?.id).toBe("fu-proposed");
    const cancelled = toVisits({
      appointments: [appt("co", 1, { status: "arrived" })],
      encounters: [enc("co", finishedSteps)],
      patients: [],
      followUps: [followUp("cancelled")],
    });
    expect(cancelled[0]!.followUp).toBeNull();
  });

  it("allows proposed → booked, arrived → fulfilled, and nothing back", () => {
    expect(transitionAppointment(followUp("proposed"), "booked").status).toBe("booked");
    expect(transitionAppointment(appt("x", 1, { status: "arrived" }), "fulfilled").status).toBe(
      "fulfilled",
    );
    expect(() => transitionAppointment(followUp("proposed"), "arrived")).toThrow(
      IllegalTransitionError,
    );
  });
});

describe("send out and recall (spec 06 E)", () => {
  const withDoctor = () =>
    enc("s", [
      ["arrived", "09:00"],
      ["triaged", "09:10"],
      ["in-progress", "09:30"],
    ]);
  const out = sendOutEncounter(
    withDoctor(),
    { reason: "Nebulisation", note: "", minutes: 15 },
    at("09:40"),
  );

  it("goes onleave with history and the recall extension", () => {
    expect(out.status).toBe("onleave");
    expect(out.statusHistory?.map((h) => h.status)).toEqual([
      "arrived",
      "triaged",
      "in-progress",
      "onleave",
    ]);
    expect(out["extension"]).toEqual([
      {
        url: RECALL_URL,
        extension: [
          { url: "recall-at", valueDateTime: "2026-11-19T09:55:00+05:30" },
          { url: "recall-reason", valueString: "Nebulisation" },
        ],
      },
    ]);
    expect(recallOf(out)).toEqual({ at: at("09:55"), reason: "Nebulisation" });
  });

  it("only a patient with the doctor can be sent out; call in brings them back without the recall", () => {
    expect(() =>
      sendOutEncounter(
        enc("x", [["arrived", "09:00"]]),
        { reason: "Test", note: "", minutes: 10 },
        at("09:05"),
      ),
    ).toThrow(IllegalTransitionError);
    expect(() => transitionEncounter(out, "finished", at("10:00"))).toThrow(IllegalTransitionError);
    const back = transitionEncounter(out, "in-progress", at("09:56"));
    expect(back.status).toBe("in-progress");
    expect(back["extension"]).toBeUndefined();
    expect(back.statusHistory?.map((h) => h.status)).toEqual([
      "arrived",
      "triaged",
      "in-progress",
      "onleave",
      "in-progress",
    ]);
    // Other extensions stay.
    const other = { url: "https://example.org/x", valueString: "keep" };
    const tagged = sendOutEncounter(
      { ...withDoctor(), extension: [other] },
      { reason: "Test", note: "", minutes: 10 },
      at("09:40"),
    );
    expect(transitionEncounter(tagged, "in-progress", at("09:50"))["extension"]).toEqual([other]);
  });

  it("words the reason", () => {
    expect(sendOutReasonText({ reason: "Test", note: " NS1 rapid " })).toBe("Test: NS1 rapid");
    expect(sendOutReasonText({ reason: "Other", note: "ECG next door" })).toBe("ECG next door");
    expect(sendOutReasonText({ reason: "Other", note: "" })).toBe("Other");
    expect(sendOutReasonText({ reason: "Dilation drops", note: "" })).toBe("Dilation drops");
  });

  const day = () => {
    const appointments = ["out", "ready", "doc"].map((id, i) =>
      appt(id, i + 1, { status: "arrived" }),
    );
    const encounters = [
      { ...out, id: "e-out", appointment: [{ reference: "Appointment/out" }] },
      enc("ready", [
        ["arrived", "09:20"],
        ["triaged", "09:25"],
      ]),
      enc("doc", [
        ["arrived", "09:05"],
        ["in-progress", "09:41"],
      ]),
    ];
    return toVisits({ appointments, encounters, patients: [] });
  };

  it("reads the stage, recall time and reason", () => {
    const v = day().find((x) => x.id === "out")!;
    expect(v.stage).toBe("sent-out");
    expect(v.recallAt).toEqual(at("09:55"));
    expect(v.recallReason).toBe("Nebulisation");
    expect(recallMinutes(v, at("09:43"))).toBe(12);
    expect(isRecallDue(v, at("09:54"))).toBe(false);
    expect(isRecallDue(v, at("09:55"))).toBe(true);
    expect(recallMinutes(v, at("10:05"))).toBe(0);
  });

  it("sorts a due recall to the top of Ready for doctor, and Call next prefers it", () => {
    const visits = day();
    const order = (now: Date) => sortQueue(visits, now).map((v) => v.id);
    expect(order(at("09:45"))).toEqual(["doc", "ready", "out"]);
    expect(order(at("09:56"))).toEqual(["doc", "out", "ready"]);
    expect(nextToCall(visits, at("09:45"))?.id).toBe("ready");
    expect(nextToCall(visits, at("09:56"))?.id).toBe("out");
  });

  it("counts sent-out patients as waiting; average wait stays arrival to first call-in", () => {
    const stats = queueStats(day(), at("09:45"));
    expect(stats).toMatchObject({ waiting: 2, sentOut: 1, withDoctor: 1 });
    // out: 09:00 → 09:30 (30), doc: 09:05 → 09:41 (36).
    expect(stats.averageWait).toBe(33);
  });

  it("is the patient's visit today", () => {
    expect(patientVisitToday(day(), "p-out")?.id).toBe("out");
  });
});

describe("swimlanes (spec 07 A)", () => {
  const out = sendOutEncounter(
    enc("out", [
      ["arrived", "09:00"],
      ["triaged", "09:10"],
      ["in-progress", "09:30"],
    ]),
    { reason: "Nebulisation", note: "", minutes: 15 },
    at("09:40"),
  );
  const appointments = [
    appt("done", 1, { status: "fulfilled" }),
    appt("pay", 2, { status: "arrived" }),
    appt("doc", 3, { status: "arrived" }),
    appt("ready1", 4, { status: "arrived" }),
    appt("ready2", 5, { status: "arrived" }),
    appt("desk", 6, { status: "arrived" }),
    appt("later", 7, { start: "2026-11-19T17:30:00+05:30" }),
    appt("soon", 8, { start: "2026-11-19T11:00:00+05:30" }),
    appt("out", 9, { status: "arrived" }),
    appt("noshow", 10, { status: "noshow" }),
    appt("gone", 11, { status: "cancelled" }),
  ];
  const encounters = [
    enc("done", [
      ["arrived", "09:00"],
      ["in-progress", "09:20"],
      ["finished", "09:31"],
    ]),
    enc("pay", [
      ["arrived", "09:02"],
      ["in-progress", "09:32"],
      ["finished", "09:44"],
    ]),
    enc("doc", [
      ["arrived", "09:10"],
      ["triaged", "09:15"],
      ["in-progress", "09:46"],
    ]),
    enc("ready1", [
      ["arrived", "09:30"],
      ["triaged", "09:35"],
    ]),
    enc("ready2", [
      ["arrived", "09:20"],
      ["triaged", "09:45"],
    ]),
    enc("desk", [["arrived", "09:50"]]),
    { ...out, id: "e-out", appointment: [{ reference: "Appointment/out" }] },
  ];
  const visits = toVisits({ appointments, encounters, patients: [] });
  const ids = (lanes: Record<string, { id: string }[]>) =>
    Object.fromEntries(Object.entries(lanes).map(([k, v]) => [k, v.map((x) => x.id)]));

  it("puts each visit in its stage's lane, in queue order, and leaves out no-show and cancelled", () => {
    expect(ids(groupByLane(visits, at("09:50")))).toEqual({
      booked: ["soon", "later"],
      "front-desk": ["desk"],
      ready: ["ready2", "ready1"],
      "with-doctor": ["doc"],
      "sent-out": ["out"],
      checkout: ["pay"],
      done: ["done"],
    });
  });

  it("moves a due recall to the top of Ready for doctor", () => {
    const lanes = groupByLane(visits, at("09:56"));
    expect(lanes.ready.map((v) => v.id)).toEqual(["out", "ready2", "ready1"]);
    expect(lanes["sent-out"]).toEqual([]);
  });

  it("is a view: the same visits, none lost or doubled", () => {
    const lanes = groupByLane(visits, at("09:50"));
    const all = Object.values(lanes).flat();
    expect(all).toHaveLength(visits.length - 2);
    expect(new Set(all.map((v) => v.id)).size).toBe(all.length);
    expect(Object.keys(lanes)).toEqual([
      "booked",
      "front-desk",
      "ready",
      "with-doctor",
      "sent-out",
      "checkout",
      "done",
    ]);
  });

  it("times each card from when it entered its current stage", () => {
    const byId = new Map(visits.map((v) => [v.id, v]));
    const now = at("10:00");
    expect(minutesInStage(byId.get("desk")!, now)).toBe(10);
    // Ready since triaged at 09:45, not since arrival.
    expect(minutesInStage(byId.get("ready2")!, now)).toBe(15);
    expect(minutesInStage(byId.get("doc")!, now)).toBe(14);
    expect(minutesInStage(byId.get("out")!, now)).toBe(20);
    expect(minutesInStage(byId.get("pay")!, now)).toBe(16);
    expect(minutesInStage(byId.get("soon")!, now)).toBeNull();
    expect(minutesInStage(byId.get("done")!, now)).toBeNull();
    // An Encounter without history counts from arrival.
    const bare = {
      ...byId.get("desk")!,
      encounter: { ...byId.get("desk")!.encounter!, statusHistory: [] },
    };
    expect(stageSince(bare)).toEqual(at("09:50"));
  });
});

describe("the patient page polls only while the other role will move the visit (spec 12 B1)", () => {
  it("polls for waiting, ready, with the doctor, sent out and checkout; not otherwise", () => {
    for (const stage of ["front-desk", "ready", "with-doctor", "sent-out", "checkout"] as const) {
      expect(pollsPatientPage({ stage }), stage).toBe(true);
    }
    for (const stage of ["booked", "done", "no-show", "cancelled"] as const) {
      expect(pollsPatientPage({ stage }), stage).toBe(false);
    }
    expect(pollsPatientPage(null)).toBe(false);
  });
});
