/**
 * The demo medicine catalogue (spec 06 A): common Indian OPD medicines by generic name, from
 * src/data/medicines.json (written by Claudio; not a formulary). Search is local and pure; tested
 * beside this file.
 */
import catalogue from "@/data/medicines.json";

export type MedicineRoute =
  | "oral"
  | "topical"
  | "inhalation"
  | "ophthalmic"
  | "nasal"
  | "otic"
  | "subcutaneous"
  | "sublingual"
  | "vaginal"
  | "intramuscular";

/** A typical adult dose; the doctor always confirms or changes it. See the JSON's `_fields`. */
export interface MedicineDefault {
  amount: number;
  unit: string;
  /** Morning-afternoon-night, e.g. "1-0-1" (½ written as 0.5). */
  pattern?: string;
  everyHours?: number;
  asNeeded?: boolean;
  schedule?: "weekly" | "once" | "bedtime";
  food?: "before" | "after" | "empty";
  days?: number;
  continue?: boolean;
  siteRequired?: boolean;
}

export interface CatalogueMedicine {
  id: string;
  name: string;
  form: string;
  category: string;
  route: MedicineRoute;
  default: MedicineDefault;
}

export const MEDICINES = catalogue.medicines as CatalogueMedicine[];

/** Lower case words; "60,000" counts as one number and "0.5" keeps its decimal point. */
function words(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/(\d),(\d)/g, "$1$2")
    .split(/[^a-z0-9.]+/)
    .map((w) => w.replace(/^\.+|\.+$/g, ""))
    .filter(Boolean);
}

export const MEDICINE_QUERY_MIN = 2;

/**
 * Catalogue medicines matching what the doctor typed: every typed word starts a word of the name
 * (case-insensitive, so "amlo" finds Amlodipine and "650" Paracetamol 650 mg). Needs at least
 * two characters. Names whose first word matches come first, then catalogue order.
 */
export function searchMedicines(
  query: string,
  limit = 8,
  list: CatalogueMedicine[] = MEDICINES,
): CatalogueMedicine[] {
  if (query.trim().length < MEDICINE_QUERY_MIN) return [];
  const typed = words(query);
  if (typed.length === 0) return [];
  return list
    .map((m, i) => {
      const name = words(m.name);
      const all = typed.every((t) => name.some((w) => w.startsWith(t)));
      return { m, i, first: all && name[0]!.startsWith(typed[0]!), all };
    })
    .filter((x) => x.all)
    .sort((a, b) => Number(b.first) - Number(a.first) || a.i - b.i)
    .slice(0, limit)
    .map((x) => x.m);
}

/** The catalogue medicine with exactly this name (case-insensitive), if any. */
export function findMedicine(name: string): CatalogueMedicine | null {
  const n = name.trim().toLowerCase();
  return MEDICINES.find((m) => m.name.toLowerCase() === n) ?? null;
}
