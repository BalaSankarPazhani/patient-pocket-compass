import { afterEach, describe, expect, it, vi } from "vitest";

import {
  binaryImageUrl,
  FhirRequestError,
  buildFollowUpsToBookUrl,
  buildPatientSearchUrl,
  buildRegisterPhonesUrl,
  buildRegisterRowsUrl,
  mobileEndMatches,
  searchPatients,
  buildPatientsByIdUrl,
  clinicMessage,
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
    expect(url.searchParams.get("_elements")).toBe(
      "name,gender,birthDate,photo,identifier,telecom",
    );
    expect(url.searchParams.get("name")).toBe("ma");
    expect(url.searchParams.get("_sort")).toBe("given,_id");
    expect(url.searchParams.get("_total")).toBe("accurate");
  });

  it("searches the MRN for SWC-…, with or without the dash, and the name otherwise", () => {
    const params = (term: string) => new URL(buildPatientSearchUrl(term), "http://x").searchParams;
    expect(params("swc412").get("identifier")).toBe(
      "https://phoenix-clinic.lovable.app/mrn|SWC-0412",
    );
    expect(params("SWC-0412").get("name")).toBeNull();
    expect(params("SWC-").get("identifier")).toBeNull();
    expect(params("Swathi").get("name")).toBe("Swathi");
  });

  it("lists Swasthya's own patients only (spec 10 C3)", () => {
    for (const term of ["", "ma", "swc412", "9876543210"]) {
      const params = new URL(buildPatientSearchUrl(term), "http://x").searchParams;
      expect(params.get("organization.identifier")).toBe(
        "https://phoenix-clinic.lovable.app/id|swasthya-clinic",
      );
    }
    for (const url of [buildRegisterPhonesUrl(), buildRegisterRowsUrl(["a", "b"])]) {
      expect(new URL(url, "http://x").searchParams.get("organization.identifier")).toBe(
        "https://phoenix-clinic.lovable.app/id|swasthya-clinic",
      );
    }
  });

  it("searches all 10 digits of a mobile exactly on the server", () => {
    const params = new URL(buildPatientSearchUrl("98765 43210"), "http://x").searchParams;
    expect(params.get("phone")).toBe("+919876543210");
    expect(params.get("name")).toBeNull();
  });

  it("finds the last 4+ digits among the register's numbers, then fetches those rows", async () => {
    const urls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        urls.push(url);
        const params = new URL(url, "http://x").searchParams;
        const body =
          params.get("_elements") === "telecom"
            ? {
                resourceType: "Bundle",
                entry: [
                  {
                    resource: {
                      resourceType: "Patient",
                      id: "p1",
                      telecom: [{ system: "phone", value: "+919876543210" }],
                    },
                  },
                  {
                    resource: {
                      resourceType: "Patient",
                      id: "p2",
                      telecom: [{ system: "phone", value: "+919000003210" }],
                    },
                  },
                  {
                    resource: {
                      resourceType: "Patient",
                      id: "p3",
                      telecom: [{ system: "email", value: "x3210@example.com" }],
                    },
                  },
                  { resource: { resourceType: "Patient", id: "p4" } },
                ],
              }
            : {
                resourceType: "Bundle",
                entry: (params.get("_id") ?? "")
                  .split(",")
                  .map((id) => ({ resource: { resourceType: "Patient", id } })),
              };
        return new Response(JSON.stringify(body), { status: 200 });
      }),
    );
    expect(
      mobileEndMatches(
        [{ id: "x", telecom: [{ system: "phone", value: "+915000000101" }] }],
        "0101",
      ),
    ).toEqual(["x"]);
    const page = await searchPatients({ name: "3210" });
    expect(page.patients.map((p) => p.id)).toEqual(["p1", "p2"]);
    expect(page.nextUrl).toBeNull();
    expect(page.total).toBe(2);
    expect(urls).toHaveLength(2);
    expect(new URL(urls[1]!, "http://x").searchParams.get("_id")).toBe("p1,p2");
    vi.unstubAllGlobals();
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

describe("clinicMessage (spec 09c F: no internal ids on screen)", () => {
  it("drops HAPI codes, record references and ids from server messages", () => {
    expect(
      clinicMessage(
        "HAPI-0989: Trying to update Patient/8f2c1d9e-1111-4222-8333-944455556666/_history/3 but this is not the current version",
      ),
    ).toBe("Trying to update the record but this is not the current version");
    expect(clinicMessage("Failed in partition 'd012e8fb-bc19-4519-885e-669100026505-2'")).toBe(
      "Failed in partition '…'",
    );
    expect(clinicMessage("Your role can't read Condition.")).toBe(
      "Your role can't read Condition.",
    );
  });
});

describe("follow-up call list URLs (spec 10a)", () => {
  it("leaves room on the page for the included patients (HAPI counts them against _count)", () => {
    const url = new URL(buildFollowUpsToBookUrl(), "http://x");
    expect(url.searchParams.get("_count")).toBe("500");
    expect(url.searchParams.get("_include")).toBe("Appointment:patient");
  });
  it("fetches patients the include left out by id, with the same elements", () => {
    const url = new URL(buildPatientsByIdUrl(["a", "b"]), "http://x");
    expect(url.pathname).toBe("/api/fhir/Patient");
    expect(url.searchParams.get("_id")).toBe("a,b");
    expect(url.searchParams.get("_elements")).toBe(
      "name,gender,birthDate,photo,identifier,telecom",
    );
  });
});
