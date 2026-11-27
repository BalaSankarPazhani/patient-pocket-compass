// Comparing FHIR content the way the server stores it (spec 12 follow-up). Node built-ins only.
//
// Never compare FHIR JSON with JSON.stringify: HAPI returns keys in its own order (a HumanName
// comes back as use, text, family, given) and drops empty values ("", [], {}, null), so a
// resource that hasn't changed still "differs".

const isEmpty = (v) =>
  v === null ||
  v === undefined ||
  v === "" ||
  (Array.isArray(v) && v.length === 0) ||
  (typeof v === "object" && !Array.isArray(v) && Object.keys(v).length === 0);

/**
 * The value as HAPI would keep it, keys sorted: empty values gone at every depth. At the top
 * level of a resource (`resource: true`) `meta` and the narrative `text` go too — but a nested
 * `text` (HumanName.text, Address.text, CodeableConcept.text) is data and stays.
 */
export function normalise(value, { resource = false } = {}) {
  if (Array.isArray(value)) {
    return value.map((v) => normalise(v)).filter((v) => !isEmpty(v));
  }
  if (value && typeof value === "object") {
    const out = {};
    for (const k of Object.keys(value).sort()) {
      if (resource && (k === "meta" || k === "text")) continue;
      const v = normalise(value[k]);
      if (!isEmpty(v)) out[k] = v;
    }
    return out;
  }
  return value;
}

/** True when two FHIR values (or whole resources, with `resource: true`) are the same content. */
export function sameFhir(a, b, opts = {}) {
  return JSON.stringify(normalise(a ?? null, opts)) === JSON.stringify(normalise(b ?? null, opts));
}
