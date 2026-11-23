import { describe, expect, it } from "vitest";

import {
  checkRequest,
  deskPhotoDeletes,
  filterResponse,
  isPhotoOf,
  isRestricted,
  type PolicyRequest,
  type Verdict,
} from "./access-policy";
import { buildCheckoutTransaction } from "./checkout";
import type { FhirObservation } from "./clinical";
import { buildDayVisitsUrl, buildVisitRecordBatch } from "./fhir-client";
import { buildPatientPhotoTransaction } from "./patient";
import type { SessionRole } from "./session";
import {
  buildVitalsCorrection,
  buildVitalsTransaction,
  checkVitals,
  draftFromRecorded,
  recordedVitals,
} from "./vitals-entry";
import type { FhirEncounter } from "./visits";

/** "GET Patient?name=x" → a policy request (the proxy strips /api/fhir/). */
function req(line: string, body?: unknown): PolicyRequest {
  const [method, url = ""] = line.split(" ");
  const clean = url.replace(/^\/api\/fhir\/?/, "");
  const q = clean.indexOf("?");
  return {
    method: method!,
    path: q < 0 ? clean : clean.slice(0, q),
    params: new URLSearchParams(q < 0 ? "" : clean.slice(q + 1)),
    ...(body !== undefined ? { body } : {}),
  };
}

const status = (v: Verdict) => (v.allow ? 200 : v.status);
const check = (role: SessionRole, line: string, body?: unknown) =>
  status(checkRequest(role, req(line, body)));

const vital = { resourceType: "Observation", category: [{ coding: [{ code: "vital-signs" }] }] };
const lab = { resourceType: "Observation", category: [{ coding: [{ code: "laboratory" }] }] };

describe("every request (B1)", () => {
  it.each<[string, number, number]>([
    // line, doctor, front desk
    ["DELETE Patient/p1", 405, 405],
    ["DELETE Binary/b1", 405, 405],
    ["GET Patient/p1/_history", 403, 403],
    ["GET Patient/p1/_history/2", 403, 403],
    ["GET Patient/_history", 403, 403],
    ["GET _history", 403, 403],
    ["POST Provenance", 403, 403],
    ["PUT Provenance/rx-abc", 403, 403],
    ["POST AuditEvent", 403, 403],
    ["PUT AuditEvent/a1", 403, 403],
    ["PUT ", 405, 405],
  ])("%s → doctor %i, front desk %i", (line, doctor, desk) => {
    expect(check("doctor", line.trim())).toBe(doctor);
    expect(check("frontdesk", line.trim())).toBe(desk);
  });

  it("refuses a Provenance smuggled into a body under another type", () => {
    expect(check("doctor", "PUT Patient/p1", { resourceType: "Provenance" })).toBe(403);
    expect(check("doctor", "PUT Patient/p1", { resourceType: "Encounter" })).toBe(400);
  });

  it("lets anyone read Provenance and AuditEvent only as the doctor", () => {
    expect(check("doctor", "GET Provenance?target=Encounter/e1")).toBe(200);
    expect(check("frontdesk", "GET Provenance?target=Encounter/e1")).toBe(403);
    expect(check("frontdesk", "GET AuditEvent")).toBe(403);
  });
});

