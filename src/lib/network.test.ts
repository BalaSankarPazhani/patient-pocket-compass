import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { ABHA_REAL_MESSAGE, parseAbha, patientAbha, ABHA_SYSTEM } from "./abha";
import {
  buildDiscoverBatch,
  buildNetworkAuditEvent,
  findNetworkPatient,
  initialAndFamily,
  isNetworkPatient,
  mentionsNetworkPatient,
  networkPatientIds,
  profileSummary,
  referencesNetworkPatient,
  toProfile,
} from "./network";
import { discoverResponse, NOT_FOUND_MESSAGE } from "./network-server";
import { newSession, signSession, type SessionRole } from "./session";
import network from "@/data/network.json";
import manifest from "../../public/photos/manifest.json";

const NADER = "2c167999-289d-95fa-5c27-7d8b8d35348c";
const PONTI = "a37c4936-6a9d-43bd-9f2f-45ee72818a46";

describe("demo ABHA formats (spec 10 D1)", () => {
  it("takes name@sbx addresses, lower-cased", () => {
    expect(parseAbha(" Eliseo.Nader@SBX ")).toEqual({
      ok: true,
      kind: "address",
      value: "eliseo.nader@sbx",
    });
  });

  it("takes 14-digit demo numbers with or without dashes and spaces", () => {
    for (const typed of ["91-0000-0000-0001", "91000000000001", "91 0000 0000 0001"]) {
      expect(parseAbha(typed)).toEqual({ ok: true, kind: "number", value: "91-0000-0000-0001" });
    }
  });

  it("refuses real-looking @abdm addresses and anything else", () => {
    expect(parseAbha("eliseo.nader@abdm")).toEqual({ ok: false, message: ABHA_REAL_MESSAGE });
    for (const typed of ["eliseo", "x@sbx", "eliseo@gmail.com", "12-3456-7890-1234", "9100000"]) {
      expect(parseAbha(typed).ok).toBe(false);
    }
  });

  it("reads the stored ABHA identifier", () => {
    expect(patientAbha({ identifier: [{ system: ABHA_SYSTEM, value: "eliseo.nader@sbx" }] })).toBe(
      "eliseo.nader@sbx",
    );
    expect(patientAbha({})).toBeNull();
  });
});

describe("the network index (spec 10 A1)", () => {
  it("holds the 10 Synthea patients from the photo manifest, never Claudio Ponti", () => {
    const ids = networkPatientIds();
    expect(ids).toHaveLength(10);
    expect(ids).not.toContain(PONTI);
    for (const id of ids) expect(manifest.some((m) => m.patientId === id)).toBe(true);
    expect(isNetworkPatient(NADER)).toBe(true);
    expect(isNetworkPatient(PONTI)).toBe(false);
    expect(isNetworkPatient(undefined)).toBe(false);
  });

  it("finds a patient by ABHA address or number only", () => {
    expect(findNetworkPatient("eliseo.nader@sbx")?.id).toBe(NADER);
    expect(findNetworkPatient("91-0000-0000-0001")?.id).toBe(NADER);
    expect(findNetworkPatient("Eliseo Nader")).toBeNull();
    expect(findNetworkPatient("someone.else@sbx")).toBeNull();
  });

  it("uses demo formats only, and an id is not an ABHA", () => {
    for (const entry of network.patients) {
      expect(parseAbha(entry.abha)).toMatchObject({ ok: true, kind: "address" });
      expect(entry.abha).toMatch(/^[a-z]+\.[a-z]+@sbx$/);
      expect(parseAbha(entry.abhaNumber)).toEqual({
        ok: true,
        kind: "number",
        value: entry.abhaNumber,
      });
      expect(findNetworkPatient(entry.id)).toBeNull();
    }
  });
});

