/**
 * Dictation level 2 (spec 07 G): what the doctor said about the medicines, as Stage 6 medicine
 * rows. Pure and tested beside this file. Every row it makes is a *draft*: the Finish visit
 * panel shows it as "Dictated — check" and the doctor must confirm or delete it.
 *
 * "Amlodipine 5 mg, one zero zero, after food, thirty days. Next. Paracetamol 650 SOS for three
 * days." → two rows: Amlodipine 5 mg tablet 1-0-0 after food 30 days; Paracetamol 650 mg tablet,
 * SOS, 3 days (the catalogue's default for anything not said).
 */
import {
  EVERY_HOURS,
  dosageFromDefault,
  emptyDosage,
  showsFood,
  siteKindOf,
  type DosageDraft,
  type DoseUnit,
  type Food,
  type Site,
} from "./dosage";
import type { MedicineDraft } from "./finish-visit";
import { MEDICINES, type CatalogueMedicine } from "./medicines";

export interface DictatedRow {
  medicine: MedicineDraft;
  /** Words that weren't understood, shown beneath the row. */
  unparsed: string[];
  /** What was heard for this medicine. */
  heard: string;
}

// ---------------------------------------------------------------------------------------------
// Words and numbers

const NUMBER_WORDS: Record<string, number> = {
  zero: 0,
  nil: 0,
  oh: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  ninety: 90,
  hundred: 100,
};

/** Lower case tokens; "1-0-1" and "one dash zero dash one" become "1 - 0 - 1". */
function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/½/g, " half ")
    .replace(/(\d),(\d)/g, "$1$2")
    .replace(/(\d)\s*-\s*(?=\d)/g, "$1 - ")
    .replace(/\bdash\b|\bhyphen\b/g, " - ")
    .replace(/[^a-z0-9.%/\- ]+/g, " ")
    .split(/\s+/)
    .map((w) => w.replace(/^\.+|\.+$/g, ""))
    .filter(Boolean);
}

/**
 * Number words to digits: "thirty" → 30, "twenty one" → 21, "one and a half" / "one and half"
 * → 1.5, "half" → 0.5. A lone "a" before week/month stays a word (handled by durations).
 */
function numbersToDigits(tokens: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    if (t === "half") {
      out.push("0.5");
      continue;
    }
    if (t in NUMBER_WORDS) {
      let n = NUMBER_WORDS[t]!;
      const next = tokens[i + 1];
      // Strengths said the Indian way: "six fifty" → 650, "five hundred" → 500.
      if (n >= 1 && n <= 9 && next === "hundred") {
        out.push(String(n * 100));
        i++;
        continue;
      }
      if (
        n >= 1 &&
        n <= 9 &&
        next &&
        next in NUMBER_WORDS &&
        NUMBER_WORDS[next]! >= 20 &&
        NUMBER_WORDS[next]! % 10 === 0 &&
        NUMBER_WORDS[next]! < 100
      ) {
        out.push(String(n * 100 + NUMBER_WORDS[next]!));
        i++;
        continue;
      }
      // "twenty one", "thirty five"
      if (
        n >= 20 &&
        n % 10 === 0 &&
        n < 100 &&
        next &&
        next in NUMBER_WORDS &&
        NUMBER_WORDS[next]! < 10 &&
        NUMBER_WORDS[next]! > 0
      ) {
        n += NUMBER_WORDS[next]!;
        i++;
      }
      // "one and a half", "one and half"
      if (
        tokens[i + 1] === "and" &&
        (tokens[i + 2] === "half" || (tokens[i + 2] === "a" && tokens[i + 3] === "half"))
      ) {
        n += 0.5;
        i += tokens[i + 2] === "half" ? 2 : 3;
      }
      out.push(String(n));
      continue;
    }
    out.push(t);
  }
  return out;
}

const isNum = (t: string | undefined) => t !== undefined && /^\d+(\.\d+)?$/.test(t);

// ---------------------------------------------------------------------------------------------
// Splitting an utterance into medicines

/** One medicine per part: split on "next" / "next medicine" and on sentence ends. */
export function splitMedicines(text: string): string[] {
  return text
    .split(/[.;!?\n]+|\bnext(?:\s+medicine)?\b/i)
    .map((s) => s.replace(/^[\s,]+|[\s,]+$/g, ""))
    .filter((s) => /[a-z]/i.test(s));
}

// ---------------------------------------------------------------------------------------------
// One medicine

interface Found {
  how?: { how: DosageDraft["how"]; pattern?: [string, string, string]; everyHours?: number };
  food?: Food;
  site?: Site;
  days?: number;
  continue?: boolean;
  amount?: number;
  unit?: DoseUnit;
}

