import { useId, useMemo, useState, type KeyboardEvent } from "react";
import { Check, ChevronDown, ClipboardCheck, Plus, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { useReminders } from "@/hooks/use-reminders";
import {
  freeKey,
  searchInvestigations,
  type InvestigationEntry,
  type InvestigationOption,
} from "@/lib/investigations";
import {
  reminderActions,
  reminderReasons,
  type Reminder,
  type ReminderAction,
} from "@/lib/reminders";
import { cn } from "@/lib/utils";

/**
 * "From this visit's reminders" at the top of Finish visit (spec 06 D): the same reminders as the
 * page's panel, each with its actions. An action adds an investigation or appends to Plan /
 * advice and then reads "Added ✓"; removing the investigation (or the text) undoes it. No action
 * adds a diagnosis or a medicine.
 */
export function VisitRemindersSection({
  patientId,
  now,
  investigations,
  plan,
  onAddInvestigation,
  onAppendPlan,
}: {
  patientId: string;
  now: Date;
  investigations: InvestigationEntry[];
  plan: string;
  onAddInvestigation: (entry: InvestigationEntry) => void;
  onAppendPlan: (text: string) => void;
}) {
  const id = useId();
  const { reminders, failed } = useReminders(patientId, now, { reuse: true });
  const [toggled, setToggled] = useState<boolean | null>(null);
  const count = reminders?.length ?? 0;
  const open = toggled ?? count > 0;

  const added = (a: ReminderAction) =>
    a.kind === "investigation"
      ? investigations.some((x) => x.key === a.key)
      : plan.includes(a.text);
  const run = (r: Reminder, a: ReminderAction) => {
    if (a.kind === "investigation") {
      onAddInvestigation({ key: a.key, label: a.label, reasons: reminderReasons(r) });
    } else {
      onAppendPlan(a.text);
    }
  };

  if (failed.length > 0) {
    return (
      <p className="text-sm text-destructive">
        Couldn't check this visit's reminders: the {failed.join(", ")} didn't load.
      </p>
    );
  }
  if (!reminders) return <Skeleton className="h-11 w-full bg-signal/30" />;
  if (count === 0) {
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <ClipboardCheck className="h-4 w-4" aria-hidden="true" />
        No reminders flagged for this visit.
      </p>
    );
  }

  return (
    <section
      aria-labelledby={`${id}-title`}
      className="rounded-xl border border-signal/70 bg-secondary text-secondary-foreground"
    >
      <h3 id={`${id}-title`}>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={`${id}-body`}
          onClick={() => setToggled(!open)}
          className="flex min-h-12 w-full items-center gap-2 rounded-xl px-4 text-left font-display text-lg text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ClipboardCheck className="h-5 w-5 shrink-0" aria-hidden="true" />
          <span className="flex-1">From this visit's reminders ({count})</span>
          <ChevronDown
            className={cn("h-4 w-4 transition-transform", open && "rotate-180")}
            aria-hidden="true"
          />
        </button>
      </h3>
      {open && (
        <div id={`${id}-body`} className="space-y-2.5 px-4 pb-3">
          <ol className="space-y-2.5">
            {reminders.map((r) => (
              <li key={r.id} className="rounded-lg border border-signal/60 bg-card/80 px-3 py-2.5">
                <p className="text-base font-semibold text-foreground">{r.title}</p>
                <p className="text-sm text-foreground">{r.why}</p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {reminderActions(r).map((a) => {
                    const done = added(a);
                    return (
                      <button
                        key={a.button}
                        type="button"
                        disabled={done}
                        onClick={() => run(r, a)}
                        className={cn(
                          "inline-flex min-h-9 items-center gap-1 rounded-full border px-3 text-sm",
                          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                          done
                            ? "border-[#cfe5cc] bg-[#dcefd9] text-[#1e4d2f]"
                            : "border-border bg-card text-foreground hover:bg-muted",
                        )}
                      >
                        {done ? (
                          <>
                            Added <Check className="h-3.5 w-3.5" aria-hidden="true" />
                            <span className="sr-only">: {a.button.replace(/^\+ /, "")}</span>
                          </>
                        ) : (
                          a.button
                        )}
                      </button>
                    );
                  })}
                </div>
              </li>
            ))}
          </ol>
          <p className="text-xs">
            Rule-based suggestions to check, never a diagnosis or a medicine · verify before acting
          </p>
        </div>
      )}
    </section>
  );
}

