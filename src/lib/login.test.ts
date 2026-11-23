import { describe, expect, it } from "vitest";

import { TAGLINE_URL } from "./clinic-settings";
import { isPublicPath, loginClinic, safeNext, signInBody } from "./login";

describe("safeNext", () => {
  it("keeps paths on this site", () => {
    expect(safeNext("/patients")).toBe("/patients");
    expect(safeNext("/patient/abc?visit=1&from=patients")).toBe(
      "/patient/abc?visit=1&from=patients",
    );
  });

  it("refuses other sites, odd input and the login page", () => {
    for (const bad of [
      "//evil.example",
      "https://evil.example/",
      "evil.example",
      "/\\evil.example",
      "/login",
      "/login?next=/x",
      "/x\n",
      "",
      null,
      42,
      `/${"a".repeat(600)}`,
    ]) {
      expect(safeNext(bad)).toBe("/");
    }
  });
});

describe("isPublicPath", () => {
  it("lets only login, the tour, counter and verify through", () => {
    expect(isPublicPath("/login")).toBe(true);
    expect(isPublicPath("/tour")).toBe(true);
    expect(isPublicPath("/tours")).toBe(false);
    expect(isPublicPath("/help")).toBe(false);
    expect(isPublicPath("/counter")).toBe(true);
    expect(isPublicPath("/verify")).toBe(true);
    expect(isPublicPath("/")).toBe(false);
    expect(isPublicPath("/settings")).toBe(false);
    expect(isPublicPath("/visit/e1/print")).toBe(false);
    expect(isPublicPath("/loginx")).toBe(false);
  });
});

describe("loginClinic", () => {
  it("reads the name, tagline and city from the Organization only", () => {
    expect(
      loginClinic([
        { resourceType: "PractitionerRole", id: "r1" },
        {
          resourceType: "Organization",
          name: "Swasthya Clinic",
          extension: [{ url: TAGLINE_URL, valueString: "Family medicine" }],
          address: [{ city: "Pondicherry", line: ["12 Street"] }],
          telecom: [{ system: "phone", value: "+91 1" }],
        },
      ]),
    ).toEqual({ name: "Swasthya Clinic", tagline: "Family medicine", city: "Pondicherry" });
  });

  it("is null without an Organization or a name", () => {
    expect(loginClinic([])).toBeNull();
    expect(loginClinic([{ resourceType: "Organization" }])).toBeNull();
    expect(loginClinic([null, undefined])).toBeNull();
  });
});

describe("signInBody", () => {
  it("sends username and password, no role (spec 08b)", () => {
    expect(JSON.parse(signInBody("  anu ", " pass "))).toEqual({
      username: "anu",
      password: " pass ",
    });
  });
});