const UNIT_WORDS: Record<string, DoseUnit> = {
  tablet: "tablet",
  tablets: "tablet",
  tab: "tablet",
  tabs: "tablet",
  capsule: "capsule",
  capsules: "capsule",
  cap: "capsule",
  caps: "capsule",
  drop: "drop",
  drops: "drop",
  puff: "puff",
  puffs: "puff",
  ml: "mL",
  spray: "spray",
  sprays: "spray",
  unit: "unit",
  units: "unit",
  sachet: "sachet",
  sachets: "sachet",
  respule: "respule",
  respules: "respule",
};

/**
 * "500 capsule" is a strength and a form, not 500 capsules: a count of tablets, capsules, drops,
 * puffs, sprays, sachets or respules is at most 10 (mL and insulin units can be more).
 */
function isStrengthBeforeForm(t: string[], i: number, seq: string[]): boolean {
  const unit = seq.length === 2 && seq[0] === "#" ? UNIT_WORDS[t[i + 1] ?? ""] : undefined;
  return unit !== undefined && unit !== "mL" && unit !== "unit" && Number(t[i]) > 10;
}

/**
 * Finds the phrases this module knows in `t` (mutating `used`, the indexes consumed) — order
 * matters: longer phrases first, "once a day" before "once".
 */
function findPhrases(t: string[], used: Set<number>): Found {
  const f: Found = {};
  // The first thing said wins: "1-0-1 at night" stays 1-0-1.
  const how = (h: NonNullable<Found["how"]>) => (f.how ??= h);
  const at = (i: number) => (used.has(i) ? undefined : t[i]);
  const take = (i: number, n: number) => {
    for (let k = i; k < i + n; k++) used.add(k);
  };
  /** Matches a sequence of words (a "#" matches any number) starting at i. */
  const match = (i: number, seq: string[]): boolean =>
    seq.every((w, k) => {
      const tok = at(i + k);
      if (tok === undefined) return false;
      if (w === "#") return isNum(tok);
      return w.split("|").includes(tok);
    });

  for (let i = 0; i < t.length; i++) {
    // Pattern: three numbers ≤ 4 in a row ("1 0 1", "1 - 0 - 1"), not a strength like "650 1 0".
    // A number just before must be a strength (> 4), not part of a longer run of small numbers.
    if (!f.how && isNum(at(i)) && !(isNum(t[i - 1]) && Number(t[i - 1]) <= 4)) {
      const nums: string[] = [];
      let j = i;
      while (nums.length < 3 && j < t.length) {
        const tok = at(j);
        if (tok === "-") {
          j++;
          continue;
        }
        if (!isNum(tok)) break;
        nums.push(tok!);
        j++;
      }
      const values = nums.map(Number);
      const unitAfter =
        t[j] !== undefined && (t[j]! in UNIT_WORDS || /^(mg|mcg|g|iu|%)$/.test(t[j]!));
      if (
        nums.length === 3 &&
        !unitAfter &&
        values.every((v) => v <= 4 && Number.isInteger(v * 2)) &&
        values.some((v) => v > 0)
      ) {
        f.how = { how: "pattern", pattern: [nums[0]!, nums[1]!, nums[2]!] };
        take(i, j - i);
        continue;
      }
    }
    const phrases: [string[], (i: number) => void][] = [
      [["4", "times", "a|per", "day"], () => how({ how: "hours", everyHours: 6 })],
      [["3", "times", "a|per", "day"], () => how({ how: "pattern", pattern: ["1", "1", "1"] })],
      [["2", "times", "a|per", "day"], () => how({ how: "pattern", pattern: ["1", "0", "1"] })],
      [["once", "a|per", "week"], () => how({ how: "weekly" })],
      [["once", "weekly"], () => how({ how: "weekly" })],
      [["once", "a|per", "day"], () => how({ how: "pattern", pattern: ["1", "0", "0"] })],
      [["once", "daily"], () => how({ how: "pattern", pattern: ["1", "0", "0"] })],
      [["twice", "a|per", "day"], () => how({ how: "pattern", pattern: ["1", "0", "1"] })],
      [["twice", "daily"], () => how({ how: "pattern", pattern: ["1", "0", "1"] })],
      [["thrice", "a|per", "day"], () => how({ how: "pattern", pattern: ["1", "1", "1"] })],
      [["thrice", "daily"], () => how({ how: "pattern", pattern: ["1", "1", "1"] })],
      [
        ["every", "#", "hours|hour|hrs|hr"],
        (i) => how({ how: "hours", everyHours: Number(t[i + 1]) }),
      ],
      [["#", "hourly"], (i) => how({ how: "hours", everyHours: Number(t[i]) })],
      [["at", "bed", "time"], () => how({ how: "bedtime" })],
      [["at", "bedtime"], () => how({ how: "bedtime" })],
      [["at", "night"], () => how({ how: "bedtime" })],
      [["when|as|if", "needed|required"], () => how({ how: "sos" })],
      [["empty", "stomach"], () => (f.food ??= "empty")],
      [["before", "food|meals|meal|breakfast"], () => (f.food ??= "before")],
      [["after", "food|meals|meal|breakfast"], () => (f.food ??= "after")],
      [["left", "eye"], () => (f.site ??= "left-eye")],
      [["right", "eye"], () => (f.site ??= "right-eye")],
      [["both", "eyes|eye"], () => (f.site ??= "both-eyes")],
      [["left", "ear"], () => (f.site ??= "left-ear")],
      [["right", "ear"], () => (f.site ??= "right-ear")],
      [["both", "ears|ear"], () => (f.site ??= "both-ears")],
      [["for", "#", "days|day"], (i) => (f.days ??= Number(t[i + 1]))],
      [["#", "days|day"], (i) => (f.days ??= Number(t[i]))],
      [["for", "a|1", "week"], () => (f.days ??= 7)],
      [["a|1", "week"], () => (f.days ??= 7)],
      [["for", "#", "weeks"], (i) => (f.days ??= 7 * Number(t[i + 1]))],
      [["#", "weeks"], (i) => (f.days ??= 7 * Number(t[i]))],
      [["for", "a|1", "month"], () => (f.days ??= 30)],
      [["a|1", "month"], () => (f.days ??= 30)],
      [["for", "#", "months"], (i) => (f.days ??= 30 * Number(t[i + 1]))],
      [["#", "months"], (i) => (f.days ??= 30 * Number(t[i]))],
      [["long", "term"], () => (f.continue = true)],
      [
        [
          "#",
          "tablet|tablets|tab|tabs|capsule|capsules|cap|caps|drop|drops|puff|puffs|ml|spray|sprays|unit|units|sachet|sachets|respule|respules",
        ],
        (i) => {
          f.amount = Number(t[i]);
          f.unit = UNIT_WORDS[t[i + 1]!]!;
        },
      ],
    ];
    for (const [seq, apply] of phrases) {
      if (match(i, seq) && !isStrengthBeforeForm(t, i, seq)) {
        apply(i);
        take(i, seq.length);
        break;
      }
    }
  }
  // Single words, after the phrases (so "once a week" isn't read as "once").
  t.forEach((tok, i) => {
    if (used.has(i)) return;
    const single: Record<string, () => void> = {
      sos: () => (f.how ??= { how: "sos" }),
      prn: () => (f.how ??= { how: "sos" }),
      daily: () => (f.how ??= { how: "pattern", pattern: ["1", "0", "0"] }),
      od: () => (f.how ??= { how: "pattern", pattern: ["1", "0", "0"] }),
      bd: () => (f.how ??= { how: "pattern", pattern: ["1", "0", "1"] }),
      bid: () => (f.how ??= { how: "pattern", pattern: ["1", "0", "1"] }),
      twice: () => (f.how ??= { how: "pattern", pattern: ["1", "0", "1"] }),
      tds: () => (f.how ??= { how: "pattern", pattern: ["1", "1", "1"] }),
      tid: () => (f.how ??= { how: "pattern", pattern: ["1", "1", "1"] }),
      thrice: () => (f.how ??= { how: "pattern", pattern: ["1", "1", "1"] }),
      qid: () => (f.how ??= { how: "hours", everyHours: 6 }),
      weekly: () => (f.how ??= { how: "weekly" }),
      bedtime: () => (f.how ??= { how: "bedtime" }),
      hs: () => (f.how ??= { how: "bedtime" }),
      once: () => (f.how ??= { how: "once" }),
      stat: () => (f.how ??= { how: "once" }),
      nose: () => (f.site ??= "nose"),
      nostril: () => (f.site ??= "nose"),
      nostrils: () => (f.site ??= "nose"),
      continue: () => (f.continue = true),
      ongoing: () => (f.continue = true),
    };
    if (single[tok]) {
      single[tok]!();
      used.add(i);
    }
  });
  return f;
}

