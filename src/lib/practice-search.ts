/**
 * Practice's period in the address (spec 12 C-2): `?range=7` or `?range=90`; 30 days is the plain
 * `/practice`. A number, so TanStack Router writes it back unquoted and a plain link loads without
 * a redirect. An old quoted link (`?range="7"`) still reads, once.
 */
import type { RangeKey } from "./practice-stats";

export interface PracticeSearch {
  range?: 7 | 90;
}

export function practiceSearch(raw: unknown): PracticeSearch {
  const n = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw) : NaN;
  return n === 7 || n === 90 ? { range: n } : {};
}

export const rangeKeyOf = (range: PracticeSearch["range"]): RangeKey =>
  range === 7 ? "7" : range === 90 ? "90" : "30";

export const rangeSearch = (key: RangeKey): PracticeSearch =>
  key === "7" ? { range: 7 } : key === "90" ? { range: 90 } : {};