describe("what each role may do (B2)", () => {
  it.each<[string, number, number]>([
    // Patient: both read and write.
    ["GET Patient?name=fat&_count=50&_elements=name,gender,birthDate,photo", 200, 200],
    ["GET Patient/p1", 200, 200],
    ["PUT Patient/p1", 200, 200],
    ["POST Patient", 200, 200],
    // Appointment, Encounter, Invoice: both.
    [
      "GET Appointment?status=proposed&appointment-type=FOLLOWUP&_include=Appointment:patient",
      200,
      200,
    ],
    ["PUT Appointment/a1", 200, 200],
    ["POST Appointment", 200, 200],
    ["GET Encounter?patient=p1,p2&_sort=-date&_count=50&_elements=subject,period", 200, 200],
    ["POST Encounter", 200, 200],
    ["PUT Encounter/e1", 200, 200],
    ["GET Invoice?date=ge2026-11-26&status=balanced&_elements=status,totalGross", 200, 200],
    ["POST Invoice", 200, 200],
    // The clinic's own records: the desk reads only.
    ["GET Organization/o1", 200, 200],
    ["PUT Organization/o1", 200, 403],
    ["PUT Practitioner/d1", 200, 403],
    ["PUT Location/l1", 200, 403],
    ["POST Schedule", 200, 403],
    ["GET Slot?schedule=s1", 200, 200],
    // Clinical records: the doctor only.
    ["GET Condition?patient=p1&clinical-status=active", 200, 403],
    ["GET Condition/c1", 200, 403],
    ["POST Condition", 200, 403],
    ["GET MedicationRequest/m1", 200, 403],
    ["GET MedicationRequest?patient=p1&_include=MedicationRequest:medication", 200, 403],
    ["GET Medication/m1", 200, 403],
    ["GET AllergyIntolerance?patient=p1&clinical-status=active", 200, 403],
    ["GET DocumentReference?encounter=e1", 200, 403],
    ["GET ServiceRequest?encounter=e1", 200, 403],
    ["GET DiagnosticReport?patient=p1", 200, 403],
    ["GET Procedure?patient=p1", 200, 403],
    ["GET Immunization?patient=p1", 200, 403],
    ["GET CarePlan?patient=p1", 200, 403],
    ["GET Basic", 200, 403],
    // Observations: the desk's must be vital signs.
    ["GET Observation?subject=Patient/p1&category=vital-signs&code=8867-4&_count=200", 200, 200],
    [
      "GET Observation?subject=Patient/p1&category=vital-signs&code=8302-2&_sort=-date&_count=1",
      200,
      200,
    ],
    ["GET Observation?subject=Patient/p1&code=8867-4", 200, 403],
    ["GET Observation?patient=p1&category=laboratory&_sort=-date&_count=100", 200, 403],
    ["GET Observation?patient=p1&category=vital-signs,laboratory", 200, 403],
    ["GET Observation?patient=p1&code=72166-2&_sort=-date&_count=1", 200, 403],
    ["GET Observation/o1", 200, 200],
    // A busy day's queue, completed by plain searches when the day bundle comes back full (10b).
    ["GET Encounter?appointment=a1,a2&_sort=_id&_count=1000", 200, 200],
    ["GET Observation?encounter=e1,e2&category=vital-signs&_sort=_id&_count=1000", 200, 200],
    ["GET Appointment?supporting-info=Encounter/e1,Encounter/e2&_sort=_id&_count=1000", 200, 200],
    ["GET Patient?_id=p1,p2&_elements=name,gender,birthDate,photo&_count=2", 200, 200],
    // The desk's "Print latest prescription" asks which visit is the latest (10b).
    [
      "GET Encounter?patient=p1&status=finished&_sort=-date&_count=1&_elements=id,appointment,period",
      200,
      200,
    ],
    // Binary: images by id; the desk never stores one outside a patient transaction.
    ["GET Binary/b1", 200, 200],
    ["GET Binary?_id=b1", 200, 403],
    ["POST Binary", 200, 403],
    ["PUT Binary/b1", 200, 403],
    // Shapes the desk never uses.
    ["GET Patient/p1/Condition", 200, 403],
    ["GET Patient/p1/$everything", 200, 403],
    ["POST Patient/$validate", 403, 403],
    ["GET Patient/_search?name=x", 200, 403],
    ["POST Patient/_search", 200, 403],
    ["PUT Patient?identifier=x|1", 200, 403],
    ["GET ?_type=Condition", 200, 403],
    ["GET ?_getpages=abc&_getpagesoffset=50", 200, 200],
  ])("%s → doctor %i, front desk %i", (line, doctor, desk) => {
    const writing = /^(POST|PUT) /.test(line);
    const type = line.split(" ")[1]!.split(/[/?]/)[0]!;
    const body = writing && type ? { resourceType: type } : undefined;
    expect(check("doctor", line, body)).toBe(doctor);
    expect(check("frontdesk", line, body)).toBe(desk);
  });

  it("the desk writes Observations only when they are vital signs", () => {
    expect(check("frontdesk", "POST Observation", vital)).toBe(200);
    expect(check("frontdesk", "PUT Observation/o1", vital)).toBe(200);
    expect(check("frontdesk", "POST Observation", lab)).toBe(403);
    expect(check("frontdesk", "PUT Observation/o1", { resourceType: "Observation" })).toBe(403);
    expect(check("doctor", "POST Observation", lab)).toBe(200);
  });

  it.each([
    "GET Patient?_has:Condition:patient:code=44054006",
    "GET Patient?_has:Observation:patient:category=laboratory",
    "GET Encounter?subject:Patient.name=fathima",
    "GET Encounter?subject.name=fathima",
    "GET Patient?_filter=name eq x",
    "GET Patient?_query=x",
    "GET Patient?_contained=true",
    "GET Encounter?_revinclude=Condition:encounter",
    "GET Encounter?_revinclude:iterate=MedicationRequest:encounter",
    "GET Encounter?_include=Encounter:diagnosis",
    "GET Encounter?_include=*",
    "GET Encounter?_include=Encounter:reason-reference:Condition",
    "GET Appointment?_include=Appointment:actor",
    "GET Patient?_revinclude=Binary:securitycontext",
  ])("the desk can't search %s", (line) => {
    expect(check("frontdesk", line)).toBe(403);
    expect(check("doctor", line)).toBe(200);
  });

  it("the desk's queue request (one per refresh) passes", () => {
    const url = buildDayVisitsUrl("2026-11-26T00:00:00+05:30", "2026-11-27T00:00:00+05:30");
    expect(check("frontdesk", `GET ${url}`)).toBe(200);
  });
});

