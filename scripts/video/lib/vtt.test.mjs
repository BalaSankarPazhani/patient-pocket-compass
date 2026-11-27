import { describe, expect, it } from "vitest";

import { srtToVtt } from "./vtt.mjs";

describe("captions for the in-app videos (spec 12 A7)", () => {
  it("turns SRT into WebVTT", () => {
    const srt =
      "1\r\n00:00:00,707 --> 00:00:05,018\r\nMr. Rahman at the front desk signs in.\r\n\r\n" +
      "2\n00:00:05,018 --> 00:00:11,174\nThe queue shows the whole day\nin lanes.\n";
    expect(srtToVtt(srt)).toBe(
      "WEBVTT\n\n00:00:00.707 --> 00:00:05.018\nMr. Rahman at the front desk signs in.\n\n" +
        "00:00:05.018 --> 00:00:11.174\nThe queue shows the whole day\nin lanes.\n",
    );
  });
});
