import { describe, expect, it } from "vitest";

import {
  DEFAULT_FEE_URL,
  PAYMENT_RECORDING_URL,
  readClinicSettings,
  withClinicSettings,
  type FhirOrganization,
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
