#!/usr/bin/env node
// Sets Patient.photo for the patients in public/photos/manifest.json
// ([{ "patientId": "…", "file": "…" }]). For each one: GET the patient, put the clinic photo URL
// first in `photo`, PUT it back with If-Match. Idempotent (a patient already pointing at its
// photo is left alone) and it changes nothing but `photo`.
//
//   set -a; source .env.local; set +a
//   node scripts/seed-photos.mjs            # dry run: shows what would change
//   node scripts/seed-photos.mjs --apply    # writes
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { fhir, scrub } from "./lib/fhir.mjs";

const PHOTO_ORIGIN = "https://phoenix-clinic.lovable.app";
const MAX_BYTES = 100 * 1024;
const TYPES = { ".webp": "image/webp", ".jpg": "image/jpeg", ".jpeg": "image/jpeg" };

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const photosDir = path.join(root, "public", "photos");
const apply = process.argv.includes("--apply");

function displayName(patient) {
  const n = patient.name?.[0];
  return [...(n?.given ?? []), n?.family ?? ""].join(" ").trim() || "(no name)";
}

async function main() {
  const manifest = JSON.parse(await readFile(path.join(photosDir, "manifest.json"), "utf8"));
  if (!Array.isArray(manifest)) throw new Error("manifest.json must be an array");

  let failures = 0;
  for (const { patientId, file } of manifest) {
    try {
      if (!/^[A-Za-z0-9-]+$/.test(patientId ?? "")) throw new Error("bad patientId");
      if (!/^[a-z0-9-]+\.(webp|jpe?g)$/.test(file ?? "")) throw new Error(`bad file name ${file}`);
      const { size } = await stat(path.join(photosDir, file));
      if (size > MAX_BYTES) throw new Error(`${file} is ${size} bytes (limit ${MAX_BYTES})`);

      const url = `${PHOTO_ORIGIN}/photos/${file}`;
      const { body: patient } = await fhir("GET", `Patient/${patientId}`);
      const label = `${displayName(patient)} (${patientId})`;
      if (patient.photo?.[0]?.url === url) {
        console.log(`unchanged ${label}`);
        continue;
      }
      const others = (patient.photo ?? []).filter((p) => p.url !== url);
      const contentType = TYPES[path.extname(file)];
      const updated = { ...patient, photo: [{ contentType, url }, ...others] };
      if (!apply) {
        console.log(`would set ${label} -> ${file}`);
        continue;
      }
      const versionId = patient.meta?.versionId;
      await fhir("PUT", `Patient/${patientId}`, {
        body: updated,
        headers: versionId ? { "if-match": `W/"${versionId}"` } : {},
      });
      console.log(`set       ${label} -> ${file}`);
    } catch (error) {
      failures += 1;
      console.error(`failed    ${patientId}: ${scrub(error.message)}`);
    }
  }
  if (!apply) console.log("Dry run. Re-run with --apply to write.");
  if (failures) process.exit(1);
}

main().catch((error) => {
  console.error(`seed-photos failed: ${scrub(error.message)}`);
  process.exit(1);
});