describe("transactions and batches (B3)", () => {
  const tx = (...entry: unknown[]) => ({ resourceType: "Bundle", type: "transaction", entry });
  const encounter: FhirEncounter & { id: string } = {
    resourceType: "Encounter",
    id: "e1",
    meta: { versionId: "5" },
    status: "arrived",
    statusHistory: [{ status: "arrived", period: { start: "2026-11-26T10:00:00+05:30" } }],
    subject: { reference: "Patient/p1" },
  };
  const post = (body: unknown) => checkRequest("frontdesk", req("POST ", body));

  it("passes every front-desk transaction Phoenix sends today", () => {
    // Vitals: Observations + the Encounter to triaged.
    const vitals = buildVitalsTransaction({
      values: { systolic: 148, diastolic: 92, heartRate: 72, weight: 61.5, height: 154, bmi: 25.9 },
      patient: { reference: "Patient/p1" },
      encounter,
      performer: { reference: "Practitioner/sheikh" },
      now: new Date("2026-11-26T05:00:00Z"),
    });
    expect(post(vitals)).toEqual({ allow: true });

    // Correcting vitals: amended Observations + the unchanged Encounter with If-Match.
    const saved = vitals.entry
      .filter((e) => e.resource.resourceType === "Observation")
      .map((e, k) => ({
        ...(e.resource as FhirObservation),
        id: `o${k}`,
        meta: { versionId: "1" },
      }));
    const recorded = recordedVitals(saved);
    const fixed = checkVitals({
      ...draftFromRecorded(recorded, "C"),
      heartRate: "78",
      respiratoryRate: "18",
    });
    const correction = buildVitalsCorrection({
      values: fixed.values!,
      recorded,
      patient: { reference: "Patient/p1" },
      encounter: { ...encounter, status: "triaged" },
      performer: { reference: "Practitioner/sheikh" },
      now: new Date("2026-11-26T05:10:00Z"),
    })!;
    expect(correction.entry.some((e) => e.request.method === "POST")).toBe(true);
    expect(post(correction)).toEqual({ allow: true });

    // Checkout: the Appointment fulfilled, the follow-up booked, the Invoice.
    const checkout = buildCheckoutTransaction({
      appointment: {
        resourceType: "Appointment",
        id: "a1",
        meta: { versionId: "3" },
        status: "arrived",
      },
      followUp: {
        resourceType: "Appointment",
        id: "fu1",
        meta: { versionId: "1" },
        status: "booked",
      },
      invoice: { resourceType: "Invoice", status: "balanced" },
    });
    expect(post(checkout)).toEqual({ allow: true });

    // Registering with a photo, and replacing a photo (the old Binary deleted).
    const photo = { contentType: "image/webp", base64: "UklGR" };
    const base = {
      photo,
      now: "2026-11-26T11:40:00+05:30",
      binaryPlaceholder: "b1",
      patientPlaceholder: "p1",
    };
    const fresh = { resourceType: "Patient" as const, name: [{ text: "ZZTest Kumar" }] };
    expect(post(buildPatientPhotoTransaction({ ...base, resource: fresh }))).toEqual({
      allow: true,
    });
    const own = { ...fresh, id: "p9", meta: { versionId: "3" }, photo: [{ url: "Binary/old" }] };
    const replace = buildPatientPhotoTransaction({ ...base, resource: own, edited: own });
    expect(replace.entry.map((e) => e.request.method)).toEqual(["POST", "PUT", "DELETE"]);
    expect(post(replace)).toEqual({ allow: true });
  });

  it("refuses the whole Bundle at the first entry the role can't do, and names it", () => {
    const verdict = post(
      tx(
        { resource: vital, request: { method: "POST", url: "Observation" } },
        { resource: { resourceType: "Condition" }, request: { method: "POST", url: "Condition" } },
      ),
    );
    expect(verdict).toMatchObject({ allow: false, status: 403 });
    expect(!verdict.allow && verdict.reason).toMatch(/^Entry 2 \(POST Condition\)/);
    expect(
      checkRequest(
        "doctor",
        req(
          "POST ",
          tx({
            resource: { resourceType: "Condition" },
            request: { method: "POST", url: "Condition" },
          }),
        ),
      ),
    ).toEqual({ allow: true });
  });

  it("refuses the visit-record batch for the desk (it reads diagnoses and medicines)", () => {
    expect(status(post(buildVisitRecordBatch("e1")))).toBe(403);
    expect(checkRequest("doctor", req("POST ", buildVisitRecordBatch("e1")))).toEqual({
      allow: true,
    });
  });

  it("allows DELETE entries only for Binary, and the desk's only beside a Patient", () => {
    const del = (url: string) => ({ request: { method: "DELETE", url } });
    expect(status(post(tx(del("Patient/p1"))))).toBe(403);
    expect(status(checkRequest("doctor", req("POST ", tx(del("Condition/c1")))))).toBe(403);
    expect(status(post(tx(del("Binary/b1"))))).toBe(403);
    expect(status(checkRequest("doctor", req("POST ", tx(del("Binary/b1")))))).toBe(200);
    expect(
      status(
        post(
          tx(del("Binary?_id=b1"), {
            resource: { resourceType: "Patient" },
            request: { method: "PUT", url: "Patient/p1" },
          }),
        ),
      ),
    ).toBe(403);
  });

  it("refuses Provenance, AuditEvent, PATCH, _history and a Binary without a Patient in a Bundle", () => {
    for (const role of ["doctor", "frontdesk"] as const) {
      const bad = [
        {
          resource: { resourceType: "Provenance" },
          request: { method: "PUT", url: "Provenance/rx-1" },
        },
        {
          resource: { resourceType: "AuditEvent" },
          request: { method: "POST", url: "AuditEvent" },
        },
        { request: { method: "PATCH", url: "Patient/p1" } },
        { request: { method: "GET", url: "Patient/p1/_history" } },
      ];
      for (const entry of bad)
        expect(status(checkRequest(role, req("POST ", tx(entry))))).toBe(403);
    }
    const binary = {
      resource: { resourceType: "Binary" },
      request: { method: "POST", url: "Binary" },
    };
    expect(status(post(tx(binary)))).toBe(403);
    expect(
      status(
        post(
          tx(binary, {
            resource: { resourceType: "Appointment" },
            request: { method: "PUT", url: "Appointment/a1" },
          }),
        ),
      ),
    ).toBe(403);
  });

  it("lets the desk create an image beside its patient, never overwrite one", () => {
    const patient = {
      resource: { resourceType: "Patient" },
      request: { method: "PUT", url: "Patient/p1" },
    };
    const putBinary = {
      resource: { resourceType: "Binary" },
      request: { method: "PUT", url: "Binary/qr1" },
    };
    expect(status(post(tx(putBinary, patient)))).toBe(403);
    // A delete needs a Patient updated by id (a new patient has no old photo).
    const del = { request: { method: "DELETE", url: "Binary/b1" } };
    const newPatient = {
      resource: { resourceType: "Patient" },
      request: { method: "POST", url: "Patient" },
    };
    expect(status(post(tx(del, newPatient)))).toBe(403);
    expect(status(post(tx(del, patient)))).toBe(200);
  });

  it("names the images a desk Bundle deletes and the Patients it updates (checked by the proxy)", () => {
    expect(
      deskPhotoDeletes(
        tx(
          { request: { method: "POST", url: "Binary" } },
          { request: { method: "PUT", url: "Patient/p9" } },
          { request: { method: "DELETE", url: "Binary/old" } },
        ),
      ),
    ).toEqual({ binaryIds: ["old"], patientIds: ["p9"] });
    expect(isPhotoOf({ photo: [{ url: "Binary/old" }] }, "old")).toBe(true);
    expect(isPhotoOf({ photo: [{ url: "Binary/other" }] }, "old")).toBe(false);
    expect(isPhotoOf(null, "old")).toBe(false);
  });

  it("posts only transaction or batch Bundles to the base", () => {
    expect(status(post({ resourceType: "Patient" }))).toBe(400);
    expect(status(post({ resourceType: "Bundle", type: "collection", entry: [] }))).toBe(400);
    expect(status(post(undefined))).toBe(400);
    expect(status(post(tx({ request: { method: "GET", url: "" } })))).toBe(400);
  });
});

