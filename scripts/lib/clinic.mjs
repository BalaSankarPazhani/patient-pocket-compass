// Swasthya Clinic's own resources (created by seed-clinic.mjs), as references for other seeds.
import { ID_SYSTEM, fhir } from "./fhir.mjs";

/** References to Dr. Anu Darshini, the OPD Location and the clinic Organization. */
export async function clinicRefs() {
  const bundle = await fhir(
    "GET",
    `PractitionerRole?identifier=${encodeURIComponent(`${ID_SYSTEM}|anu-darshini-doctor`)}` +
      "&_include=PractitionerRole:practitioner&_include=PractitionerRole:location" +
      "&_include=PractitionerRole:organization",
  );
  const find = (t) => bundle.body?.entry?.find((e) => e.resource.resourceType === t)?.resource;
  const [doc, loc, org] = [find("Practitioner"), find("Location"), find("Organization")];
  if (!doc || !loc || !org) throw new Error("clinic resources missing: run seed-clinic.mjs first");
  return {
    doctor: { reference: `Practitioner/${doc.id}`, display: "Dr. Anu Darshini" },
    location: { reference: `Location/${loc.id}`, display: "Swasthya Clinic OPD" },
    organization: { reference: `Organization/${org.id}`, display: "Swasthya Clinic" },
  };
}
