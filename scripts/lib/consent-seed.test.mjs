import { describe, expect, it } from "vitest";

import { PRESETS, buildConsent as appConsent, detailedDefault } from "../../src/lib/consent.ts";
import { buildConsent as seedConsent, sensitiveCodes } from "./consent.mjs";

describe("the seed's Consent is the app's Consent (spec 10 B1)", () => {
  const refs = {
    patient: { reference: "Patient/local-1" },
    performer: { reference: "Patient/local-1" },
    organization: { reference: "Organization/org-1", display: "Swasthya Clinic" },
    identifier: { system: "https://phoenix-clinic.lovable.app/id", value: "consent/SWC-0901/seed" },
  };
  const choices = [
    PRESETS.all,
    PRESETS.recent,
    PRESETS.details,
    { ...detailedDefault(), classes: ["conditions", "medicines", "labs"] },
    { ...detailedDefault(), from: "2y", duration: "visit", leaveOutSensitive: false },
    { ...detailedDefault(), from: "5y", duration: "1y", details: [] },
  ];

  it.each(choices.map((c, i) => [i, c]))("choice %i", async (_i, choice) => {
    const denyCodes = await sensitiveCodes();
    for (const now of [new Date("2026-11-23T18:40:00Z"), new Date("2026-11-26T05:00:00Z")]) {
      const args = { ...refs, choice, now, denyCodes };
      expect(seedConsent(args)).toEqual(appConsent(args));
    }
  });
});