describe("filterResponse (defence in depth)", () => {
  const bundle = {
    resourceType: "Bundle",
    type: "searchset",
    total: 4,
    entry: [
      { resource: { resourceType: "Appointment", id: "a1" }, search: { mode: "match" } },
      { resource: { resourceType: "Patient", id: "p1" }, search: { mode: "include" } },
      { resource: { ...vital, id: "v1" }, search: { mode: "include" } },
      { resource: { ...lab, id: "l1" }, search: { mode: "include" } },
      { resource: { resourceType: "Condition", id: "c1" }, search: { mode: "match" } },
    ],
  };

  it("drops what the desk can't read and lowers total by dropped matches", () => {
    const out = filterResponse("frontdesk", bundle);
    expect(out.forbidden).toBe(false);
    const body = (out as { body: typeof bundle }).body;
    expect(body.entry.map((e) => e.resource.id)).toEqual(["a1", "p1", "v1"]);
    expect(body.total).toBe(3);
  });

  it("filters inside batch responses too", () => {
    const batch = {
      resourceType: "Bundle",
      type: "batch-response",
      entry: [{ resource: bundle, response: { status: "200 OK" } }],
    };
    const out = filterResponse("frontdesk", batch) as { forbidden: false; body: typeof batch };
    expect(out.body.entry[0]!.resource.entry.map((e) => e.resource.id)).toEqual(["a1", "p1", "v1"]);
  });

  it("forbids a single resource the desk can't read; passes OperationOutcomes", () => {
    expect(filterResponse("frontdesk", { ...lab, id: "l1" })).toMatchObject({ forbidden: true });
    expect(filterResponse("frontdesk", { resourceType: "MedicationRequest" })).toEqual({
      forbidden: true,
      reason: "The front desk can't read this record.",
    });
    expect(filterResponse("frontdesk", { ...vital, id: "v1" }).forbidden).toBe(false);
    expect(filterResponse("frontdesk", { resourceType: "OperationOutcome" }).forbidden).toBe(false);
  });

  it("never gives the desk a restricted Binary, even inside a Bundle", () => {
    const sig = {
      resourceType: "Binary",
      id: "sig",
      meta: {
        security: [
          { system: "http://terminology.hl7.org/CodeSystem/v3-Confidentiality", code: "R" },
        ],
      },
    };
    expect(isRestricted(sig)).toBe(true);
    expect(filterResponse("frontdesk", sig)).toMatchObject({ forbidden: true });
    const out = filterResponse("frontdesk", {
      resourceType: "Bundle",
      entry: [{ resource: sig }],
    }) as {
      forbidden: false;
      body: { entry: unknown[] };
    };
    expect(out.body.entry).toEqual([]);
    expect(filterResponse("doctor", sig).forbidden).toBe(false);
  });

  it("leaves the doctor's responses unchanged", () => {
    expect(filterResponse("doctor", bundle)).toEqual({ forbidden: false, body: bundle });
  });

  it("a total absent stays absent", () => {
    const { total: _t, ...noTotal } = bundle;
    const out = filterResponse("frontdesk", noTotal) as {
      forbidden: false;
      body: Record<string, unknown>;
    };
    expect("total" in out.body).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------
// Spec 10 C: records from other facilities, only through consent — both roles.

describe("network patients' records (spec 10 C1, C2, F3 a)", () => {
  const NET = "2c167999-289d-95fa-5c27-7d8b8d35348c"; // Eliseo Nader at Synthea General Hospital
  const LOCAL = "local-patient-1";

  it.each<[string, number, number]>([
    // line, doctor, front desk
    [`GET Patient/${NET}`, 403, 403],
    [`GET Patient?_id=${NET}`, 403, 403],
    [`GET Patient?_id=${LOCAL},${NET}`, 403, 403],
    [`GET Patient/${NET}/$everything`, 403, 403],
    [`GET Patient/${NET}/Condition`, 403, 403],
    [`GET Condition?patient=${NET}`, 403, 403],
    [`GET Condition?patient=Patient/${NET}&clinical-status=active`, 403, 403],
    [`GET Observation?subject=Patient/${NET}&category=vital-signs`, 403, 403],
    [`GET Observation?patient=${NET}&category=laboratory`, 403, 403],
    [`GET MedicationRequest?patient=${NET}`, 403, 403],
    [`GET Encounter?patient=${NET}`, 403, 403],
    [`GET Encounter?subject:Patient=${NET}`, 403, 403],
    [`GET Immunization?patient=${NET}`, 403, 403],
    [`GET AllergyIntolerance?patient=${NET}`, 403, 403],
    [`GET Procedure?subject=Patient/${NET}`, 403, 403],
    [`GET DiagnosticReport?patient=${NET}`, 403, 403],
    [`GET DocumentReference?subject=Patient/${NET}`, 403, 403],
    [`GET CarePlan?patient=${NET}`, 403, 403],
    [`GET Claim?patient=${NET}`, 403, 403],
    [`GET ExplanationOfBenefit?patient=${NET}`, 403, 403],
    [`GET Provenance?target=Patient/${NET}`, 403, 403],
    [`GET Patient?_has:Condition:patient:_id=${NET}`, 403, 403],
    [`GET Patient?link=Patient/${NET}`, 403, 403],
    [`GET Encounter?patient.identifier=x&_id=${NET}`, 403, 403],
    [`GET ?_type=Condition&patient=${NET}`, 403, 403],
    // Writes that point at the network: refused for everyone.
    [`PUT Patient/${NET}`, 403, 403],
    // The local register, and the one chained search the desk may use for it.
    [
      `GET Patient?organization.identifier=https://phoenix-clinic.lovable.app/id|swasthya-clinic&_count=50`,
      200,
      200,
    ],
    [`GET Patient?general-practitioner.identifier=x`, 200, 403],
    [`GET Encounter?organization.identifier=x`, 200, 403],
    [`GET Condition?patient=${LOCAL}`, 200, 403],
    [`GET Patient/${LOCAL}`, 200, 200],
  ])("%s → doctor %i, front desk %i", (line, doctor, desk) => {
    expect(check("doctor", line)).toBe(doctor);
    expect(check("frontdesk", line)).toBe(desk);
  });

  it("refuses writes whose body points at a network patient, for both roles", () => {
    const condition = { resourceType: "Condition", subject: { reference: `Patient/${NET}` } };
    const vitalOfNet = { ...vital, subject: { reference: `Patient/${NET}` } };
    expect(check("doctor", "POST Condition", condition)).toBe(403);
    expect(check("frontdesk", "POST Observation", vitalOfNet)).toBe(403);
    expect(
      check("frontdesk", "POST Appointment", {
        resourceType: "Appointment",
        participant: [{ actor: { reference: `Patient/${NET}` } }],
      }),
    ).toBe(403);
    const reason = checkRequest("doctor", req("POST Condition", condition));
    expect(reason).toEqual({
      allow: false,
      status: 403,
      reason: "Records from other facilities are shared only with the patient's consent",
    });
  });

  it("lets a local Patient keep its link to the network record when it is saved", () => {
    const linked = {
      resourceType: "Patient",
      id: LOCAL,
      link: [{ other: { reference: `Patient/${NET}` }, type: "seealso" }],
    };
    expect(check("frontdesk", `PUT Patient/${LOCAL}`, linked)).toBe(200);
    expect(check("doctor", `PUT Patient/${LOCAL}`, linked)).toBe(200);
  });

  it("nobody writes a Consent directly — only POST /api/consent does", () => {
    for (const role of ["doctor", "frontdesk"] as const) {
      expect(check(role, "POST Consent", { resourceType: "Consent" })).toBe(403);
      expect(check(role, "PUT Consent/c1", { resourceType: "Consent", id: "c1" })).toBe(403);
      expect(check(role, `PUT Patient/${LOCAL}`, { resourceType: "Consent" })).toBe(403);
    }
    expect(check("doctor", "GET Consent?patient=local-patient-1")).toBe(200);
    expect(check("frontdesk", "GET Consent?patient=local-patient-1")).toBe(403);
  });

  it("refuses a transaction or batch with any entry reaching the network", () => {
    const batch = (url: string, method = "GET", resource?: unknown) => ({
      resourceType: "Bundle",
      type: "batch",
      entry: [
        { request: { method: "GET", url: `Patient/${LOCAL}` } },
        { request: { method, url }, ...(resource ? { resource } : {}) },
      ],
    });
    for (const role of ["doctor", "frontdesk"] as const) {
      expect(check(role, "POST ", batch(`Encounter?patient=${NET}`))).toBe(403);
      expect(check(role, "POST ", batch(`Patient/${NET}`))).toBe(403);
      expect(
        check(
          role,
          "POST ",
          batch("Observation", "POST", { ...vital, subject: { reference: `Patient/${NET}` } }),
        ),
      ).toBe(403);
    }
    const ok = checkRequest("doctor", req("POST ", batch(`Condition?patient=${LOCAL}`)));
    expect(ok.allow).toBe(true);
  });

  describe("response filtering: _include, _revinclude, _has and mixed Bundles", () => {
    const local = (type: string, id: string, extra: object = {}) => ({
      resourceType: type,
      id,
      subject: { reference: `Patient/${LOCAL}` },
      ...extra,
    });
    const ofNet = (type: string, id: string, extra: object = {}) => ({
      resourceType: type,
      id,
      subject: { reference: `Patient/${NET}` },
      ...extra,
    });
    const mixed = {
      resourceType: "Bundle",
      type: "searchset",
      total: 4,
      entry: [
        { resource: { ...vital, ...local("Observation", "v-local") }, search: { mode: "match" } },
        { resource: { ...vital, ...ofNet("Observation", "v-net") }, search: { mode: "match" } },
        {
          resource: {
            resourceType: "Appointment",
            id: "a-net",
            participant: [{ actor: { reference: `Patient/${NET}` } }],
          },
          search: { mode: "match" },
        },
        {
          resource: {
            resourceType: "Patient",
            id: LOCAL,
            link: [{ other: { reference: `Patient/${NET}` }, type: "seealso" }],
          },
          search: { mode: "match" },
        },
        // _include=Patient:link / _include=Observation:patient brought the network Patient in.
        { resource: { resourceType: "Patient", id: NET }, search: { mode: "include" } },
        // _revinclude=Provenance:target
        {
          resource: {
            resourceType: "Provenance",
            id: "pv",
            target: [{ reference: `Patient/${NET}` }],
          },
          search: { mode: "include" },
        },
      ],
    };

    it("drops every network entry for both roles; keeps the local Patient with its link", () => {
      for (const role of ["doctor", "frontdesk"] as const) {
        const out = filterResponse(role, mixed) as { forbidden: false; body: typeof mixed };
        expect(out.body.entry.map((e) => e.resource.id)).toEqual(["v-local", LOCAL]);
        expect(out.body.total).toBe(2);
        expect(JSON.stringify(out.body.entry.map((e) => e.resource.id))).not.toContain(NET);
      }
    });

    it("inside batch responses too (e.g. _has and _revinclude in a batch)", () => {
      const batchResponse = {
        resourceType: "Bundle",
        type: "batch-response",
        entry: [
          { resource: mixed, response: { status: "200 OK" } },
          { resource: ofNet("Condition", "c-net"), response: { status: "200 OK" } },
        ],
      };
      const out = filterResponse("doctor", batchResponse) as {
        forbidden: false;
        body: { entry: { resource?: { id?: string; entry?: { resource: { id: string } }[] } }[] };
      };
      expect(out.body.entry[0]!.resource!.entry!.map((e) => e.resource.id)).toEqual([
        "v-local",
        LOCAL,
      ]);
      expect(out.body.entry).toHaveLength(1);
    });

    it("forbids a single network record or the network Patient, for both roles", () => {
      for (const role of ["doctor", "frontdesk"] as const) {
        expect(filterResponse(role, { resourceType: "Patient", id: NET })).toEqual({
          forbidden: true,
          reason: "Records from other facilities are shared only with the patient's consent",
        });
        expect(filterResponse(role, ofNet("Encounter", "e-net")).forbidden).toBe(true);
      }
    });

    it("leaves a Bundle with nothing to drop as the same object (no re-serialising)", () => {
      const clean = { resourceType: "Bundle", entry: [{ resource: local("Condition", "c1") }] };
      expect((filterResponse("doctor", clean) as { body: unknown }).body).toBe(clean);
    });
  });
});
