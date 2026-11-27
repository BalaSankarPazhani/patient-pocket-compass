import { describe, expect, it } from "vitest";

import { normalise, sameFhir } from "./fhir-compare.mjs";
import { humanName, planRename } from "./demo-names.mjs";
import { restorePatient } from "./nightly.mjs";
import { same as sameResource } from "./network-cast.mjs";

describe("comparing FHIR as HAPI stores it (spec 12 follow-up)", () => {
  it("ignores key order and empty values, keeps nested text", () => {
    const built = {
      use: "official",
      text: "Shaju Kurian",
      given: ["Shaju"],
      family: "Kurian",
      prefix: [],
    };
    const hapi = { use: "official", text: "Shaju Kurian", family: "Kurian", given: ["Shaju"] };
    expect(JSON.stringify(built) === JSON.stringify(hapi)).toBe(false); // the old bug
    expect(sameFhir(built, hapi)).toBe(true);
    expect(sameFhir({ ...hapi, text: "Shaju K" }, hapi)).toBe(false);
    expect(normalise({ a: "", b: [], c: {}, d: null, e: [{}], f: 0, g: false })).toEqual({
      f: 0,
      g: false,
    });
  });

  it("drops meta and the narrative only at a resource's top level", () => {
    const a = {
      resourceType: "Patient",
      meta: { versionId: "3" },
      text: { div: "<div/>" },
      address: [{ text: "Lawspet" }],
    };
    const b = { resourceType: "Patient", meta: { versionId: "9" }, address: [{ text: "Lawspet" }] };
    expect(sameFhir(a, b, { resource: true })).toBe(true);
    expect(sameFhir(a, { ...b, address: [{ text: "Saram" }] }, { resource: true })).toBe(false);
    expect(sameResource(a, b)).toBe(true);
  });
});

describe("--rename after a real rename (HAPI-shaped names)", () => {
  const MRN = "https://phoenix-clinic.lovable.app/mrn";
  const patient = (id, mrn, gender, extra = {}) => ({
    resourceType: "Patient",
    id,
    meta: { versionId: "2" },
    identifier: [{ system: MRN, value: mrn }],
    gender,
    name: [{ use: "official", text: "placeholder", given: ["Placeholder"] }],
    ...extra,
  });
  it("finds nothing to do once the server holds the dealt names, keys in HAPI's order", () => {
    const history = [
      patient("a", "SWC-0111", "female"),
      patient("b", "SWC-0112", "male", {
        telecom: [{ system: "email", value: "x@example.com" }],
      }),
      patient("c", "SWC-0113", "male"),
      patient("d", "SWC-0114", "female"),
    ];
    const first = planRename(history);
    expect(first.changes).toHaveLength(4);
    // What HAPI hands back after the PUTs: use, text, family, given; telecom keys reordered.
    const stored = first.after.map((p) => {
      const n = p.name[0];
      return {
        ...p,
        meta: { versionId: "3" },
        name: [
          { use: n.use, text: n.text, ...(n.family ? { family: n.family } : {}), given: n.given },
        ],
        ...(p.telecom
          ? { telecom: p.telecom.map((t) => ({ value: t.value, system: t.system })) }
          : {}),
      };
    });
    expect(stored.some((p) => p.name[0].family)).toBe(true); // the case that used to repeat
    expect(planRename(stored).changes).toEqual([]);
  });

  it("builds names without empty fields", () => {
    expect(humanName({ text: "K. Murugan", given: ["Murugan"], family: "" })).toEqual({
      use: "official",
      text: "K. Murugan",
      given: ["Murugan"],
    });
  });
});

describe("the nightly's story restore compares like HAPI too", () => {
  const seeded = {
    resourceType: "Patient",
    name: [{ use: "official", text: "Fathima Beevi", given: ["Fathima"], family: "Beevi" }],
    gender: "female",
    birthDate: "1978-04-02",
    address: [
      {
        text: "Mudaliarpet, Puducherry 605004",
        city: "Puducherry",
        state: "Puducherry",
        country: "IN",
      },
    ],
    telecom: [{ system: "phone", use: "mobile", value: "+915000000103" }],
  };
  const hapi = {
    ...seeded,
    id: "p3",
    meta: { versionId: "7" },
    name: [{ use: "official", text: "Fathima Beevi", family: "Beevi", given: ["Fathima"] }],
    address: [
      {
        text: "Mudaliarpet, Puducherry 605004",
        city: "Puducherry",
        state: "Puducherry",
        country: "IN",
      },
    ],
    telecom: [{ system: "phone", value: "+915000000103", use: "mobile" }],
  };

  it("an unchanged patient in HAPI's key order needs nothing", () => {
    expect(restorePatient(hapi, seeded)).toEqual({ changed: [], next: null });
  });

  it("an address edited in the app (Address.text) is put back — the old comparison missed it", () => {
    const edited = { ...hapi, address: [{ ...hapi.address[0], text: "Judge Street 1" }] };
    const { changed, next } = restorePatient(edited, seeded);
    expect(changed).toEqual(["address"]);
    expect(next.address).toEqual(seeded.address);
  });

  it("a name whose text alone changed is put back", () => {
    const edited = { ...hapi, name: [{ ...hapi.name[0], text: "Fathima B." }] };
    expect(restorePatient(edited, seeded).changed).toEqual(["name"]);
  });
});
