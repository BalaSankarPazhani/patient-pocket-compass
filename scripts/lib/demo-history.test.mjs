import { describe as group, expect, it } from "vitest";

import {
  HISTORY_TAG,
  chunkUnits,
  clinicDays,
  deleteOrder,
  hasHistoryTag,
  historyEntries,
  planHistory,
  planHistoryClear,
  sessionsByWeekday,
  weekdayOf,
} from "./demo-history.mjs";
import { demoMobile } from "./demo-cast.mjs";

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
const sessions = sessionsByWeekday(HOURS);
const TODAY = "2026-11-21";
const plan = planHistory({ today: TODAY, sessions });
const refs = {
  clinic: {
    doctor: { reference: "Practitioner/doc" },
    location: { reference: "Location/opd" },
    organization: { reference: "Organization/org" },
  },
  frontDesk: { reference: "Practitioner/desk" },
  fee: 250,
  tokenOffset: { "2026-11-20": 13 },
};
const { patientUnits, visitUnits } = historyEntries(plan, refs);
const built = [...patientUnits, ...visitUnits]
  .flat()
  .map((e) => ({ key: e.key, r: e.build((k) => ({ reference: `urn:uuid:${k}` })) }));
const minutes = (iso) => Number(iso.slice(11, 13)) * 60 + Number(iso.slice(14, 16));

group("demo mobiles", () => {
  it("gives about half the generated patients a 5-series mobile, from the MRN", () => {
    const patients = built.filter(({ r }) => r.resourceType === "Patient").map(({ r }) => r);
    const mobiles = patients.flatMap((p) =>
      (p.telecom ?? []).filter((t) => t.system === "phone" && t.use === "mobile"),
    );
    expect(mobiles.length / patients.length).toBeGreaterThan(0.4);
    expect(mobiles.length / patients.length).toBeLessThan(0.6);
    for (const p of patients) {
      const mobile = p.telecom?.find((t) => t.use === "mobile")?.value;
      if (mobile) expect(mobile).toBe(`+91500000${p.identifier[0].value.slice(4)}`);
    }
    expect(demoMobile("SWC-0412")).toBe("+915000000412");
    expect(demoMobile("not-an-mrn")).toBeNull();
  });
});

group("clinicDays", () => {
  it("is the 60 open days before today: no Sundays, no today, no future", () => {
    const days = clinicDays(TODAY, sessions);
    expect(days).toHaveLength(60);
    expect(days.at(-1)).toBe("2026-11-20");
    expect(days.every((d) => d < TODAY && weekdayOf(d) !== "sun")).toBe(true);
  });
});

