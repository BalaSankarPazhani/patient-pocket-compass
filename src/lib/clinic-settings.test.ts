import { describe, expect, it } from "vitest";

import {
  DEFAULT_FEE_URL,
  DEFAULT_HOURS,
  PAYMENT_RECORDING_URL,
  REGISTRATION_SYSTEM,
  TAGLINE_URL,
  LETTERHEAD_BANNER_URL,
  PAYMENT_QR_URL,
  addressLine,
  buildClinicImageTransaction,
  buildClinicSaveTransaction,
  buildRemoveClinicImageTransaction,
  lastChangedText,
  readClinicImage,
  checkHours,
  checkLetterhead,
  checkLink,
  doctorLine,
  hoursLine,
  linkLabel,
  platformOf,
  printLink,
  readClinicSettings,
  readHours,
  readLetterhead,
  sameResource,
  toHoursOfOperation,
  withClinicSettings,
  withDoctorDetails,
  withHours,
  withLetterhead,
  type FhirLocation,
  type FhirOrganization,
  type FhirPractitioner,
  type Letterhead,
} from "./clinic-settings";

const org: FhirOrganization = {
  resourceType: "Organization",
  id: "clinic",
  meta: { versionId: "4" },
  name: "Swasthya Clinic",
  extension: [{ url: "https://example.org/other", valueCode: "keep-me" }],
};

describe("clinic settings", () => {
  it("payments are Off by default, and for anything unknown", () => {
    expect(readClinicSettings(org)).toEqual({ paymentMode: "off", defaultFee: null });
    expect(readClinicSettings(null)).toEqual({ paymentMode: "off", defaultFee: null });
    expect(
      readClinicSettings({
        ...org,
        extension: [{ url: PAYMENT_RECORDING_URL, valueCode: "everything" }],
      }).paymentMode,
    ).toBe("off");
  });

  it("stores the mode as valueCode and the fee as valueMoney INR, keeping other extensions", () => {
    const saved = withClinicSettings(org, { paymentMode: "amounts", defaultFee: 300 });
    expect(saved.extension).toEqual([
      { url: "https://example.org/other", valueCode: "keep-me" },
      { url: PAYMENT_RECORDING_URL, valueCode: "amounts" },
      { url: DEFAULT_FEE_URL, valueMoney: { value: 300, currency: "INR" } },
    ]);
    expect(saved.meta).toEqual({ versionId: "4" });
    expect(readClinicSettings(saved)).toEqual({ paymentMode: "amounts", defaultFee: 300 });
  });

  it("switching back to Off replaces the earlier values instead of adding more", () => {
    const amounts = withClinicSettings(org, { paymentMode: "amounts", defaultFee: 300 });
    const off = withClinicSettings(amounts, { paymentMode: "off", defaultFee: null });
    expect(off.extension).toEqual([
      { url: "https://example.org/other", valueCode: "keep-me" },
      { url: PAYMENT_RECORDING_URL, valueCode: "off" },
    ]);
  });
});

