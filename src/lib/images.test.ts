import { describe, expect, it } from "vitest";

import {
  MAX_INPUT_BYTES,
  checkImageFile,
  fitWithin,
  lowerQuality,
  maxOutputBytes,
  planEncode,
  sniffImageType,
  squareCrop,
  whiteToTransparent,
} from "./images";

const bytes = (...xs: (number | string)[]) =>
  new Uint8Array(
    xs.flatMap((x) => (typeof x === "string" ? [...x].map((c) => c.charCodeAt(0)) : [x])),
  );
const PNG = bytes(0x89, "PNG", 0x0d, 0x0a, 0x1a, 0x0a);
const JPEG = bytes(0xff, 0xd8, 0xff, 0xe0);
const WEBP = bytes("RIFF", 0, 0, 0, 0, "WEBP");
const SVG = bytes('<svg xmlns="http');
const GIF = bytes("GIF89a");

describe("image size maths (spec 07 F1)", () => {
  it("fits within a box keeping the aspect ratio, never upscaling", () => {
    expect(fitWithin(3000, 1500, 1600, 400)).toEqual({ width: 800, height: 400 });
    expect(fitWithin(4000, 500, 1600, 400)).toEqual({ width: 1600, height: 200 });
    expect(fitWithin(300, 200, 600, 600)).toEqual({ width: 300, height: 200 });
    expect(() => fitWithin(0, 10, 10, 10)).toThrow();
  });

  it("crops the centred square", () => {
    expect(squareCrop(4000, 3000)).toEqual({ sx: 500, sy: 0, size: 3000 });
    expect(squareCrop(720, 1280)).toEqual({ sx: 0, sy: 280, size: 720 });
    expect(squareCrop(480, 480)).toEqual({ sx: 0, sy: 0, size: 480 });
  });

  it("plans each kind: QR PNG ≤ 600, banner WebP ≤ 1600×400, photo WebP 480 square at 0.8", () => {
    expect(planEncode("qr", 1200, 1200)).toMatchObject({
      width: 600,
      height: 600,
      type: "image/png",
    });
    expect(planEncode("banner", 2400, 600)).toMatchObject({
      width: 1600,
      height: 400,
      type: "image/webp",
    });
    expect(planEncode("photo", 4032, 3024)).toEqual({
      sx: 504,
      sy: 0,
      sw: 3024,
      sh: 3024,
      width: 480,
      height: 480,
      type: "image/webp",
      quality: 0.8,
    });
    // A small photo is not blown up.
    expect(planEncode("photo", 320, 400)).toMatchObject({ width: 320, height: 320 });
  });

  it("lowers WebP quality once, never PNG", () => {
    expect(lowerQuality(planEncode("photo", 480, 480))).toBe(0.55);
    expect(lowerQuality(planEncode("qr", 480, 480))).toBeNull();
  });
});

describe("accepting a file (spec 07 F1)", () => {
  it("knows PNG, JPEG and WebP by their bytes; nothing else", () => {
    expect(sniffImageType(PNG)).toBe("image/png");
    expect(sniffImageType(JPEG)).toBe("image/jpeg");
    expect(sniffImageType(WEBP)).toBe("image/webp");
    expect(sniffImageType(SVG)).toBeNull();
    expect(sniffImageType(GIF)).toBeNull();
    expect(sniffImageType(new Uint8Array())).toBeNull();
  });

  it("refuses SVG even when it claims to be a PNG, wrong types, and files over 5 MB", () => {
    expect(checkImageFile({ type: "image/png", size: 1000 }, PNG)).toBeNull();
    expect(checkImageFile({ type: "image/png", size: 1000 }, SVG)).toMatch(/PNG, JPEG or WebP/);
    expect(checkImageFile({ type: "image/svg+xml", size: 1000 }, PNG)).toMatch(/PNG, JPEG or WebP/);
    expect(checkImageFile({ type: "image/jpeg", size: MAX_INPUT_BYTES + 1 }, JPEG)).toMatch(/5 MB/);
  });
});

describe("the doctor's signature (spec 08 F)", () => {
  it("fits a transparent PNG within 600 × 200, never upscaled", () => {
    expect(planEncode("signature", 1800, 900)).toMatchObject({
      width: 400,
      height: 200,
      type: "image/png",
    });
    expect(planEncode("signature", 3000, 600)).toMatchObject({ width: 600, height: 120 });
    expect(planEncode("signature", 300, 100)).toMatchObject({ width: 300, height: 100 });
    expect(maxOutputBytes("signature")).toBe(100 * 1024);
    expect(maxOutputBytes("photo")).toBe(300 * 1024);
  });

  it("turns paper white transparent and keeps the ink", () => {
    const px = new Uint8ClampedArray([
      255,
      255,
      255,
      255, // paper
      20,
      30,
      90,
      255, // blue ink
      200,
      200,
      200,
      255, // a light edge
    ]);
    whiteToTransparent(px);
    expect(px[3]).toBe(0);
    expect(px[7]).toBe(255);
    expect(px[11]).toBeGreaterThan(0);
    expect(px[11]).toBeLessThan(255);
  });
});
