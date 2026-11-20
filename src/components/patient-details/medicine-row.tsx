import { useId, useMemo, useState, type KeyboardEvent, type ReactNode } from "react";
import { Check, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  DOSE_UNITS,
  EVERY_HOURS,
  FOODS,
  HOW_OFTEN,
  SITES,
  SITES_FOR,
  checkDosage,
  dosageFromDefault,
  dosageText,
  showsFood,
  siteKindOf,
  type DosageDraft,
} from "@/lib/dosage";
import type { MedicineDraft } from "@/lib/finish-visit";
import { MEDICINE_QUERY_MIN, searchMedicines, type CatalogueMedicine } from "@/lib/medicines";
import { cn } from "@/lib/utils";

const chip = (on: boolean) =>
  cn(
    "inline-flex min-h-9 items-center rounded-full border px-3 text-sm",
    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
    on
      ? "border-primary bg-primary text-primary-foreground"
      : "border-border bg-card text-foreground hover:bg-muted",
  );

/** A row of single-choice chips (role radiogroup). */
function Chips<T extends string | number | null>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { key: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-1.5">
      {options.map((o) => (
        <button
          key={String(o.key)}
          type="button"
          role="radio"
          aria-checked={value === o.key}
          onClick={() => onChange(o.key)}
          className={chip(value === o.key)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function Part({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] items-center gap-2">
      <span className="text-sm text-muted-foreground">{label}</span>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

const small = "h-9 text-base md:text-base";

/**
 * Search-as-you-type over the medicine catalogue (ARIA combobox, list autocomplete). From two
 * characters: up to eight names with their category. Arrow keys move, Enter or a click picks
 * (and fills the dosage row with the medicine's usual dose), Escape closes the list. Anything
 * typed that isn't picked is kept as written.
 */
function MedicineSearch({
  id,
  value,
  invalid,
  onType,
  onPick,
}: {
  id: string;
  value: string;
  invalid: boolean;
  onType: (text: string) => void;
  onPick: (m: CatalogueMedicine) => void;
}) {
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(-1);
  const options = useMemo(() => (open ? searchMedicines(value) : []), [open, value]);
  const searching = open && value.trim().length >= MEDICINE_QUERY_MIN;
  const expanded = searching && options.length > 0;

  const pick = (m: CatalogueMedicine) => {
    onPick(m);
    setOpen(false);
    setHighlight(-1);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setOpen(true);
      setHighlight((h) => Math.min(h + 1, options.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlight((h) => Math.max(h - 1, -1));
    } else if (e.key === "Enter") {
      if (!expanded) return;
      e.preventDefault();
      const o = options[highlight];
      if (o) pick(o);
      else setOpen(false);
    } else if (e.key === "Escape" && expanded) {
      e.stopPropagation();
      setOpen(false);
      setHighlight(-1);
    }
  };

  return (
    <div>
      <Input
        id={id}
        role="combobox"
        aria-expanded={expanded}
        aria-controls={`${id}-list`}
        aria-autocomplete="list"
        aria-activedescendant={expanded && highlight >= 0 ? `${id}-opt-${highlight}` : undefined}
        aria-describedby={`${id}-hint`}
        aria-invalid={invalid}
        autoComplete="off"
        value={value}
        onChange={(e) => {
          onType(e.target.value);
          setOpen(true);
          setHighlight(-1);
        }}
        onKeyDown={onKeyDown}
        onBlur={() => setOpen(false)}
        className="h-11 text-base md:text-base"
      />
      <p id={`${id}-hint`} className="sr-only">
        Type two letters to search the medicine list. A name not on the list is kept as typed.
      </p>
      {expanded && (
        <ul
          id={`${id}-list`}
          role="listbox"
          aria-label="Matching medicines"
          className="mt-1 overflow-hidden rounded-lg border border-border bg-popover shadow-md"
        >
          {options.map((o, i) => (
            <li
              key={o.id}
              id={`${id}-opt-${i}`}
              role="option"
              aria-selected={i === highlight}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(o)}
              className={cn(
                "flex min-h-11 cursor-pointer flex-wrap items-center justify-between gap-x-3 px-3 py-1.5 text-base",
                i === highlight ? "bg-muted" : "hover:bg-muted/60",
              )}
            >
              <span>{o.name}</span>
              <span className="text-sm text-muted-foreground">{o.category}</span>
            </li>
          ))}
        </ul>
      )}
      {searching && options.length === 0 && (
        <p className="mt-1 text-sm text-muted-foreground" role="status">
          Not on the list — kept as typed.
        </p>
      )}
    </div>
  );
}

/**
 * One medicine: the name (catalogue search or free text) and its structured dosage row, which
 * adapts to the form: amount and unit, how often, food (taken by mouth only), site (eye, ear,
 * nose: required), days or Continue. The line it will print is shown beneath.
 */
export function MedicineRow({
  index,
  medicine,
  errors,
  onChange,
  onRemove,
  onConfirm,
}: {
  index: number;
  medicine: MedicineDraft;
  errors: Record<string, string>;
  onChange: (patch: Partial<MedicineDraft>) => void;
  onRemove: (() => void) | undefined;
  /** A dictated draft row (spec 07 G): ✓ makes it an ordinary row. */
  onConfirm?: () => void;
}) {
  const id = useId();
  const n = index + 1;
  const d = medicine.dosage;
  const setDosage = (patch: Partial<DosageDraft>) => onChange({ dosage: { ...d, ...patch } });
  const kind = siteKindOf(medicine.route);
  const preview = medicine.drug.trim() ? checkDosage(d, medicine.route).value : null;
  const rowErrors = ["dictated", "drug", "amount", "pattern", "site", "days"]
    .map((k) => errors[`${k}-${index}`])
    .filter(Boolean)
    .join(" ");

  return (
    <div
      className={cn(
        "space-y-2.5 rounded-lg border p-3",
        medicine.dictated
          ? "border-2 border-dashed border-signal bg-[#fdf3dc]/50"
          : "border-border",
      )}
    >
      {medicine.dictated && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-semibold text-foreground">
            Dictated — check
            <span className="block text-sm font-normal text-muted-foreground">
              Heard: “{medicine.dictated.heard}”
            </span>
          </p>
          {onConfirm && (
            <Button
              type="button"
              variant="outline"
              className="h-10 text-sm"
              onClick={onConfirm}
              aria-label={`Confirm dictated medicine ${n}`}
            >
              <Check /> Confirm
            </Button>
          )}
        </div>
      )}
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1 space-y-1">
          <Label htmlFor={`${id}-drug`} className="text-sm">
            Medicine {n}
          </Label>
          <MedicineSearch
            id={`${id}-drug`}
            value={medicine.drug}
            invalid={Boolean(errors[`drug-${index}`])}
            onType={(text) =>
              onChange({
                drug: text,
                catalogueId: null,
                // Clearing the name forgets the picked medicine's form.
                ...(text.trim() ? {} : { route: null }),
              })
            }
            onPick={(m) =>
              onChange({
                drug: m.name,
                catalogueId: m.id,
                route: m.route,
                dosage: dosageFromDefault(m.default, m.route),
              })
            }
          />
        </div>
        {onRemove && (
          <Button
            type="button"
            variant="ghost"
            className="h-11 w-11 shrink-0 p-0"
            aria-label={`Remove medicine ${n}`}
            onClick={onRemove}
          >
            <X />
          </Button>
        )}
      </div>

      <fieldset className="space-y-2">
        <legend className="sr-only">Dosage for medicine {n}</legend>
        <Part label="Amount">
          <div className="flex items-center gap-2">
            <Input
              aria-label={`Amount, medicine ${n}`}
              inputMode="decimal"
              value={d.amount}
              onChange={(e) => setDosage({ amount: e.target.value })}
              aria-invalid={Boolean(errors[`amount-${index}`])}
              className={cn(small, "w-16")}
            />
            <select
              aria-label={`Unit, medicine ${n}`}
              value={d.unit}
              onChange={(e) => setDosage({ unit: e.target.value as DosageDraft["unit"] })}
              className="h-9 rounded-md border border-input bg-background px-2 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {[...DOSE_UNITS, "dose" as const].map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
            </select>
          </div>
        </Part>

        {kind && (
          <Part label="Site">
            <Chips
              label={`Site, medicine ${n}`}
              options={SITES_FOR[kind].map((s) => ({ key: s, label: SITES[s].label }))}
              value={d.site}
              onChange={(site) => setDosage({ site })}
            />
          </Part>
        )}

        <Part label="How often">
          <Chips
            label={`How often, medicine ${n}`}
            options={HOW_OFTEN}
            value={d.how}
            onChange={(how) => setDosage({ how })}
          />
        </Part>
        {d.how === "pattern" && (
          <Part label="">
            <div
              className="flex items-center gap-1.5"
              role="group"
              aria-label={`Pattern, medicine ${n}`}
            >
              {(["Morning", "Afternoon", "Night"] as const).map((slot, i) => (
                <span key={slot} className="contents">
                  {i > 0 && (
                    <span aria-hidden="true" className="text-muted-foreground">
                      -
                    </span>
                  )}
                  <Input
                    aria-label={`${slot}, medicine ${n}`}
                    title={slot}
                    inputMode="decimal"
                    value={d.pattern[i]}
                    onChange={(e) => {
                      const pattern = [...d.pattern] as DosageDraft["pattern"];
                      pattern[i] = e.target.value;
                      setDosage({ pattern });
                    }}
                    aria-invalid={Boolean(errors[`pattern-${index}`])}
                    className={cn(small, "w-12 text-center")}
                  />
                </span>
              ))}
              <span className="ml-1 text-sm text-muted-foreground">
                morning · afternoon · night
              </span>
            </div>
          </Part>
        )}
        {d.how === "hours" && (
          <Part label="">
            <Chips
              label={`Every how many hours, medicine ${n}`}
              options={EVERY_HOURS.map((h) => ({ key: h as number, label: `${h} h` }))}
              value={d.everyHours}
              onChange={(everyHours) => setDosage({ everyHours })}
            />
          </Part>
        )}

        {showsFood(medicine.route) && (
          <Part label="Food">
            <Chips
              label={`Food, medicine ${n}`}
              options={FOODS}
              value={d.food}
              onChange={(food) => setDosage({ food })}
            />
          </Part>
        )}

        <Part label="Duration">
          <div className="flex flex-wrap items-center gap-2">
            <Input
              aria-label={`Days, medicine ${n}`}
              inputMode="numeric"
              value={d.duration === "days" ? d.days : ""}
              disabled={d.duration === "continue"}
              onChange={(e) => setDosage({ days: e.target.value, duration: "days" })}
              aria-invalid={Boolean(errors[`days-${index}`])}
              className={cn(small, "w-16")}
            />
            <span className="text-sm text-muted-foreground">days</span>
            <button
              type="button"
              aria-pressed={d.duration === "continue"}
              onClick={() =>
                setDosage({ duration: d.duration === "continue" ? "days" : "continue" })
              }
              className={chip(d.duration === "continue")}
            >
              Continue (long-term)
            </button>
          </div>
        </Part>
      </fieldset>

      {preview && (
        <p className="text-sm text-muted-foreground">
          <span className="sr-only">Will print as: </span>
          {dosageText(preview)}
        </p>
      )}
      {medicine.dictated && medicine.dictated.unparsed.length > 0 && (
        <p className="text-sm text-foreground">
          Not understood:{" "}
          <span className="font-medium">{medicine.dictated.unparsed.join(" ")}</span>
        </p>
      )}
      {rowErrors && <p className="text-sm text-destructive">{rowErrors}</p>}
    </div>
  );
}