describe("what counts as a network patient's record (spec 10 C1)", () => {
  it("the network Patient itself, and anything referring to it anywhere", () => {
    expect(referencesNetworkPatient({ resourceType: "Patient", id: NADER })).toBe(true);
    expect(
      referencesNetworkPatient({
        resourceType: "Condition",
        subject: { reference: `Patient/${NADER}` },
      }),
    ).toBe(true);
    expect(
      referencesNetworkPatient({
        resourceType: "Claim",
        item: [{ encounter: [{ reference: "Encounter/e1" }] }],
        patient: { reference: `https://fhir.example/r4/Patient/${NADER}/_history/3` },
      }),
    ).toBe(true);
    expect(
      referencesNetworkPatient({
        resourceType: "Provenance",
        target: [{ reference: `Patient/${NADER}` }],
      }),
    ).toBe(true);
  });

  it("not a local record, and not a local Patient's own link to the network record", () => {
    expect(
      referencesNetworkPatient({ resourceType: "Condition", subject: { reference: "Patient/p1" } }),
    ).toBe(false);
    expect(
      referencesNetworkPatient({
        resourceType: "Patient",
        id: "local-1",
        link: [{ other: { reference: `Patient/${NADER}` }, type: "seealso" }],
      }),
    ).toBe(false);
    // The exception is a Patient's own top-level link only.
    expect(
      referencesNetworkPatient({
        resourceType: "Observation",
        link: [{ other: { reference: `Patient/${NADER}` } }],
      }),
    ).toBe(true);
  });

  it("checks text cheaply first", () => {
    expect(mentionsNetworkPatient(`{"reference":"Patient/${NADER}"}`)).toBe(true);
    expect(mentionsNetworkPatient('{"reference":"Patient/p1"}')).toBe(false);
  });
});

describe("the minimal profile (spec 10 A2)", () => {
  const answer = {
    entry: [
      {
        resource: {
          resourceType: "Patient",
          name: [{ given: ["Eliseo", "Laverne"], family: "Nader" }],
          gender: "male",
          birthDate: "1973-08-02",
          address: [{ city: "Revere" }],
        },
      },
      { resource: { resourceType: "Bundle", total: 14 } },
      { resource: { resourceType: "Bundle", total: 6 } },
      { resource: { resourceType: "Bundle", total: 9 } },
      { resource: { resourceType: "Bundle", total: 32 } },
      { resource: { resourceType: "Bundle", total: 0 } },
      { resource: { resourceType: "Bundle", total: 0 } },
      {
        resource: {
          resourceType: "Bundle",
          entry: [{ resource: { resourceType: "Encounter", period: { start: "2008-02-01" } } }],
        },
      },
      {
        resource: {
          resourceType: "Bundle",
          entry: [{ resource: { resourceType: "Encounter", period: { start: "2026-05-01" } } }],
        },
      },
    ],
  };

  it("asks for everything in one batch", () => {
    const batch = buildDiscoverBatch(NADER);
    expect(batch.type).toBe("batch");
    expect(batch.entry).toHaveLength(9);
    expect(batch.entry[0]!.request.url).toBe(`Patient/${NADER}?_elements=name,gender,birthDate`);
    expect(batch.entry[4]!.request.url).toContain("category=laboratory");
  });

  it("gives initial + family, birth year, gender, counts and years — nothing else", () => {
    const profile = toProfile(answer)!;
    expect(profile).toEqual({
      facility: "Synthea General Hospital",
      name: "E. Nader",
      birthYear: "1973",
      gender: "male",
      counts: { visits: 14, conditions: 6, medicines: 9, labs: 32, immunizations: 0, allergies: 0 },
      from: "2008",
      to: "2026",
    });
    expect(JSON.stringify(profile)).not.toContain("Revere");
    expect(JSON.stringify(profile)).not.toContain("Eliseo");
    expect(profileSummary(profile)).toBe(
      "14 visits, 6 conditions, 9 medicines, 32 lab results, 2008–2026",
    );
  });

  it("names without a family name or given name", () => {
    expect(initialAndFamily({ given: ["Anu"] })).toBe("Anu");
    expect(initialAndFamily({ family: "Nader" })).toBe("Nader");
    expect(initialAndFamily(undefined)).toBe("Unnamed");
  });
});

describe("network audit events", () => {
  it("records the role, the subtype and (for shared reads) the treatment purpose", () => {
    const event = buildNetworkAuditEvent({
      subtype: "shared-read",
      role: "doctor",
      now: "2026-11-26T10:00:00+05:30",
      purposeTreat: true,
      entities: [{ reference: "Consent/c1" }],
    });
    expect(event.subtype[0]!.code).toBe("shared-read");
    expect(event.agent[0]!.who.display).toBe("Dr. Anu Darshini");
    expect(event.purposeOfEvent?.[0]!.coding[0]!.code).toBe("TREAT");
    expect(event.entity).toEqual([{ what: { reference: "Consent/c1" } }]);
    const desk = buildNetworkAuditEvent({ subtype: "discover", role: "frontdesk", now: "x" });
    expect(desk.agent[0]!.type.text).toBe("Front desk");
    expect("purposeOfEvent" in desk).toBe(false);
  });
});

