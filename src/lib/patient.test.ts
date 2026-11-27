import { describe, expect, it } from "vitest";

import {
  BIRTHDATE_ESTIMATED_URL,
  lastVisitText,
  sexAgeText,
  ageInYears,
  formatBirthDate,
  formatMobile,
  isBirthDateEstimated,
  maskMobile,
  parseBirthDate,
  patientAgeText,
  patientEmail,
  patientMobile,
  patientMrn,
  patientSearchTerm,
  birthAndAgeText,
  patientPhotoSrc,
  buildPatientPhotoTransaction,
  buildPatientResource,
  isOwnPhoto,
  photoConsentTitle,
  createPatientFormSchema,
  isSubsetted,
  patientDisplayName,
  patientSortKey,
  sortPatientsByName,
  patientInitials,
  patientToFormValues,
  patientVersionId,
  type FhirPatient,
  tokenInitials,
  tokenWithInitials,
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

describe("address and ABHA (spec 10 D1)", () => {
  const schema = createPatientFormSchema("2026-11-18");
  it("validates the demo ABHA and stores it normalised", () => {
    const ok = schema.safeParse({ ...valid, abha: " Eliseo.Nader@SBX " });
    expect(ok.success && ok.data.abha).toBe("eliseo.nader@sbx");
    const num = schema.safeParse({ ...valid, abha: "91 0000 0000 0001" });
    expect(num.success && num.data.abha).toBe("91-0000-0000-0001");
    const real = schema.safeParse({ ...valid, abha: "eliseo@abdm" });
    expect(real.success).toBe(false);
    expect(!real.success && real.error.issues[0]!.message).toBe("Demo: use name@sbx");
    expect(schema.safeParse({ ...valid, abha: "" }).success).toBe(true);
  });

  it("writes the ABHA identifier beside the MRN, and removes only it when cleared", () => {
    const base = { ...valid, gender: "male" as const };
    const existing: FhirPatient = {
      resourceType: "Patient",
      id: "p1",
      identifier: [{ system: "https://phoenix-clinic.lovable.app/mrn", value: "SWC-0412" }],
    };
    const linked = buildPatientResource({ ...base, abha: "eliseo.nader@sbx" }, existing);
    expect(linked.identifier).toEqual([
      { system: "https://phoenix-clinic.lovable.app/mrn", value: "SWC-0412" },
      { system: "https://phoenix-clinic.lovable.app/id/abha-demo", value: "eliseo.nader@sbx" },
    ]);
    expect(patientToFormValues(linked).abha).toBe("eliseo.nader@sbx");
    expect(buildPatientResource({ ...base, abha: "" }, linked).identifier).toEqual(
      existing.identifier,
    );
  });

  it("keeps a structured address read the same, replaces it when changed, removes it when cleared", () => {
    const base = { ...valid, gender: "male" as const };
    const structured = {
      line: ["12 Rue Romain Rolland"],
      city: "Puducherry",
      postalCode: "605001",
    };
    const existing: FhirPatient = { resourceType: "Patient", id: "p1", address: [structured] };
    const shown = patientToFormValues(existing).address;
    expect(shown).toBe("12 Rue Romain Rolland, Puducherry, 605001");
    expect(buildPatientResource({ ...base, address: shown }, existing).address).toEqual([
      structured,
    ]);
    expect(
      buildPatientResource({ ...base, address: "Auroville, Tamil Nadu 605101" }, existing).address,
    ).toEqual([{ use: "home", text: "Auroville, Tamil Nadu 605101" }]);
    expect(buildPatientResource({ ...base, address: "" }, existing).address).toBeUndefined();
    expect(buildPatientResource({ ...base, address: "Auroville" }).address).toEqual([
      { use: "home", text: "Auroville" },
    ]);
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

  it("makes a new patient Swasthya's, and never moves an existing one (spec 10 C3)", () => {
    const clinic = { reference: "Organization/org-1", display: "Swasthya Clinic" };
    const values = {
      initials: "",
      given: "Mary",
      family: "",
      gender: "female" as const,
      birthDate: "1984-03-12",
    };
    expect(
      buildPatientResource(values, undefined, "2026-11-23", clinic).managingOrganization,
    ).toEqual(clinic);
    const other = { reference: "Organization/elsewhere" };
    const existing: FhirPatient = {
      resourceType: "Patient",
      id: "p1",
      managingOrganization: other,
    };
    expect(
      buildPatientResource(values, existing, "2026-11-23", clinic).managingOrganization,
    ).toEqual(other);
    expect(buildPatientResource(values).managingOrganization).toBeUndefined();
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

  it("falls back to name.text when there is no given or family name (spec 10a)", () => {
    const text = (t: string): FhirPatient => ({ resourceType: "Patient", name: [{ text: t }] });
    expect(patientInitials(text("G. Senthil"))).toBe("GS");
    expect(patientInitials(text("Revathi"))).toBe("RE");
    expect(patientInitials(text(" . "))).toBe("?");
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

describe("contact details", () => {
  const base = { ...valid, gender: "female" as const };

  it("validates an Indian mobile (10 digits, 6–9) and a simple email; both optional", () => {
    expect(schema.safeParse({ ...valid, mobile: "", email: "" }).success).toBe(true);
    expect(schema.safeParse({ ...valid, mobile: "98765 43210" }).success).toBe(true);
    expect(schema.safeParse({ ...valid, mobile: "+91 98765 43210" }).success).toBe(true);
    expect(schema.safeParse({ ...valid, mobile: "58765 43210" }).success).toBe(false);
    expect(schema.safeParse({ ...valid, mobile: "98765" }).success).toBe(false);
    expect(schema.safeParse({ ...valid, email: "name@example.com" }).success).toBe(true);
    expect(schema.safeParse({ ...valid, email: "name@example" }).success).toBe(false);
    const parsed = schema.parse({ ...valid, mobile: "98765-43210", email: " A.B@Example.COM " });
    expect(parsed.mobile).toBe("9876543210");
    expect(parsed.email).toBe("a.b@example.com");
  });

  it("stores telecom: mobile as +91…, email; keeps other contact points", () => {
    const r = buildPatientResource({ ...base, mobile: "9876543210", email: "a@example.com" });
    expect(r.telecom).toEqual([
      { system: "phone", use: "mobile", value: "+919876543210" },
      { system: "email", value: "a@example.com" },
    ]);
    const existing: FhirPatient = {
      resourceType: "Patient",
      id: "s1",
      telecom: [{ system: "phone", value: "555-123-4567", use: "home" }],
    };
    const edited = buildPatientResource({ ...base, mobile: "9876543210", email: "" }, existing);
    expect(edited.telecom).toEqual([
      { system: "phone", value: "555-123-4567", use: "home" },
      { system: "phone", use: "mobile", value: "+919876543210" },
    ]);
    const cleared = buildPatientResource({ ...base, mobile: "", email: "" }, edited);
    expect(cleared.telecom).toEqual([{ system: "phone", value: "555-123-4567", use: "home" }]);
    expect(buildPatientResource({ ...base, mobile: "", email: "" }).telecom).toBeUndefined();
  });

  it("formats and masks mobiles; reads them back into the form", () => {
    expect(formatMobile("+919876543210")).toBe("+91 98765 43210");
    expect(maskMobile("+919876543210")).toBe("+91 ••••• •3210");
    const p: FhirPatient = {
      resourceType: "Patient",
      telecom: [
        { system: "phone", use: "mobile", value: "+919876543210" },
        { system: "email", value: "a@example.com" },
      ],
    };
    expect(patientMobile(p)).toBe("+919876543210");
    expect(patientEmail(p)).toBe("a@example.com");
    expect(patientToFormValues(p)).toMatchObject({ mobile: "9876543210", email: "a@example.com" });
  });

  it("lets a stored mobile outside 6–9 be saved back unchanged, but not a new one", () => {
    const stored = "5000000101"; // the demo's 5-series, as the form shows "+915000000101"
    const edit = createPatientFormSchema("2026-11-18", undefined, stored);
    const values = { ...valid, mobile: stored };
    expect(edit.safeParse(values).success).toBe(true);
    expect(edit.safeParse({ ...values, mobile: "+91 50000 00101" }).success).toBe(true);
    expect(edit.safeParse({ ...values, mobile: "5000000102" }).success).toBe(false);
    expect(edit.safeParse({ ...values, mobile: "9876543210" }).success).toBe(true);
    expect(createPatientFormSchema("2026-11-18").safeParse(values).success).toBe(false);
  });

  it("tells an MRN search from a name search", () => {
    expect(patientSearchTerm(" SWC-0412 ")).toEqual({ by: "mrn", value: "SWC-0412" });
    expect(patientSearchTerm("swc412")).toEqual({ by: "mrn", value: "SWC-0412" });
    expect(patientSearchTerm("Swc-7")).toEqual({ by: "mrn", value: "SWC-0007" });
    expect(patientSearchTerm("SWC")).toBeNull();
    expect(patientSearchTerm("")).toBeNull();
    expect(patientSearchTerm("Swathi")).toEqual({ by: "name", value: "Swathi" });
    expect(patientSearchTerm("SWC-04123")).toEqual({ by: "name", value: "SWC-04123" });
  });

  it("tells a mobile search: all 10 digits exactly, or the last 4 to 9 (spec 10 C3)", () => {
    for (const typed of ["9876543210", "+91 98765 43210", "098765-43210", "919876543210"]) {
      expect(patientSearchTerm(typed)).toEqual({ by: "mobile", value: "+919876543210" });
    }
    expect(patientSearchTerm("3210")).toEqual({ by: "mobile-end", value: "3210" });
    expect(patientSearchTerm("543210")).toEqual({ by: "mobile-end", value: "543210" });
    expect(patientSearchTerm("321")).toBeNull();
    expect(patientSearchTerm("12345678901234")).toBeNull();
  });

  it("writes the date of birth with the age", () => {
    const exact: FhirPatient = { resourceType: "Patient", birthDate: "1984-03-12" };
    expect(birthAndAgeText(exact, "2026-11-23")).toBe("12 Mar 1984 · 42 y");
    const estimated: FhirPatient = {
      resourceType: "Patient",
      birthDate: "1967",
      _birthDate: {
        extension: [{ url: BIRTHDATE_ESTIMATED_URL, valueBoolean: true }],
      },
    };
    expect(birthAndAgeText(estimated, "2026-11-23")).toBe("about 1967 · ~59 y");
    expect(birthAndAgeText({ resourceType: "Patient" }, "2026-11-23")).toBe("—");
  });

  it("reads the clinic MRN, and nothing for other identifiers", () => {
    const p: FhirPatient = {
      resourceType: "Patient",
      identifier: [
        { system: "https://github.com/synthetichealth/synthea", value: "abc" },
        { system: "https://phoenix-clinic.lovable.app/mrn", value: "SWC-0412" },
      ],
    };
    expect(patientMrn(p)).toBe("SWC-0412");
    expect(patientMrn({ identifier: [{ system: "urn:x", value: "1" }] })).toBeNull();
    expect(patientMrn({})).toBeNull();
  });
});

describe("partial and estimated birth dates", () => {
  const TODAY = "2026-11-19";
  const female = { ...valid, gender: "female" as const };
  const ext = { url: BIRTHDATE_ESTIMATED_URL, valueBoolean: true };
  const estimated: FhirPatient = {
    resourceType: "Patient",
    id: "e1",
    name: [{ text: "Murugan", given: ["Murugan"] }],
    gender: "male",
    birthDate: "1951",
    _birthDate: { extension: [ext] },
  };

  it("parses YYYY, YYYY-MM and YYYY-MM-DD", () => {
    expect(parseBirthDate("1951")).toEqual({ year: 1951, month: null, day: null });
    expect(parseBirthDate("1951-03")).toEqual({ year: 1951, month: 3, day: null });
    expect(parseBirthDate("1951-03-09")).toEqual({ year: 1951, month: 3, day: 9 });
    expect(parseBirthDate("1951-13")).toBeNull();
    expect(parseBirthDate("1951-02-30")).toBeNull();
    expect(parseBirthDate("03/1951")).toBeNull();
  });

  it("works out ages from partial dates", () => {
    expect(ageInYears("1951", TODAY)).toBe(75);
    expect(ageInYears("1951", "2026-01-01")).toBe(75);
    expect(ageInYears("1951-12", TODAY)).toBe(74);
    expect(ageInYears("1951-11", TODAY)).toBe(75);
    expect(ageInYears("1951-11-20", TODAY)).toBe(74);
    expect(ageInYears("2027", TODAY)).toBeNull();
  });

  it("displays ~75 and 'about 1951' only when estimated", () => {
    expect(patientAgeText(estimated, TODAY)).toBe("~75");
    const { _birthDate: _flag, ...unflagged } = estimated;
    expect(patientAgeText(unflagged, TODAY)).toBe("75");
    expect(formatBirthDate("1951", true)).toBe("about 1951");
    expect(formatBirthDate("1951")).toBe("1951");
    expect(formatBirthDate("1951-03")).toBe("Mar 1951");
    expect(formatBirthDate("1951-03-09")).toBe("9 Mar 1951");
    expect(isBirthDateEstimated(estimated)).toBe(true);
  });

  it("sorts partial dates by year then month (birth-year order of matches)", () => {
    const years = ["1951-03-09", "1950", "1951", "1951-01"].sort((a, b) => {
      const pa = parseBirthDate(a)!;
      const pb = parseBirthDate(b)!;
      return pa.year - pb.year || (pa.month ?? 0) - (pb.month ?? 0);
    });
    expect(years).toEqual(["1950", "1951", "1951-01", "1951-03-09"]);
  });

  it("'Age only: 75' in 2026 is stored as birthDate 1951 with the estimate flag", () => {
    const r = buildPatientResource(
      { ...female, birthMode: "age", age: "75", birthDate: "" },
      undefined,
      TODAY,
    );
    expect(r.birthDate).toBe("1951");
    expect(r._birthDate).toEqual({ extension: [ext] });
  });

  it("validates the age: whole years 0–120", () => {
    for (const age of ["0", "75", "120"]) {
      expect(schema.safeParse({ ...valid, birthMode: "age", age, birthDate: "" }).success).toBe(
        true,
      );
    }
    for (const age of ["", "-1", "121", "7.5", "seventy"]) {
      expect(schema.safeParse({ ...valid, birthMode: "age", age, birthDate: "" }).success).toBe(
        false,
      );
    }
  });

  it("round-trips an estimated patient through the form without moving the year", () => {
    const form = patientToFormValues(estimated, TODAY);
    expect(form).toMatchObject({ birthMode: "age", age: "75", birthDate: "" });
    const saved = buildPatientResource(
      { ...(form as typeof form & { gender: "male" }), family: "" },
      estimated,
      "2027-06-01",
    );
    // Age now reads 76 next year, so the unchanged form (75) is a deliberate change… unless
    // read on the same day: the same day keeps the stored year exactly.
    const sameDay = buildPatientResource(
      { ...(form as typeof form & { gender: "male" }) },
      estimated,
      TODAY,
    );
    expect(sameDay.birthDate).toBe("1951");
    expect(sameDay._birthDate).toEqual({ extension: [ext] });
    expect(saved.birthDate).toBe("1952");
  });

  it("switching to Exact date drops the flag; an exact patient never becomes an estimate", () => {
    const exact = buildPatientResource(
      { ...valid, gender: "male" as const, birthMode: "exact", birthDate: "1951-03-09" },
      estimated,
      TODAY,
    );
    expect(exact.birthDate).toBe("1951-03-09");
    expect(exact._birthDate).toBeUndefined();
    const { _birthDate: _ext, ...rest } = estimated;
    const plain: FhirPatient = { ...rest, birthDate: "1951-03-09" };
    const form = patientToFormValues(plain, TODAY);
    expect(form.birthMode).toBe("exact");
    const again = buildPatientResource(
      { ...(form as typeof form & { gender: "male" }) },
      plain,
      TODAY,
    );
    expect(again.birthDate).toBe("1951-03-09");
    expect(again._birthDate).toBeUndefined();
  });

  it("lets an edited patient keep a stored partial date in Exact mode", () => {
    const keep = createPatientFormSchema(TODAY, "1951-03");
    expect(keep.safeParse({ ...valid, birthDate: "1951-03" }).success).toBe(true);
    expect(schema.safeParse({ ...valid, birthDate: "1951-03" }).success).toBe(false);
  });
});

describe("token initials (spec 06 F)", () => {
  const named = (text: string): FhirPatient => ({ resourceType: "Patient", name: [{ text }] });
  it("takes the first letter of up to three words, counting single-letter initials", () => {
    expect(tokenInitials(named("Fathima Beevi"))).toBe("FB");
    expect(tokenInitials(named("M. Maragatham"))).toBe("MM");
    expect(tokenInitials(named("G. Subramania Iyer"))).toBe("GSI");
    expect(tokenInitials(named("K.R. Mohan"))).toBe("KRM");
    expect(tokenInitials(named("Clarinda Serena O'Connell Smith"))).toBe("CSO");
    expect(tokenInitials(named("aditya varma"))).toBe("AV");
    expect(tokenInitials({ resourceType: "Patient" })).toBe("");
  });
  it("writes the token with them", () => {
    expect(tokenWithInitials(14, named("Fathima Beevi"))).toBe("14 · FB");
    expect(tokenWithInitials(14, null)).toBe("14");
    expect(tokenWithInitials(null, named("Fathima Beevi"))).toBe("—");
  });
});

describe("patient photo with consent (spec 07 E)", () => {
  const photo = { contentType: "image/webp", base64: "UklGR" };
  const base = {
    photo,
    now: "2026-11-25T11:40:00+05:30",
    binaryPlaceholder: "b1",
    patientPlaceholder: "p1",
  };
  const fresh = { resourceType: "Patient" as const, name: [{ text: "Lakshmi ZZTest" }] };

  it("loads a Phoenix photo through the proxy", () => {
    expect(patientPhotoSrc({ resourceType: "Patient", photo: [{ url: "Binary/abc-1" }] })).toBe(
      "/api/fhir/Binary/abc-1",
    );
    expect(patientPhotoSrc({ resourceType: "Patient", photo: [{ url: "Binary/../x" }] })).toBe(
      null,
    );
  });

  it("creates the patient and the photo in one transaction, with the consent recorded", () => {
    const tx = buildPatientPhotoTransaction({ ...base, resource: fresh });
    expect(tx.type).toBe("transaction");
    expect(tx.entry.map((e) => `${e.request.method} ${e.request.url}`)).toEqual([
      "POST Binary",
      "POST Patient",
    ]);
    expect(tx.entry[0]).toMatchObject({
      fullUrl: "urn:uuid:b1",
      resource: { resourceType: "Binary", contentType: "image/webp", data: "UklGR" },
    });
    expect(tx.entry[1]!.resource!["photo"]).toEqual([
      {
        contentType: "image/webp",
        url: "urn:uuid:b1",
        title: "Photo taken with consent, 25 Nov 2026",
        creation: "2026-11-25T11:40:00+05:30",
      },
    ]);
    expect(photoConsentTitle("2026-11-20")).toBe("Photo taken with consent, 20 Nov 2026");
  });

  it("replacing a Phoenix photo deletes the old Binary; a published /photos/ file is never touched", () => {
    const own = {
      ...fresh,
      id: "p9",
      meta: { versionId: "3" },
      photo: [{ url: "Binary/old" }],
    };
    const tx = buildPatientPhotoTransaction({ ...base, resource: own, edited: own });
    expect(tx.entry.map((e) => e.request)).toEqual([
      { method: "POST", url: "Binary" },
      { method: "PUT", url: "Patient/p9", ifMatch: 'W/"3"' },
      { method: "DELETE", url: "Binary/old" },
    ]);
    const published = {
      ...own,
      photo: [{ url: "https://phoenix-clinic.lovable.app/photos/swc-0101.webp" }],
    };
    const tx2 = buildPatientPhotoTransaction({ ...base, resource: published, edited: published });
    expect(tx2.entry.map((e) => e.request.method)).toEqual(["POST", "PUT"]);
    expect(isOwnPhoto("Binary/x")).toBe(true);
    expect(isOwnPhoto("https://phoenix-clinic.lovable.app/photos/a.webp")).toBe(false);
  });
});

describe("the register's columns (spec 12 A6)", () => {
  const today = "2026-11-27";
  it("sex · age", () => {
    expect(
      sexAgeText({ resourceType: "Patient", gender: "female", birthDate: "1968-02-01" }, today),
    ).toBe("F · 58 y");
    expect(
      sexAgeText(
        {
          resourceType: "Patient",
          gender: "male",
          birthDate: "1951",
          _birthDate: { extension: [{ url: BIRTHDATE_ESTIMATED_URL, valueBoolean: true }] },
        } as FhirPatient,
        today,
      ),
    ).toBe("M · ~75 y");
    expect(sexAgeText({ resourceType: "Patient", gender: "female" }, today)).toBe("F");
    expect(sexAgeText({ resourceType: "Patient" }, today)).toBe("—");
  });

  it("last visit: day and month this year, the year before it, — for none", () => {
    expect(lastVisitText("2026-11-12T10:05:00+05:30", today)).toBe("12 Nov");
    // 23:00 UTC on 11 Nov is 12 Nov at the clinic.
    expect(lastVisitText("2026-11-11T23:00:00Z", today)).toBe("12 Nov");
    expect(lastVisitText("2025-09-11T10:00:00+05:30", today)).toBe("11 Sep 2025");
    expect(lastVisitText(null, today)).toBe("—");
  });
});
