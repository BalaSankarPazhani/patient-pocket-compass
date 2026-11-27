import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { tourSteps, inlineText } from "./help";
import { VIDEOS, showMeFor, videoSrc } from "./show-me";

const ids = (pathname: string, role: "doctor" | "front-desk", network = false) =>
  showMeFor(pathname, role, network).videos.map((v) => v.id.split("-")[0]);

describe("Show me (spec 12 A7)", () => {
  it("follows the spec's page → video table", () => {
    expect(ids("/", "front-desk")).toEqual(["01", "05"]);
    expect(ids("/appointments", "front-desk")).toEqual(["02"]);
    expect(ids("/patient/p1", "doctor")).toEqual(["03", "04"]);
    expect(ids("/practice", "doctor")).toEqual(["06"]);
    expect(ids("/patient/p1", "front-desk", true)).toEqual(["07a", "07b"]);
    expect(ids("/patient/p1", "doctor", true)).toEqual(["03", "04", "07c"]);
  });

  it("pages without a video get their tour steps only", () => {
    expect(showMeFor("/", "doctor")).toEqual({ videos: [], steps: [3, 8] });
    expect(showMeFor("/patients", "front-desk").videos).toEqual([]);
    expect(showMeFor("/settings", "doctor")).toEqual({ videos: [], steps: [] });
  });

  it("every video ships as a web encode with a poster and captions", () => {
    const root = path.resolve(__dirname, "../../public");
    for (const v of Object.values(VIDEOS)) {
      const src = videoSrc(v);
      for (const file of [src.mp4, src.poster, src.captions]) {
        expect(existsSync(path.join(root, file)), file).toBe(true);
      }
      expect(readFileSync(path.join(root, src.captions), "utf8")).toMatch(/^WEBVTT\n\n\d{2}:/);
    }
  });

  it("quotes the tour's eight steps", () => {
    const steps = tourSteps();
    expect(steps).toHaveLength(8);
    expect(inlineText(steps[0]!)).toMatch(/^Sign in as the front desk/);
  });
});