describe("POST /api/network/discover (spec 10 A3)", () => {
  const SECRET = "network-test-secret";
  const cookies: Record<SessionRole, string> = { doctor: "", frontdesk: "" };
  beforeAll(async () => {
    cookies.doctor = await signSession(newSession("doctor"), SECRET);
    cookies.frontdesk = await signSession(newSession("frontdesk"), SECRET);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  function post(role: SessionRole | null, body: unknown) {
    vi.stubEnv("SESSION_SECRET", SECRET);
    vi.stubEnv("DOCTOR_PASSWORD", "d");
    vi.stubEnv("FRONTDESK_PASSWORD", "f");
    vi.stubEnv("FHIR_BASE_URL", "https://fhir.example/r4");
    vi.stubEnv("FHIR_AUTH_TOKEN", "tok");
    return new Request("http://app/api/network/discover", {
      method: "POST",
      headers: {
        origin: "http://app",
        "content-type": "application/json",
        ...(role ? { cookie: `phoenix_session=${cookies[role]}` } : {}),
      },
      body: JSON.stringify(body),
    });
  }

  function stubFhir() {
    const calls: { url: string; body: unknown }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit) => {
        const body = init.body ? JSON.parse(String(init.body)) : undefined;
        calls.push({ url, body });
        if (url.endsWith("/AuditEvent")) return new Response("{}", { status: 201 });
        return new Response(
          JSON.stringify({
            entry: [
              {
                resource: {
                  resourceType: "Patient",
                  name: [{ given: ["Eliseo"], family: "Nader" }],
                  gender: "male",
                  birthDate: "1973-08-02",
                },
              },
            ],
          }),
          { status: 200 },
        );
      }),
    );
    return calls;
  }

  it("needs a session", async () => {
    stubFhir();
    expect((await discoverResponse(post(null, { abha: "eliseo.nader@sbx" }), 0)).status).toBe(401);
  });

  it("answers the profile to either role, audited with the role", async () => {
    for (const role of ["frontdesk", "doctor"] as const) {
      const calls = stubFhir();
      const res = await discoverResponse(
        post(role, { abha: "eliseo.nader@sbx", patientId: "p1" }),
        0,
      );
      expect(res.status).toBe(200);
      const json = (await res.json()) as { profile: { name: string } };
      expect(json.profile.name).toBe("E. Nader");
      expect(JSON.stringify(json)).not.toContain(NADER);
      const audit = calls.find((c) => c.url.endsWith("/AuditEvent"))!.body as {
        subtype: { code: string }[];
        agent: { type: { text: string } }[];
        entity: { what: { reference: string } }[];
      };
      expect(audit.subtype[0]!.code).toBe("discover");
      expect(audit.agent[0]!.type.text).toBe(role === "doctor" ? "Doctor" : "Front desk");
      expect(audit.entity[0]!.what.reference).toBe("Patient/p1");
    }
  });

  it("404 for an ABHA nobody has, still audited, after the minimum time", async () => {
    const calls = stubFhir();
    const started = Date.now();
    const res = await discoverResponse(post("frontdesk", { abha: "nobody.here@sbx" }), 120);
    expect(Date.now() - started).toBeGreaterThanOrEqual(110);
    expect(res.status).toBe(404);
    expect(((await res.json()) as { error: string }).error).toBe(NOT_FOUND_MESSAGE);
    expect(calls.map((c) => c.url.split("/").pop())).toEqual(["AuditEvent"]);
  });

  it("refuses a cross-site call", async () => {
    stubFhir();
    const req = post("frontdesk", { abha: "eliseo.nader@sbx" });
    const cross = new Request(req, {
      headers: { ...Object.fromEntries(req.headers), origin: "http://evil" },
    });
    expect((await discoverResponse(cross, 0)).status).toBe(403);
  });
});