group("planHistory", () => {
  it("is reproducible for the same day and seed", () => {
    const again = planHistory({ today: TODAY, sessions });
    expect(again.visits.length).toBe(plan.visits.length);
    expect(again.patients.map((p) => p.text)).toEqual(plan.patients.map((p) => p.text));
  });

  it("keeps 20–40 visits a day, busiest on Mondays", () => {
    const perDay = new Map();
    for (const v of plan.visits.filter((x) => x.status === "fulfilled")) {
      perDay.set(v.date, (perDay.get(v.date) ?? 0) + 1);
    }
    expect(Math.min(...perDay.values())).toBeGreaterThanOrEqual(20);
    expect(Math.max(...perDay.values())).toBeLessThanOrEqual(40);
    const avg = (wd) => {
      const xs = [...perDay].filter(([d]) => weekdayOf(d) === wd).map(([, n]) => n);
      return xs.reduce((a, b) => a + b, 0) / xs.length;
    };
    for (const wd of ["tue", "wed", "thu", "fri", "sat"])
      expect(avg("mon")).toBeGreaterThan(avg(wd));
  });

  it("times every visit within opening hours: waits 5–60 min, consults 4–15 min", () => {
    for (const v of plan.visits.filter((x) => x.status === "fulfilled")) {
      expect(v.calledIn - v.arrived).toBeGreaterThanOrEqual(5);
      expect(v.calledIn - v.arrived).toBeLessThanOrEqual(60);
      expect(v.finished - v.calledIn).toBeGreaterThanOrEqual(4);
      expect(v.finished - v.calledIn).toBeLessThanOrEqual(15);
      expect(v.triaged).toBeGreaterThan(v.arrived);
      expect(v.calledIn).toBeGreaterThan(v.triaged);
    }
  });

  it("has ~8% no-shows of booked appointments and ~60% walk-ins", () => {
    const done = plan.visits.filter((v) => v.status === "fulfilled");
    const booked = plan.visits.filter((v) => v.type !== "WALKIN");
    const noshow = plan.visits.filter((v) => v.status === "noshow");
    expect(noshow.length / booked.length).toBeGreaterThan(0.04);
    expect(noshow.length / booked.length).toBeLessThan(0.12);
    const walkIns = done.filter((v) => v.type === "WALKIN").length / done.length;
    expect(walkIns).toBeGreaterThan(0.5);
    expect(walkIns).toBeLessThan(0.7);
  });

  it("books kept follow-ups inside the window the doctor asked for, before today", () => {
    for (const p of plan.proposals.filter((x) => x.outcome !== "proposed")) {
      expect(p.on >= p.start && p.on <= p.end && p.on < TODAY).toBe(true);
    }
    const kept = plan.visits.filter((v) => v.type === "FOLLOWUP");
    expect(kept.length).toBe(plan.proposals.filter((p) => p.outcome === "kept").length);
  });
});

group("historyEntries", () => {
  it("tags every resource demo-history and nothing else", () => {
    for (const { r } of built) {
      expect(r.meta.tag).toEqual([HISTORY_TAG]);
      expect(hasHistoryTag(r)).toBe(true);
    }
  });

  it("writes nothing dated today or later", () => {
    for (const { r } of built) {
      for (const d of [r.start, r.period?.start, r.date, r.recordedDate].filter(Boolean)) {
        expect(d.slice(0, 10) < TODAY).toBe(true);
      }
    }
  });

  it("gives every visit a unique token, continuing after a day's existing ones", () => {
    const tokens = built
      .flatMap(({ r }) => r.identifier?.map((i) => i.value) ?? [])
      .filter((t) => t.includes("/"));
    expect(new Set(tokens).size).toBe(tokens.length);
    const on20 = tokens
      .filter((t) => t.startsWith("2026-11-20/"))
      .map((t) => Number(t.split("/")[1]));
    expect(Math.min(...on20)).toBe(14);
  });

  it("writes Encounters with the four statuses in order and Invoices linked to them", () => {
    const enc = built.find(({ key }) => key.endsWith(":enc")).r;
    expect(enc.statusHistory.map((h) => h.status)).toEqual([
      "arrived",
      "triaged",
      "in-progress",
      "finished",
    ]);
    expect(minutes(enc.period.start)).toBeLessThan(minutes(enc.period.end));
    const inv = built.find(({ key }) => key.endsWith(":inv")).r;
    expect(inv.extension[0].valueReference.reference).toMatch(/:enc$/);
    expect([0, 250]).toContain(inv.totalGross.value);
  });

  it("never gives a patient a real-looking phone number or a photo; emails only at example.com", () => {
    for (const { r } of built.filter(({ r }) => r.resourceType === "Patient")) {
      expect(r.photo).toBeUndefined();
      for (const t of r.telecom ?? []) {
        if (t.system === "phone") expect(t.value).toMatch(/^\+915\d{9}$/);
        else {
          expect(t.system).toBe("email");
          expect(t.value).toMatch(/@example\.com$/);
        }
      }
    }
  });

  it("packs whole visits into transactions of at most 100 entries", () => {
    for (const chunk of chunkUnits(visitUnits, 100)) expect(chunk.length).toBeLessThanOrEqual(100);
    const firstChunkKeys = new Set(chunkUnits(visitUnits, 100)[0].map((e) => e.key));
    const v = visitUnits[0][0].key.split(":")[0];
    expect(firstChunkKeys.has(`${v}:appt`) && firstChunkKeys.has(`${v}:enc`)).toBe(true);
  });
});

