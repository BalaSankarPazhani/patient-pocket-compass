import { describe, expect, it } from "vitest";

import {
  patientPhotoSrc,
  buildPatientResource,
  createPatientFormSchema,
  isSubsetted,
  patientVersionId,
  type FhirPatient,
} from "./patient";

const schema = createPatientFormSchema("2026-11-18");
const valid = {
  given: "Mary Anne",
  family: "Fernandes",
  gender: "female",
  birthDate: "1984-03-12",
};

describe("patient form validation", () => {
  it("accepts a complete patient", () => {
    expect(schema.safeParse(valid).success).toBe(true);
  });

  it("requires given and family names", () => {
    expect(schema.safeParse({ ...valid, given: "  " }).success).toBe(false);
    expect(schema.safeParse({ ...valid, family: "" }).success).toBe(false);
  });

  it("only allows the four FHIR genders", () => {
    for (const g of ["male", "female", "other", "unknown"]) {
      expect(schema.safeParse({ ...valid, gender: g }).success).toBe(true);
    }
    expect(schema.safeParse({ ...valid, gender: "" }).success).toBe(false);
    expect(schema.safeParse({ ...valid, gender: "M" }).success).toBe(false);
  });

  it("requires a real YYYY-MM-DD birth date that is not in the future", () => {
    expect(schema.safeParse({ ...valid, birthDate: "12/03/1984" }).success).toBe(false);
    expect(schema.safeParse({ ...valid, birthDate: "1984-02-30" }).success).toBe(false);
    expect(schema.safeParse({ ...valid, birthDate: "2026-11-19" }).success).toBe(false);
    expect(schema.safeParse({ ...valid, birthDate: "2026-11-18" }).success).toBe(true);
  });
});

describe("FHIR Patient resource", () => {
  it("uses name[0].given array, name[0].family string, gender and birthDate", () => {
    const r = buildPatientResource({
      given: " Mary  Anne ",
      family: " Fernandes ",
      gender: "female",
      birthDate: "1984-03-12",
    });
    expect(r.resourceType).toBe("Patient");
    expect(r.id).toBeUndefined();
    expect(r.name?.[0]?.given).toEqual(["Mary", "Anne"]);
    expect(r.name?.[0]?.family).toBe("Fernandes");
    expect(r.gender).toBe("female");
    expect(r.birthDate).toBe("1984-03-12");
  });

  it("keeps the id and other fields when editing", () => {
    const existing: FhirPatient = {
      resourceType: "Patient",
      id: "abc-123",
      meta: { versionId: "2" },
      telecom: [{ system: "phone", value: "555" }],
      name: [{ use: "official", given: ["Old"], family: "Name", text: "Old Name" }],
      gender: "male",
      birthDate: "1970-01-01",
    };
    const r = buildPatientResource(
      { given: "New", family: "Person", gender: "other", birthDate: "1971-02-02" },
      existing,
    );
    expect(r.id).toBe("abc-123");
    expect(r["telecom"]).toEqual(existing["telecom"]);
    expect(r.name?.[0]).toEqual({ use: "official", given: ["New"], family: "Person" });
    expect(r.gender).toBe("other");
    expect(r.birthDate).toBe("1971-02-02");
  });
});

describe("patientVersionId", () => {
  it("reads meta.versionId, or undefined when the server sent none", () => {
    expect(patientVersionId({ resourceType: "Patient", meta: { versionId: "3" } })).toBe("3");
    expect(patientVersionId({ resourceType: "Patient" })).toBeUndefined();
  });
});

describe("isSubsetted", () => {
  it("spots the SUBSETTED tag that _elements searches add", () => {
    const tag = {
      system: "http://terminology.hl7.org/CodeSystem/v3-ObservationValue",
      code: "SUBSETTED",
    };
    expect(isSubsetted({ resourceType: "Patient", meta: { tag: [tag] } })).toBe(true);
    expect(isSubsetted({ resourceType: "Patient", meta: { versionId: "1" } })).toBe(false);
    expect(isSubsetted({ resourceType: "Patient" })).toBe(false);
  });
});

describe("patientPhotoSrc", () => {
  const withPhoto = (url?: string) => ({
    resourceType: "Patient" as const,
    ...(url === undefined ? {} : { photo: [{ url }] }),
  });

  it("loads the clinic's own photos from this app's /photos/ path", () => {
    expect(
      patientPhotoSrc(withPhoto("https://phoenix-clinic.lovable.app/photos/eunice-fay.webp")),
    ).toBe("/photos/eunice-fay.webp");
  });

  it("uses any other http(s) URL as-is", () => {
    expect(patientPhotoSrc(withPhoto("https://example.org/a.jpg"))).toBe(
      "https://example.org/a.jpg",
    );
  });

  it("returns null when there is no usable photo", () => {
    expect(patientPhotoSrc(withPhoto())).toBeNull();
    expect(patientPhotoSrc(withPhoto("not a url"))).toBeNull();
    expect(patientPhotoSrc(withPhoto("javascript:alert(1)"))).toBeNull();
    expect(patientPhotoSrc(withPhoto("data:image/png;base64,AAAA"))).toBeNull();
  });
});
