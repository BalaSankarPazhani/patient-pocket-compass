import { afterEach, describe, expect, it, vi } from "vitest";

import {
  binaryImageUrl,
  FhirRequestError,
  buildPatientSearchUrl,
  isVersionConflict,
  updatePatient,
} from "./fhir-client";
import type { FhirPatient } from "./patient";

function stubFetch(status = 200, body: unknown = { resourceType: "Patient", id: "p1" }) {
  const fetchMock = vi.fn(
    async (_url: string, _init?: RequestInit) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/fhir+json" },
      }),
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const patient: FhirPatient = { resourceType: "Patient", id: "p1", name: [{ family: "Doe" }] };
const edited = (meta: Record<string, unknown>): FhirPatient => ({ ...patient, meta });
const subsetTag = {
  system: "http://terminology.hl7.org/CodeSystem/v3-ObservationValue",
  code: "SUBSETTED",
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("updatePatient", () => {
  it("sends the edited version as a weak If-Match", async () => {
    const fetchMock = stubFetch();
    await updatePatient("p1", patient, edited({ versionId: "7" }));
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("/api/fhir/Patient/p1");
    expect(init?.method).toBe("PUT");
    expect((init?.headers as Record<string, string>)["If-Match"]).toBe('W/"7"');
  });

  it("omits If-Match when the version is unknown", async () => {
    const fetchMock = stubFetch();
    await updatePatient("p1", patient, patient);
    const headers = fetchMock.mock.calls[0]![1]?.headers as Record<string, string>;
    expect(headers["If-Match"]).toBeUndefined();
  });

  it("reports a stale version as a version conflict", async () => {
    stubFetch(409, {
      resourceType: "OperationOutcome",
      issue: [{ severity: "error", diagnostics: "HAPI-0989: not the current version" }],
    });
    const error = await updatePatient("p1", patient, edited({ versionId: "1" })).catch(
      (e: unknown) => e,
    );
    expect(isVersionConflict(error)).toBe(true);
  });

  it("refuses to save a subsetted (list) copy and sends nothing", async () => {
    const fetchMock = stubFetch();
    const fromList = edited({ versionId: "1", tag: [subsetTag] });
    await expect(updatePatient("p1", patient, fromList)).rejects.toThrow(/SUBSETTED/);
    await expect(updatePatient("p1", fromList, patient)).rejects.toThrow(/SUBSETTED/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("patient search", () => {
  it("asks only for the fields the list shows", () => {
    const url = new URL(buildPatientSearchUrl("ma"), "http://x");
    expect(url.searchParams.get("_elements")).toBe("name,gender,birthDate,photo");
    expect(url.searchParams.get("name")).toBe("ma");
  });
});

describe("isVersionConflict", () => {
  it("matches 409 and 412 only", () => {
    expect(isVersionConflict(new FhirRequestError(409, "x"))).toBe(true);
    expect(isVersionConflict(new FhirRequestError(412, "x"))).toBe(true);
    expect(isVersionConflict(new FhirRequestError(400, "x"))).toBe(false);
    expect(isVersionConflict(new Error("x"))).toBe(false);
  });
});

describe("binaryImageUrl (spec 07 F3)", () => {
  it("serves a Binary reference through the proxy, and nothing else", () => {
    expect(binaryImageUrl("Binary/abc-123")).toBe("/api/fhir/Binary/abc-123");
    expect(binaryImageUrl("Binary/../Patient/1")).toBeNull();
    expect(binaryImageUrl("https://evil.example/Binary/1")).toBeNull();
    expect(binaryImageUrl("Patient/1")).toBeNull();
    expect(binaryImageUrl(null)).toBeNull();
  });
});
