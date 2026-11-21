/**
 * Images: one safe path (spec 07 F). Every image Phoenix stores — the payment QR, the letterhead
 * banner, a patient photo — is decoded by the browser and re-encoded on a <canvas> before upload.
 * Re-encoding strips EXIF (no GPS from a phone photo) and anything hidden in the file. Only PNG,
 * JPEG and WebP are accepted, checked by their bytes as well as their type; never SVG.
 *
 * The size and crop maths are pure and tested; `reencodeImage` is the small browser part.
 */

export type ImageKind = "qr" | "banner" | "photo" | "signature";

export const ACCEPTED_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;
export type AcceptedType = (typeof ACCEPTED_TYPES)[number];
/** For <input accept>. */
export const ACCEPT_ATTRIBUTE = ACCEPTED_TYPES.join(",");
export const MAX_INPUT_BYTES = 5 * 1024 * 1024;
export const MAX_OUTPUT_BYTES = 300 * 1024;

export interface EncodePlan {
  /** Source rectangle to draw. */
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  /** Canvas (output) size. */
  width: number;
  height: number;
  type: "image/png" | "image/webp";
  /** WebP quality; PNG ignores it. */
  quality: number;
}

const PROFILES: Record<
  ImageKind,
  { maxW: number; maxH: number; type: EncodePlan["type"]; quality: number; square: boolean }
> = {
  // A QR must stay sharp: lossless PNG.
  qr: { maxW: 600, maxH: 600, type: "image/png", quality: 1, square: false },
  banner: { maxW: 1600, maxH: 400, type: "image/webp", quality: 0.85, square: false },
  photo: { maxW: 480, maxH: 480, type: "image/webp", quality: 0.8, square: true },
  // The doctor's signature (spec 08 F): a transparent PNG that sits on the slip's signature line.
  signature: { maxW: 600, maxH: 200, type: "image/png", quality: 1, square: false },
};

/** The most a stored image may weigh, by kind. */
export function maxOutputBytes(kind: ImageKind): number {
  return kind === "signature" ? 100 * 1024 : MAX_OUTPUT_BYTES;
}

/**
 * Makes paper white transparent in RGBA pixel data (in place): a signature photographed on white
 * paper keeps only its ink, so it sits cleanly on the slip. Near-white pixels become fully
 * transparent; lighter ink keeps partial alpha, so the strokes' edges stay smooth.
 */
export function whiteToTransparent(data: Uint8ClampedArray, white = 235, ink = 120): void {
  for (let i = 0; i < data.length; i += 4) {
    const lightness = (data[i]! + data[i + 1]! + data[i + 2]!) / 3;
    if (lightness >= white) data[i + 3] = 0;
    else if (lightness > ink) {
      data[i + 3] = Math.round((data[i + 3]! * (white - lightness)) / (white - ink));
    }
  }
}

