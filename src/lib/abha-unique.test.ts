import { afterEach, describe, expect, it, vi } from "vitest";

import { ABHA_SYSTEM } from "./abha";
import { AbhaTakenError, abhaClaims, alreadyRegisteredText, otherHolder } from "./abha-unique";
import { buildAbhaHolderUrl, findAbhaHolder } from "./fhir-client";
import { checkAbhaClaims } from "./fhir-proxy";
import { MRN_SYSTEM, type FhirPatient } from "./patient";

const withAbha = (abha: string, extra: Partial<FhirPatient> = {}): FhirPatient => ({
  resourceType: "Patient",
  identifier: [
    { system: MRN_SYSTEM, value: "SWC-0777" },
    { system: ABHA_SYSTEM, value: abha },
  ],
  ...extra,
});
const eliseo: FhirPatient & { id: string } = {
  resourceType: "Patient",
  id: "p-eliseo",
  name: [{ text: "Eliseo Nader" }],
  identifier: [
    { system: MRN_SYSTEM, value: "SWC-0612" },
    { system: ABHA_SYSTEM, value: "eliseo.nader@sbx" },
  ],
};

describe("one ABHA, one patient (spec 12 0.3)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("finds the ABHA a Patient write saves: create, update, and each Bundle entry", () => {
    expect(abhaClaims("POST", "Patient", withAbha("jody.monahan@sbx"))).toEqual([
      { abha: "jody.monahan@sbx", patientId: null },
    ]);
    expect(abhaClaims("PUT", "Patient/p1", withAbha("jody.monahan@sbx"))).toEqual([
      { abha: "jody.monahan@sbx", patientId: "p1" },
    ]);
    expect(abhaClaims("PUT", "Patient/p1", { resourceType: "Patient" })).toEqual([]);
    expect(abhaClaims("POST", "Observation", withAbha("x@sbx"))).toEqual([]);
    const bundle = {
      resourceType: "Bundle",
      type: "transaction",
      entry: [
        { resource: { resourceType: "Binary" }, request: { method: "POST", url: "Binary" } },
        { resource: withAbha("eunice.fay@sbx"), request: { method: "PUT", url: "Patient/p2" } },
        {
          resource: withAbha("lindsay.zieme@sbx"),
          request: { method: "POST", url: "Patient" },
        },
      ],
    };
    expect(abhaClaims("POST", "", bundle)).toEqual([
      { abha: "eunice.fay@sbx", patientId: "p2" },
      { abha: "lindsay.zieme@sbx", patientId: null },
    ]);
  });

  it("another holder is anyone but the patient being saved", () => {
    expect(otherHolder([eliseo], "p-eliseo")).toBeNull();
    expect(otherHolder([eliseo], null)).toBe(eliseo);
    expect(otherHolder([], null)).toBeNull();
    expect(alreadyRegisteredText(eliseo)).toBe("Already registered: Eliseo Nader · SWC-0612");
    expect(new AbhaTakenError(eliseo).message).toBe("Already registered: Eliseo Nader · SWC-0612");
  });

  it("the form asks once, by the ABHA identifier, for name and MRN only", async () => {
    expect(decodeURIComponent(buildAbhaHolderUrl(["eliseo.nader@sbx"]))).toBe(
      `/api/fhir/Patient?identifier=${ABHA_SYSTEM}|eliseo.nader@sbx&_elements=name,identifier&_count=5`,
    );
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ resourceType: "Bundle", entry: [{ resource: eliseo }] }), {
          status: 200,
        }),
    );
    vi.stubGlobal("fetch", fetchMock);
    expect(await findAbhaHolder("eliseo.nader@sbx", null)).toEqual(eliseo);
    expect(await findAbhaHolder("eliseo.nader@sbx", "p-eliseo")).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("the proxy refuses an ABHA held by another patient, by its address or its number", async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        calls.push(decodeURIComponent(url));
        return new Response(
          JSON.stringify({ resourceType: "Bundle", entry: [{ resource: eliseo }] }),
        );
      }),
    );
    // The number names the same person as the address.
    const refusal = await checkAbhaClaims(
      "POST",
      "Patient",
      withAbha("91-0000-0000-0001"),
      "https://fhir.example/r4",
      "Bearer t",
    );
    expect(refusal).toBe(
      "Already registered: Eliseo Nader · SWC-0612. An ABHA belongs to one patient.",
    );
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain(
      `identifier=${ABHA_SYSTEM}|91-0000-0000-0001,${ABHA_SYSTEM}|eliseo.nader@sbx`,
    );
    // Saving Eliseo himself is fine; a write without an ABHA asks nothing.
    expect(
      await checkAbhaClaims("PUT", "Patient/p-eliseo", eliseo, "https://fhir.example/r4", "t"),
    ).toBeNull();
    expect(
      await checkAbhaClaims("PUT", "Patient/p1", { resourceType: "Patient" }, "https://x", "t"),
    ).toBeNull();
    expect(calls).toHaveLength(2);
  });
});
