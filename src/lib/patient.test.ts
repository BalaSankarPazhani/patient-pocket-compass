import { describe, expect, it } from "vitest";

import {
  patientPhotoSrc,
  buildPatientResource,
  createPatientFormSchema,
  isSubsetted,
  patientDisplayName,
  patientSortKey,
  sortPatientsByName,
  patientInitials,
  patientToFormValues,
  patientVersionId,
  type FhirPatient,
} from "./patient";

const schema = createPatientFormSchema("2026-11-18");
const valid = {
  initials: "",
  given: "Mary Anne",
  family: "Fernandes",
  gender: "female",
  birthDate: "1984-03-12",
};

describe("patient form validation", () => {
  it("accepts a complete patient", () => {
    expect(schema.safeParse(valid).success).toBe(true);
  });

  it("requires a given name; family name is optional", () => {
    expect(schema.safeParse({ ...valid, given: "  " }).success).toBe(false);
    expect(schema.safeParse({ ...valid, family: "" }).success).toBe(true);
    expect(schema.safeParse({ ...valid, family: "  " }).success).toBe(true);
    expect(schema.safeParse({ ...valid, family: "Iyer2" }).success).toBe(false);
  });

  it("accepts optional initials of 1–6 letters and dots", () => {
    for (const initials of ["", "G.", "S.R.", "KR", "M"]) {
      expect(schema.safeParse({ ...valid, initials }).success).toBe(true);
    }
    for (const initials of ["...", "S.R.K.M.", "S R", "G1", "G-"]) {
      expect(schema.safeParse({ ...valid, initials }).success).toBe(false);
    }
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
      initials: "",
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
      { initials: "", given: "New", family: "Person", gender: "other", birthDate: "1971-02-02" },
      existing,
    );
    expect(r.id).toBe("abc-123");
    expect(r["telecom"]).toEqual(existing["telecom"]);
    expect(r.name?.[0]).toEqual({
      use: "official",
      given: ["New"],
      family: "Person",
      text: "New Person",
    });
    expect(r.gender).toBe("other");
    expect(r.birthDate).toBe("1971-02-02");
  });
});

describe("Indian names (initials, optional family)", () => {
  const base = { gender: "female" as const, birthDate: "1974-04-15" };
  const build = (initials: string, given: string, family: string, existing?: FhirPatient) =>
    buildPatientResource({ ...base, initials, given, family }, existing);

  it("initial + single name: text carries the initial, no family, initial not in given", () => {
    const name = build("M.", "Maragatham", "").name?.[0];
    expect(name).toEqual({ use: "official", text: "M. Maragatham", given: ["Maragatham"] });
    expect(name).not.toHaveProperty("family");
  });

  it("given + family: text is given then family", () => {
    expect(build("", "Fathima", "Beevi").name?.[0]).toEqual({
      use: "official",
      text: "Fathima Beevi",
      given: ["Fathima"],
      family: "Beevi",
    });
  });

  it("initial + given + family", () => {
    expect(build("G.", "Subramania", "Iyer").name?.[0]).toEqual({
      use: "official",
      text: "G. Subramania Iyer",
      given: ["Subramania"],
      family: "Iyer",
    });
  });

  it("keeps an initial the user typed into the given field as a given part", () => {
    expect(build("", "S. Nikhil", "").name?.[0]?.given).toEqual(["S.", "Nikhil"]);
  });

  it("editing a Synthea patient leaves its name untouched when the name is unchanged", () => {
    const synthea: FhirPatient = {
      resourceType: "Patient",
      id: "4f083ce3",
      name: [
        { use: "official", family: "Walter", given: ["Ezekiel", "Leslie"], prefix: ["Mr."] },
        { use: "maiden", family: "Old" },
      ],
      gender: "male",
      birthDate: "1950-01-01",
    };
    const form = patientToFormValues(synthea);
    expect(form).toMatchObject({ initials: "", given: "Ezekiel Leslie", family: "Walter" });
    const r = buildPatientResource(
      { ...form, gender: "male", birthDate: "1950-01-02", given: " Ezekiel  Leslie " },
      synthea,
    );
    expect(r.name).toEqual(synthea.name);
    expect(r.birthDate).toBe("1950-01-02");
  });

  it("round-trips initials through name.text when editing", () => {
    const saved = build("G.", "Subramania", "Iyer");
    expect(patientToFormValues(saved)).toMatchObject({
      initials: "G.",
      given: "Subramania",
      family: "Iyer",
    });
    // Unchanged on re-save, so name[0] is the stored one.
    const again = buildPatientResource(
      { ...base, initials: "G.", given: "Subramania", family: "Iyer" },
      saved,
    );
    expect(again.name?.[0]).toBe(saved.name?.[0]);
  });

  it("finds no initials when name.text does not end with the given and family names", () => {
    const p: FhirPatient = {
      resourceType: "Patient",
      name: [{ text: "Dr. Someone Else", given: ["Anu"], family: "Darshini" }],
    };
    expect(patientToFormValues(p).initials).toBe("");
  });

  it("displays name.text when present, else given + family", () => {
    expect(patientDisplayName(build("M.", "Maragatham", ""))).toBe("M. Maragatham");
    expect(
      patientDisplayName({
        resourceType: "Patient",
        name: [{ given: ["Eunice", "Diann"], family: "Fay" }],
      }),
    ).toBe("Eunice Diann Fay");
    expect(patientDisplayName({ resourceType: "Patient", name: [{ text: "  " }] })).toBe(
      "Unnamed patient",
    );
  });

  it("avatar initials: given + family letters, or two given letters without a family", () => {
    expect(patientInitials(build("M.", "Maragatham", ""))).toBe("MA");
    expect(patientInitials(build("G.", "Subramania", "Iyer"))).toBe("SI");
    expect(patientInitials(build("S.", "Nikhil Kumar", ""))).toBe("NI");
    expect(patientInitials({ resourceType: "Patient" })).toBe("?");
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

describe("sorting patients by name", () => {
  const p = (text: string, id = text): FhirPatient => ({
    resourceType: "Patient",
    id,
    name: [{ text }],
  });

  it("ignores initials and case", () => {
    expect(patientSortKey(p("M. Maragatham"))).toBe("maragatham");
    expect(patientSortKey(p("K.R. Senthil Kumar"))).toBe("senthil kumar");
    expect(patientSortKey(p("Lakshmi S."))).toBe("lakshmi");
    expect(patientSortKey(p("Aditya Varma"))).toBe("aditya varma");
  });

  it("keeps a name made only of initials", () => {
    expect(patientSortKey(p("A. B."))).toBe("a. b.");
  });

  it("sorts across given/family names too", () => {
    const fromParts: FhirPatient = {
      resourceType: "Patient",
      id: "x",
      name: [{ given: ["zoe"], family: "Adams" }],
    };
    const sorted = sortPatientsByName([
      p("V. Joseph"),
      p("aishwarya Nair"),
      fromParts,
      p("M. Maragatham"),
      p("Fathima Beevi"),
    ]);
    expect(sorted.map((x) => x.id)).toEqual([
      "aishwarya Nair",
      "Fathima Beevi",
      "V. Joseph",
      "M. Maragatham",
      "x",
    ]);
  });

  it("keeps equal names in their original order", () => {
    const sorted = sortPatientsByName([p("Ravi", "2"), p("ravi", "1")]);
    expect(sorted.map((x) => x.id)).toEqual(["2", "1"]);
  });
});