/** Words that carry no meaning of their own here. */
const FILLER = new Set([
  "and",
  "for",
  "a",
  "an",
  "the",
  "to",
  "of",
  "with",
  "take",
  "give",
  "start",
  "then",
  "please",
  "times",
  "day",
  "per",
  "mg",
  "mcg",
  "g",
  "ml",
  "iu",
  "%",
  "-",
  "in",
  "on",
  "by",
  "mouth",
  "orally",
  "medicine",
  "dose",
]);

function editDistance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0]![j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i]![j] = Math.min(
        d[i - 1]![j]! + 1,
        d[i]![j - 1]! + 1,
        d[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
  }
  return d[a.length]![b.length]!;
}

const nameWords = (m: CatalogueMedicine) =>
  m.name
    .toLowerCase()
    .replace(/(\d),(\d)/g, "$1$2")
    .split(/[^a-z0-9.%]+/)
    .filter(Boolean);

/** A heard word matches a name word: exact, a prefix (≥ 4 letters), or a near miss on a long word. */
function wordMatches(heard: string, word: string): boolean {
  if (heard === word) return true;
  if (/^[a-z]{4,}$/.test(heard) && word.startsWith(heard)) return true;
  return heard.length >= 7 && word.length >= 7 && editDistance(heard, word) <= 2;
}

