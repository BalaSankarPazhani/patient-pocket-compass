import { describe, expect, it } from "vitest";

import { scrubWith, tenantSegments } from "./fhir.mjs";

// A made-up tenant: the test never names the real one, and asserts only on absence.
const TENANT = "Zq7tenantfixture0000000000000001";
const BASE = `https://fhir.example/fhir/${TENANT}`;

describe("scrubWith", () => {
  it("removes the base URL (either scheme) and the bare tenant segment", () => {
    const out = scrubWith(
      `POST / -> HTTP 400: Unknown search parameter "x" in tenant "${TENANT}" (see http://fhir.example/fhir/${TENANT}/Patient)`,
      BASE,
    );
    expect(out.includes(TENANT)).toBe(false);
    expect(out).toContain('in tenant "<tenant>"');
    expect(out).toContain("(see <FHIR>/Patient)");
  });

  it("leaves generic and short path words alone", () => {
    expect(tenantSegments("https://fhir.example/fhir/R4")).toEqual([]);
    expect(scrubWith("fhir R4", "https://fhir.example/fhir/R4")).toBe("fhir R4");
  });
});