describe("letterhead (spec 07 D1)", () => {
  const doctor: FhirPractitioner = {
    resourceType: "Practitioner",
    id: "anu",
    meta: { versionId: "1" },
    identifier: [{ system: "https://phoenix-clinic.lovable.app/id", value: "anu-darshini" }],
    name: [{ use: "official", prefix: ["Dr."], given: ["Anu"], family: "Darshini" }],
  };
  const seededOrg: FhirOrganization = {
    ...org,
    address: [
      { text: "Pondicherry, India", city: "Pondicherry", state: "Puducherry", country: "IN" },
    ],
  };
  const letterhead: Letterhead = {
    name: "Swasthya Clinic",
    shortName: "Swasthya",
    tagline: "Family medicine, White Town",
    addressLines: ["7, Kolam Street (demo)", "White Town"],
    city: "Puducherry",
    postalCode: "605001",
    state: "Puducherry",
    phone: "",
    email: "",
    website: "https://swasthya-clinic.example",
    social: ["https://www.instagram.com/test.only", "https://maps.app.goo.gl/abc"],
    doctorName: "Dr. Anu Darshini",
    qualifications: ["MBBS", "MD (General Medicine)"],
    registration: "DEMO-0001",
  };

  it("reads an unconfigured clinic as just its name and doctor", () => {
    const l = readLetterhead({ organization: seededOrg, doctor, location: null });
    expect(l).toMatchObject({
      name: "Swasthya Clinic",
      shortName: "",
      tagline: "",
      addressLines: [],
      city: "Pondicherry",
      website: "",
      social: [],
      doctorName: "Dr. Anu Darshini",
      qualifications: [],
      registration: "",
    });
    expect(readLetterhead(null).name).toBe("");
  });

  it("stores it in standard elements: alias, address, telecom ranks; tagline as an extension", () => {
    const saved = withLetterhead(seededOrg, letterhead);
    expect(saved["alias"]).toEqual(["Swasthya"]);
    expect(saved["address"]).toEqual([
      {
        use: "work",
        line: ["7, Kolam Street (demo)", "White Town"],
        city: "Puducherry",
        postalCode: "605001",
        state: "Puducherry",
        country: "IN",
      },
    ]);
    expect(saved["telecom"]).toEqual([
      { system: "url", value: "https://swasthya-clinic.example", rank: 1 },
      { system: "url", value: "https://www.instagram.com/test.only", rank: 2 },
      { system: "url", value: "https://maps.app.goo.gl/abc", rank: 3 },
    ]);
    // Other extensions and the version stay.
    expect(saved.extension).toEqual([
      { url: "https://example.org/other", valueCode: "keep-me" },
      { url: TAGLINE_URL, valueString: "Family medicine, White Town" },
    ]);
    expect(saved.meta).toEqual({ versionId: "4" });
    const round = readLetterhead({
      organization: saved,
      doctor: withDoctorDetails(doctor, letterhead),
      location: null,
    });
    expect(round).toEqual(letterhead);
  });

  it("clears what was emptied, phone and email included", () => {
    const withAll = withLetterhead(seededOrg, {
      ...letterhead,
      phone: "0413 222 3344",
      email: "desk@swasthya-clinic.example",
    });
    expect((withAll["telecom"] as { system: string }[]).map((t) => t.system)).toEqual([
      "phone",
      "email",
      "url",
      "url",
      "url",
    ]);
    const cleared = withLetterhead(withAll, {
      ...letterhead,
      shortName: "",
      tagline: "",
      website: "",
      social: [],
    });
    expect(cleared["alias"]).toBeUndefined();
    expect(cleared["telecom"]).toBeUndefined();
    expect(cleared.extension).toEqual([{ url: "https://example.org/other", valueCode: "keep-me" }]);
  });

  it("puts qualifications in order and the registration number as a typed identifier", () => {
    const p = withDoctorDetails(doctor, letterhead);
    expect(p.qualification).toEqual([
      { code: { text: "MBBS" } },
      { code: { text: "MD (General Medicine)" } },
    ]);
    expect(p.identifier).toEqual([
      { system: "https://phoenix-clinic.lovable.app/id", value: "anu-darshini" },
      {
        system: REGISTRATION_SYSTEM,
        value: "DEMO-0001",
        type: { text: "Medical council registration" },
      },
    ]);
    expect(p.name).toEqual(doctor.name);
    expect(doctorLine(letterhead)).toBe("Dr. Anu Darshini, MBBS, MD (General Medicine)");
    expect(addressLine(letterhead)).toBe("7, Kolam Street (demo), White Town, Puducherry 605001");
  });

  it("accepts only full https:// links of at most 200 characters", () => {
    expect(checkLink("")).toBeNull();
    expect(checkLink("https://swasthya-clinic.example")).toBeNull();
    expect(checkLink("http://swasthya-clinic.example")).toMatch(/https:\/\//);
    expect(checkLink("@swasthya")).toMatch(/https:\/\//);
    expect(checkLink("instagram.com/x")).toMatch(/https:\/\//);
    expect(checkLink("javascript:alert(1)")).toMatch(/https:\/\//);
    expect(checkLink("https://localhost")).not.toBeNull();
    expect(checkLink(`https://a.example/${"x".repeat(200)}`)).toMatch(/200/);
    expect(checkLetterhead({ ...letterhead, social: ["https://ok.example", "nope"] })).toEqual({
      "social.1": "Enter the full link, starting with https://",
    });
    expect(checkLetterhead({ ...letterhead, name: " ", tagline: "x".repeat(61) })).toMatchObject({
      name: expect.any(String),
      tagline: expect.any(String),
    });
    expect(checkLetterhead(letterhead)).toEqual({});
  });

  it("recognises the platform from the host; other sites show as the bare host", () => {
    expect(platformOf("https://www.instagram.com/x")).toBe("Instagram");
    expect(platformOf("https://m.facebook.com/x")).toBe("Facebook");
    expect(platformOf("https://youtu.be/x")).toBe("YouTube");
    expect(platformOf("https://x.com/x")).toBe("X");
    expect(platformOf("https://twitter.com/x")).toBe("X");
    expect(platformOf("https://www.linkedin.com/company/x")).toBe("LinkedIn");
    expect(platformOf("https://whatsapp.com/channel/abc")).toBe("WhatsApp");
    expect(platformOf("https://maps.app.goo.gl/abc")).toBe("Google Maps");
    expect(platformOf("https://www.google.com/maps/place/x")).toBe("Google Maps");
    expect(platformOf("https://www.google.com/search?q=x")).toBeNull();
    // Look-alike hosts are not the platform.
    expect(platformOf("https://instagram.com.evil.example/x")).toBeNull();
    expect(platformOf("https://notinstagram.com/x")).toBeNull();
    expect(linkLabel("https://www.swasthya-clinic.example/")).toBe("swasthya-clinic.example");
    expect(linkLabel("https://instagram.com/x")).toBe("Instagram");
    expect(printLink("https://www.instagram.com/test.only/")).toBe("instagram.com/test.only");
    expect(printLink("https://swasthya-clinic.example")).toBe("swasthya-clinic.example");
  });
});

describe("opening hours (spec 07 D2)", () => {
  const location: FhirLocation = { resourceType: "Location", id: "opd", meta: { versionId: "2" } };

  it("stores one hoursOfOperation entry per session, with the days that share it", () => {
    expect(toHoursOfOperation(DEFAULT_HOURS)).toEqual([
      {
        daysOfWeek: ["mon", "tue", "wed", "thu", "fri", "sat", "sun"],
        openingTime: "09:00:00",
        closingTime: "13:00:00",
      },
      {
        daysOfWeek: ["mon", "tue", "wed", "thu", "fri", "sat"],
        openingTime: "17:00:00",
        closingTime: "20:00:00",
      },
    ]);
    const saved = withHours(location, DEFAULT_HOURS, " Closed on public holidays ");
    expect(saved.availabilityExceptions).toBe("Closed on public holidays");
    expect(readHours(saved)).toEqual(DEFAULT_HOURS);
    expect(saved.meta).toEqual({ versionId: "2" });
  });

  it("reads no hours as null (the fallback applies), and an all-closed week as an empty entry list", () => {
    expect(readHours(location)).toBeNull();
    expect(readHours(null)).toBeNull();
    const closed = Object.fromEntries(Object.keys(DEFAULT_HOURS).map((d) => [d, []])) as never;
    expect(withHours(location, closed, "").hoursOfOperation).toBeUndefined();
  });

  it("writes the compact line, grouping days with the same sessions", () => {
    expect(hoursLine(DEFAULT_HOURS)).toBe("Mon–Sat 9–1, 5–8 · Sun 9–1");
    expect(hoursLine({ ...DEFAULT_HOURS, sun: [] })).toBe("Mon–Sat 9–1, 5–8 · Sun closed");
    expect(
      hoursLine({
        ...DEFAULT_HOURS,
        wed: [{ start: "09:30", end: "13:00" }],
        sat: [{ start: "09:00", end: "13:00" }],
        sun: [],
      }),
    ).toBe("Mon–Tue 9–1, 5–8 · Wed 9:30–1 · Thu–Fri 9–1, 5–8 · Sat 9–1 · Sun closed");
  });

  it("checks quarter hours, order and overlap", () => {
    expect(checkHours(DEFAULT_HOURS)).toEqual({});
    expect(
      checkHours({
        ...DEFAULT_HOURS,
        mon: [{ start: "09:10", end: "13:00" }],
        tue: [{ start: "13:00", end: "09:00" }],
        wed: [
          { start: "09:00", end: "13:00" },
          { start: "12:00", end: "14:00" },
        ],
      }),
    ).toEqual({
      mon: "Use times on the quarter hour.",
      tue: "Each session must end after it starts.",
      wed: "The second session must start after the first ends.",
    });
  });
});

describe("saving the clinic (spec 07 D1)", () => {
  it("is one transaction of PUTs, each with ifMatch on the loaded version", () => {
    const bundle = buildClinicSaveTransaction([
      { resourceType: "Organization", id: "org", meta: { versionId: "6" } },
      { resourceType: "Location", id: "opd", meta: { versionId: "1" } },
    ]);
    expect(bundle.type).toBe("transaction");
    expect(bundle.entry.map((e) => e.request)).toEqual([
      { method: "PUT", url: "Organization/org", ifMatch: 'W/"6"' },
      { method: "PUT", url: "Location/opd", ifMatch: 'W/"1"' },
    ]);
    expect(() => buildClinicSaveTransaction([{ resourceType: "Location" }])).toThrow();
  });

  it("saves only what changed: key order and meta don't count as a change", () => {
    const loaded = { resourceType: "Location", meta: { versionId: "3" }, id: "opd", name: "OPD" };
    expect(sameResource(loaded, { id: "opd", name: "OPD", resourceType: "Location" })).toBe(true);
    expect(sameResource(loaded, { ...loaded, availabilityExceptions: undefined })).toBe(true);
    expect(sameResource(loaded, { ...loaded, name: "OPD 2" })).toBe(false);
    const org = { resourceType: "Organization", name: "Swasthya Clinic" } as FhirOrganization;
    const l = readLetterhead({ organization: org, doctor: null, location: null });
    expect(sameResource(org, withLetterhead(org, l))).toBe(false); // gains a structured address
    const once = withLetterhead(org, l);
    expect(
      sameResource(
        once,
        withLetterhead(once, readLetterhead({ organization: once, doctor: null, location: null })),
      ),
    ).toBe(true);
  });
});

describe("clinic images: payment QR and banner (spec 07 C, D)", () => {
  const qr = {
    url: PAYMENT_QR_URL,
    valueAttachment: {
      contentType: "image/png",
      url: "Binary/old-qr",
      title: "Payment QR",
      creation: "2026-11-20T16:10:00+05:30",
    },
  };
  const withQr: FhirOrganization = { ...org, extension: [...org.extension!, qr] };

  it("reads the attachment; only plain Binary references count", () => {
    expect(readClinicImage(withQr, PAYMENT_QR_URL)).toEqual(qr.valueAttachment);
    expect(readClinicImage(withQr, LETTERHEAD_BANNER_URL)).toBeNull();
    const bad = {
      ...org,
      extension: [{ url: PAYMENT_QR_URL, valueAttachment: { url: "https://evil.example/qr.png" } }],
    };
    expect(readClinicImage(bad, PAYMENT_QR_URL)).toBeNull();
  });

  it("uploads in one transaction: POST Binary, PUT Organization with ifMatch, nothing to delete", () => {
    const tx = buildClinicImageTransaction(
      org,
      PAYMENT_QR_URL,
      { contentType: "image/png", base64: "iVBO", title: "Payment QR" },
      "2026-11-20T16:10:00+05:30",
      "u1",
    );
    expect(tx.type).toBe("transaction");
    expect(tx.entry.map((e) => e.request)).toEqual([
      { method: "POST", url: "Binary" },
      { method: "PUT", url: "Organization/clinic", ifMatch: 'W/"4"' },
    ]);
    expect(tx.entry[0]).toMatchObject({
      fullUrl: "urn:uuid:u1",
      resource: { resourceType: "Binary", contentType: "image/png", data: "iVBO" },
    });
    expect((tx.entry[1]!.resource as FhirOrganization).extension).toEqual([
      { url: "https://example.org/other", valueCode: "keep-me" },
      {
        url: PAYMENT_QR_URL,
        valueAttachment: {
          contentType: "image/png",
          url: "urn:uuid:u1",
          title: "Payment QR",
          creation: "2026-11-20T16:10:00+05:30",
        },
      },
    ]);
  });

  it("replacing deletes the old Binary in the same transaction", () => {
    const tx = buildClinicImageTransaction(
      withQr,
      PAYMENT_QR_URL,
      { contentType: "image/png", base64: "x", title: "Payment QR" },
      "2026-11-21T09:00:00+05:30",
      "u2",
    );
    expect(tx.entry.map((e) => e.request.method + " " + e.request.url)).toEqual([
      "POST Binary",
      "PUT Organization/clinic",
      "DELETE Binary/old-qr",
    ]);
    // Only one QR extension remains.
    const exts = (tx.entry[1]!.resource as FhirOrganization).extension!;
    expect(exts.filter((e) => e.url === PAYMENT_QR_URL)).toHaveLength(1);
  });

  it("removing: PUT the Organization without it, DELETE the Binary", () => {
    const tx = buildRemoveClinicImageTransaction(withQr, PAYMENT_QR_URL);
    expect(tx.entry.map((e) => e.request.method + " " + e.request.url)).toEqual([
      "PUT Organization/clinic",
      "DELETE Binary/old-qr",
    ]);
    expect((tx.entry[0]!.resource as FhirOrganization).extension).toEqual(org.extension);
  });

  it("says when the QR last changed, in clinic time", () => {
    expect(lastChangedText("2026-11-20T10:40:00Z")).toBe("20 Nov, 4:10 pm");
    expect(lastChangedText("")).toBe("");
  });
});