/**
 * Search-as-you-type over the common OPD tests, with free text. Arrow keys move, Enter picks the
 * highlighted test or adds what was typed.
 */
function InvestigationSearch({ onAdd }: { onAdd: (entry: InvestigationEntry) => void }) {
  const id = useId();
  const [query, setQuery] = useState("");
  const [highlight, setHighlight] = useState(-1);
  const options = useMemo(() => searchInvestigations(query), [query]);
  const text = query.trim();

  const done = () => {
    setQuery("");
    setHighlight(-1);
  };
  const pick = (o: InvestigationOption) => {
    onAdd({ key: o.key, label: o.label, reasons: [] });
    done();
  };
  const addFree = () => {
    if (!text) return;
    onAdd({ key: freeKey(text), label: text, reasons: [] });
    done();
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlight((h) => Math.min(h + 1, options.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlight((h) => Math.max(h - 1, -1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const o = options[highlight];
      if (o) pick(o);
      else addFree();
    } else if (e.key === "Escape" && query) {
      e.stopPropagation();
      setQuery("");
    }
  };

  return (
    <div>
      <Label htmlFor={id} className="text-base">
        Add an investigation{" "}
        <span className="text-sm font-normal text-muted-foreground">
          type, e.g. CBC, HbA1c, ECG
        </span>
      </Label>
      <Input
        id={id}
        role="combobox"
        aria-expanded={text.length > 0}
        aria-controls={`${id}-list`}
        aria-autocomplete="list"
        aria-activedescendant={highlight >= 0 ? `${id}-opt-${highlight}` : undefined}
        autoComplete="off"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setHighlight(-1);
        }}
        onKeyDown={onKeyDown}
        className="mt-1.5 h-12 text-base md:text-base"
      />
      {text && (
        <ul
          id={`${id}-list`}
          role="listbox"
          aria-label="Matching investigations"
          className="mt-1 overflow-hidden rounded-lg border border-border bg-popover shadow-md"
        >
          {options.map((o, i) => (
            <li
              key={o.key}
              id={`${id}-opt-${i}`}
              role="option"
              aria-selected={i === highlight}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(o)}
              className={cn(
                "flex min-h-11 cursor-pointer items-center justify-between gap-3 px-3 py-2 text-base",
                i === highlight ? "bg-muted" : "hover:bg-muted/60",
              )}
            >
              <span>{o.label}</span>
              <span className="text-sm capitalize text-muted-foreground">{o.category}</span>
            </li>
          ))}
          <li
            id={`${id}-opt-free`}
            role="option"
            aria-selected={false}
            onMouseDown={(e) => e.preventDefault()}
            onClick={addFree}
            className="flex min-h-11 cursor-pointer items-center gap-2 border-t border-border px-3 py-2 text-base text-muted-foreground hover:bg-muted/60"
          >
            <Plus className="h-4 w-4" aria-hidden="true" /> Add “{text}” as free text
          </li>
        </ul>
      )}
    </div>
  );
}

/** The panel's Investigations section: search, free text, and the tests ordered so far. */
export function InvestigationsField({
  investigations,
  errors,
  onAdd,
  onRemove,
}: {
  investigations: InvestigationEntry[];
  errors: Record<string, string>;
  onAdd: (entry: InvestigationEntry) => void;
  onRemove: (index: number) => void;
}) {
  return (
    <fieldset className="space-y-3">
      <legend className="mb-1 font-display text-lg text-foreground">
        Investigations <span className="font-sans text-sm text-muted-foreground">optional</span>
      </legend>
      <InvestigationSearch onAdd={onAdd} />
      {investigations.length > 0 && (
        <ul className="space-y-2">
          {investigations.map((x, i) => (
            <li
              key={x.key}
              className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2"
            >
              <span className="min-w-0 flex-1 text-base">
                {x.label}
                {x.key.startsWith("free:") && (
                  <span className="ml-1.5 text-sm text-muted-foreground">(free text)</span>
                )}
                {x.reasons.length > 0 && (
                  <span className="ml-1.5 text-sm text-muted-foreground">(from a reminder)</span>
                )}
              </span>
              <Button
                type="button"
                variant="ghost"
                className="h-9 w-9 p-0"
                aria-label={`Remove ${x.label}`}
                onClick={() => onRemove(i)}
              >
                <X />
              </Button>
              {errors[`investigation-${i}`] && (
                <p className="w-full text-sm text-destructive">{errors[`investigation-${i}`]}</p>
              )}
            </li>
          ))}
        </ul>
      )}
    </fieldset>
  );
}