group("planHistoryClear", () => {
  const tagged = (r) => ({ ...r, meta: { tag: [HISTORY_TAG] } });
  const server = (resources) => async (path) => {
    const type = path.split("?")[0];
    return resources.filter((r) => r.resourceType === type);
  };

  it("groups a patient's resources together, children before the Patient", async () => {
    const data = [
      tagged({ resourceType: "Patient", id: "p1" }),
      tagged({
        resourceType: "Encounter",
        id: "e1",
        subject: { reference: "Patient/p1" },
        period: { start: "2026-10-01T10:00:00+05:30" },
      }),
      tagged({
        resourceType: "Appointment",
        id: "a1",
        start: "2026-10-01T10:00:00+05:30",
        participant: [{ actor: { reference: "Patient/p1" } }],
      }),
      tagged({ resourceType: "Invoice", id: "i1", subject: { reference: "Patient/p1" } }),
    ];
    const { problems, units, from, to } = await planHistoryClear(server(data));
    expect(problems).toEqual([]);
    expect(units).toHaveLength(1);
    expect(units[0].map((r) => r.id)).toEqual(["i1", "e1", "a1", "p1"]);
    expect([from, to]).toEqual(["2026-10-01", "2026-10-01"]);
  });

  it("refuses anything without the demo-history tag, or a cast/demo resource", async () => {
    const data = [
      { resourceType: "Patient", id: "untagged", meta: {} },
      {
        resourceType: "Patient",
        id: "cast",
        meta: { tag: [HISTORY_TAG, { system: HISTORY_TAG.system, code: "demo-cast" }] },
      },
    ];
    const { problems } = await planHistoryClear(server(data));
    expect(problems.join("\n")).toMatch(/Patient\/untagged has no demo-history tag/);
    expect(problems.join("\n")).toMatch(/Patient\/cast is also tagged demo-cast/);
  });

  it("deletes a follow-up chain from the newest visit back to the Patient", () => {
    const P = { resourceType: "Patient", id: "p" };
    const a1 = {
      resourceType: "Appointment",
      id: "a1",
      participant: [{ actor: { reference: "Patient/p" } }],
    };
    const e1 = {
      resourceType: "Encounter",
      id: "e1",
      subject: { reference: "Patient/p" },
      appointment: [{ reference: "Appointment/a1" }],
    };
    const f = {
      resourceType: "Appointment",
      id: "f",
      supportingInformation: [{ reference: "Encounter/e1" }],
    };
    const e2 = {
      resourceType: "Encounter",
      id: "e2",
      appointment: [{ reference: "Appointment/f" }],
    };
    const inv = {
      resourceType: "Invoice",
      id: "i",
      extension: [{ valueReference: { reference: "Encounter/e2" } }],
    };
    const order = deleteOrder([P, a1, e1, f, e2, inv]).map((r) => r.id);
    expect(order.indexOf("i")).toBeLessThan(order.indexOf("e2"));
    expect(order.indexOf("e2")).toBeLessThan(order.indexOf("f"));
    expect(order.indexOf("f")).toBeLessThan(order.indexOf("e1"));
    expect(order.indexOf("e1")).toBeLessThan(order.indexOf("a1"));
    expect(order.at(-1)).toBe("p");
  });

  it("searches only by the demo-history tag", async () => {
    const paths = [];
    await planHistoryClear(async (p) => (paths.push(p), []));
    expect(
      paths.every((p) =>
        p.includes(
          `_tag=${encodeURIComponent("https://phoenix-clinic.lovable.app/tag|demo-history")}`,
        ),
      ),
    ).toBe(true);
  });
});