/**
 * The catalogue medicine the remaining words name: its first (generic) word must match one of the
 * heard words; more matching words (strength, form) win; ties go to catalogue order. Returns the
 * indexes of the words it used.
 */
function bestMatch(
  words: { w: string; i: number }[],
): { m: CatalogueMedicine; used: number[] } | null {
  let best: { m: CatalogueMedicine; used: number[]; score: number } | null = null;
  for (const m of MEDICINES) {
    const nw = nameWords(m);
    const first = words.some((x) => /[a-z]/.test(x.w) && wordMatches(x.w, nw[0]!));
    if (!first) continue;
    const used = words.filter((x) => nw.some((w) => wordMatches(x.w, w))).map((x) => x.i);
    // Each heard name word counts; a strength in the name that wasn't heard costs a little.
    const unheard = nw.filter((w) => /^\d/.test(w) && !words.some((x) => x.w === w)).length;
    const score = used.length * 10 - unheard;
    // Ties keep catalogue order (the first, most common form).
    if (!best || score > best.score) best = { m, used, score };
  }
  return best ? { m: best.m, used: best.used } : null;
}

const capitalise = (s: string) => s.replace(/^./, (c) => c.toUpperCase());

/** One medicine from what was said. */
export function parseMedicine(phrase: string): DictatedRow {
  const tokens = numbersToDigits(tokenize(phrase));
  const used = new Set<number>();
  const found = findPhrases(tokens, used);
  const rest = tokens.map((w, i) => ({ w, i })).filter((x) => !used.has(x.i));
  const match = bestMatch(rest);
  for (const i of match?.used ?? []) used.add(i);

  let drug: string;
  let route: MedicineDraft["route"] = null;
  let dosage: DosageDraft;
  if (match) {
    drug = match.m.name;
    route = match.m.route;
    dosage = dosageFromDefault(match.m.default, route);
  } else {
    // Free text: the words before the first understood phrase, as said.
    const firstUsed = Math.min(...[...used], tokens.length);
    const nameTokens = tokens.slice(0, firstUsed).filter((w) => w !== "-");
    for (let i = 0; i < firstUsed; i++) used.add(i);
    drug = capitalise(nameTokens.join(" ").replace(/(\d) (mg|mcg|ml|g)\b/g, "$1 $2"));
    dosage = emptyDosage();
  }

  if (found.amount !== undefined) dosage.amount = String(found.amount);
  if (found.unit) dosage.unit = found.unit;
  if (found.how) {
    dosage.how = found.how.how;
    dosage.pattern = found.how.pattern ?? ["", "", ""];
    if (found.how.everyHours !== undefined) {
      if ((EVERY_HOURS as readonly number[]).includes(found.how.everyHours)) {
        dosage.everyHours = found.how.everyHours;
      } else {
        // An interval the row can't hold: keep the default and say so.
        dosage.how = match ? dosageFromDefault(match.m.default, route).how : "pattern";
      }
    }
  }
  if (found.food && showsFood(route)) dosage.food = found.food;
  const kind = siteKindOf(route);
  if (found.site && kind && found.site.includes(kind === "nose" ? "nose" : kind)) {
    dosage.site = found.site;
  }
  if (found.continue) {
    dosage.duration = "continue";
    dosage.days = "";
  } else if (found.days !== undefined) {
    dosage.duration = "days";
    dosage.days = String(found.days);
  }

  const unparsed = tokens.filter((w, i) => !used.has(i) && !FILLER.has(w) && !/^[a-z]$/.test(w));
  const unknownInterval =
    found.how?.everyHours !== undefined &&
    !(EVERY_HOURS as readonly number[]).includes(found.how.everyHours);
  return {
    medicine: { drug, catalogueId: match?.m.id ?? null, route, dosage },
    unparsed: unknownInterval ? [...unparsed, `every ${found.how!.everyHours} hours`] : unparsed,
    heard: phrase.trim(),
  };
}

/** Every medicine in an utterance, in order. */
export function dictateMedicines(text: string): DictatedRow[] {
  return splitMedicines(text)
    .map(parseMedicine)
    .filter((r) => r.medicine.drug.trim());
}