/** The largest size within maxW × maxH with the same aspect ratio; never upscales. */
export function fitWithin(
  width: number,
  height: number,
  maxW: number,
  maxH: number,
): { width: number; height: number } {
  if (!(width > 0 && height > 0)) throw new Error("The image has no size.");
  const scale = Math.min(1, maxW / width, maxH / height);
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/** The centred square of an image: a photo's face is usually in the middle. */
export function squareCrop(
  width: number,
  height: number,
): { sx: number; sy: number; size: number } {
  const size = Math.min(width, height);
  return {
    sx: Math.floor((width - size) / 2),
    sy: Math.floor((height - size) / 2),
    size,
  };
}

/** How to draw and encode an image of this size for its kind. */
export function planEncode(kind: ImageKind, width: number, height: number): EncodePlan {
  const p = PROFILES[kind];
  if (p.square) {
    const { sx, sy, size } = squareCrop(width, height);
    const out = Math.min(size, p.maxW);
    return {
      sx,
      sy,
      sw: size,
      sh: size,
      width: out,
      height: out,
      type: p.type,
      quality: p.quality,
    };
  }
  const fit = fitWithin(width, height, p.maxW, p.maxH);
  return { sx: 0, sy: 0, sw: width, sh: height, ...fit, type: p.type, quality: p.quality };
}

/** One lower WebP quality to try when the first encode is over 300 KB; null when there is none. */
export function lowerQuality(plan: EncodePlan): number | null {
  if (plan.type !== "image/webp") return null;
  const next = Math.round((plan.quality - 0.25) * 100) / 100;
  return next >= 0.4 ? next : null;
}

/** The image type from the file's first bytes; null for anything else (SVG, HEIC, GIF…). */
export function sniffImageType(bytes: Uint8Array): AcceptedType | null {
  const at = (i: number) => bytes[i] ?? -1;
  if (at(0) === 0x89 && at(1) === 0x50 && at(2) === 0x4e && at(3) === 0x47) return "image/png";
  if (at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return "image/jpeg";
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
  if (bytes.length >= 12 && ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  return null;
}

/** Null when the file may be read; otherwise why not. */
export function checkImageFile(
  file: { type: string; size: number },
  head: Uint8Array,
): string | null {
  if (file.size > MAX_INPUT_BYTES) return "Choose an image of 5 MB or less.";
  const sniffed = sniffImageType(head);
  if (!sniffed || !(ACCEPTED_TYPES as readonly string[]).includes(file.type)) {
    return "Choose a PNG, JPEG or WebP image.";
  }
  return null;
}

export interface EncodedImage {
  contentType: EncodePlan["type"];
  /** Base64 without the data: prefix, for Binary.data. */
  base64: string;
  bytes: number;
  width: number;
  height: number;
}

function toBase64(buffer: ArrayBuffer): string {
  let binary = "";
  const view = new Uint8Array(buffer);
  for (let i = 0; i < view.length; i += 0x8000) {
    binary += String.fromCharCode(...view.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

/**
 * Decodes `source` (a file, or a canvas-ready bitmap from the camera), re-encodes it for its kind
 * and returns base64 ready for a Binary. Throws a readable Error on anything it refuses.
 */
export async function reencodeImage(
  source: Blob | ImageBitmap,
  kind: ImageKind,
): Promise<EncodedImage> {
  let bitmap: ImageBitmap;
  if (source instanceof Blob) {
    const problem = checkImageFile(source, new Uint8Array(await source.slice(0, 16).arrayBuffer()));
    if (problem) throw new Error(problem);
    try {
      bitmap = await createImageBitmap(source);
    } catch {
      throw new Error("That image couldn't be read. Choose another PNG, JPEG or WebP.");
    }
  } else {
    bitmap = source;
  }
  const plan = planEncode(kind, bitmap.width, bitmap.height);
  const canvas = document.createElement("canvas");
  canvas.width = plan.width;
  canvas.height = plan.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser can't prepare images.");
  if (kind === "qr") {
    // Keep the QR's modules crisp, and a white ground for transparent PNGs.
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, plan.width, plan.height);
  } else {
    ctx.imageSmoothingQuality = "high";
  }
  ctx.drawImage(bitmap, plan.sx, plan.sy, plan.sw, plan.sh, 0, 0, plan.width, plan.height);
  if (source instanceof Blob) bitmap.close();
  if (kind === "signature") {
    const pixels = ctx.getImageData(0, 0, plan.width, plan.height);
    whiteToTransparent(pixels.data);
    ctx.putImageData(pixels, 0, 0);
  }
  const maxBytes = maxOutputBytes(kind);

  const encode = (quality: number) =>
    new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (b) =>
          b && b.type === plan.type
            ? resolve(b)
            : reject(new Error("This browser can't save images as WebP.")),
        plan.type,
        quality,
      ),
    );
  let blob = await encode(plan.quality);
  if (blob.size > maxBytes) {
    const lower = lowerQuality(plan);
    if (lower !== null) blob = await encode(lower);
  }
  if (blob.size > maxBytes) {
    throw new Error(
      `That image is too detailed to store (over ${Math.round(maxBytes / 1024)} KB). Try a simpler or smaller one.`,
    );
  }
  return {
    contentType: plan.type,
    base64: toBase64(await blob.arrayBuffer()),
    bytes: blob.size,
    width: plan.width,
    height: plan.height,
  };
}
