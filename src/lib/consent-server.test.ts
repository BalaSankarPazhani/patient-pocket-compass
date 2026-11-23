import { describe, expect, it } from "vitest";

import { PRESETS, detailedDefault } from "./consent";
import { buildConsentTransaction } from "./consent-server";

const NOW = new Date("2026-11-26T05:00:00Z");
const local = {
  resourceType: "Patient",
  id: "local-1",
  meta: { versionId: "4" },
  name: [{ text: "Eliseo ZZTest-Nader", given: ["Eliseo"], family: "ZZTest-Nader" }],
  gender: "male",
  birthDate: "1973",
  address: [{ use: "home", text: "Auroville, Tamil Nadu 605101" }],
};
const network = {
  resourceType: "Patient",
  id: "net-1",
  name: [{ given: ["Eliseo", "Laverne"], family: "Nader" }],
  gender: "male",
  birthDate: "1973-08-02",
  address: [{ city: "Revere", state: "MA" }],
};
const org = { reference: "Organization/org-1", display: "Swasthya Clinic" };

describe("the consent transaction (spec 10 E2)", () => {
  it("Share recent records only: Consent + linked Patient (If-Match, address kept) + AuditEvent, in one transaction", () => {
    const { bundle, end } = buildConsentTransaction({
      choice: PRESETS.recent,
      local,
      network,
      networkId: "net-1",
      organization: org,
      role: "frontdesk",
      now: NOW,
    });
    expect(bundle.type).toBe("transaction");
    expect(bundle.entry.map((e) => `${e.request.method} ${e.request.url}`)).toEqual([
      "POST Consent",
      "PUT Patient/local-1",
      "POST AuditEvent",
    ]);
    const consent = bundle.entry[0]!.resource as ReturnType<typeof Object> & {
      provision: { dataPeriod: { start: string }; period: { end: string }; provision: unknown[] };
      performer: { reference: string }[];
    };
    expect(consent.provision.dataPeriod.start).toBe("2025-11-26");
    expect(consent.provision.provision).toHaveLength(1);
    expect(consent.performer[0]!.reference).toBe("Patient/local-1");
    expect(end).toBe("2026-12-26T10:30:00+05:30");
    const patient = bundle.entry[1]!.resource as unknown as typeof local & { link: unknown[] };
    expect(bundle.entry[1]!.request).toMatchObject({ ifMatch: 'W/"4"' });
    expect(patient.link).toEqual([{ other: { reference: "Patient/net-1" }, type: "seealso" }]);
    expect(patient.address).toEqual(local.address);
    expect(patient.birthDate).toBe("1973-08-02");
    expect("meta" in patient).toBe(false);
    const audit = bundle.entry[2]!.resource as unknown as {
      agent: { type: { text: string } }[];
      entity: { what: { reference: string } }[];
    };
    expect(audit.agent[0]!.type.text).toBe("Front desk");
    expect(audit.entity[1]!.what.reference).toBe(bundle.entry[0]!.fullUrl);
  });

  it("a guardian becomes a RelatedPerson in the same transaction, and performs the consent", () => {
    const choice = {
      ...detailedDefault(),
      agreedBy: {
        kind: "guardian" as const,
        relationship: "child" as const,
        name: "Lakshmi ZZTest",
      },
    };
    const { bundle } = buildConsentTransaction({
      choice,
      local,
      network,
      networkId: "net-1",
      organization: org,
      role: "doctor",
      now: NOW,
    });
    expect(bundle.entry[0]!.request.url).toBe("RelatedPerson");
    const rp = bundle.entry[0]!.resource as unknown as {
      patient: { reference: string };
      relationship: { coding: { code: string }[] }[];
    };
    expect(rp.patient.reference).toBe("Patient/local-1");
    expect(rp.relationship[0]!.coding[0]!.code).toBe("CHILD");
    const consent = bundle.entry[1]!.resource as unknown as { performer: { reference: string }[] };
    expect(consent.performer[0]!.reference).toBe(bundle.entry[0]!.fullUrl);
  });
});
