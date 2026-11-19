import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type KeyboardEvent,
  type SetStateAction,
} from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, CalendarClock, Check, Loader2, Plus, X } from "lucide-react";

import { DictationButton } from "@/components/patient-details/dictation";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { useIsMobile } from "@/hooks/use-mobile";
import { groupConditionRows, toConditionRows, type ConditionRow } from "@/lib/clinical";
import { isVersionConflict } from "@/lib/fhir-client";
import {
  FOLLOW_UP_FOR_MAX,
  FOLLOW_UP_OPTIONS,
  checkFinishVisit,
  emptyMedicine,
  followUpWindow,
  searchDiagnoses,
  type DiagnosisEntry,
  type DiagnosisOption,
  type FinishVisitDraft,
  type MedicineDraft,
} from "@/lib/finish-visit";
import { clinicDate, formatClinicDay } from "@/lib/clinic-time";
import { patientDisplayName } from "@/lib/patient";
import { conditionsQuery } from "@/lib/patient-queries";
import { clinicQuery, useFinishVisit } from "@/lib/visit-queries";
import type { Visit } from "@/lib/visits";
import { cn } from "@/lib/utils";

interface Props {
  visit: Visit;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called after the visit is saved as finished. */
  onFinished: () => void;
}

/**
 * The doctor's "Finish visit" panel: notes, today's diagnoses, medicines. Saving is one FHIR
 * transaction; on failure the panel stays open with everything typed. Closing it ("Not yet")
 * keeps what was typed for as long as the patient page is open.
 */
export function FinishVisitPanel({ visit, open, onOpenChange, onFinished }: Props) {
  const isMobile = useIsMobile();
  const name = visit.patient ? patientDisplayName(visit.patient) : "Patient";
  // Held here, not in the form: the sheet unmounts its content when closed.
  const [draft, setDraft] = useState<FinishVisitDraft>(() => ({
    complaint: visit.reason,
    findings: "",
    plan: "",
    diagnoses: [],
    stillActive: [],
    medicines: [emptyMedicine()],
    followUp: "none",
    followUpFor: "",
  }));
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side={isMobile ? "bottom" : "right"}
        className={cn(
          "flex flex-col gap-0 p-0",
          isMobile ? "max-h-[94vh] rounded-t-2xl" : "w-full sm:max-w-xl",
        )}
      >
        <SheetHeader className="border-b border-border px-5 py-4 text-left">
          <p className="eyebrow">Finish visit</p>
          <SheetTitle className="font-display text-2xl">{name}</SheetTitle>
          <SheetDescription className="text-base">
            Token {visit.token ?? "—"}
            {visit.reason ? ` · ${visit.reason}` : ""}
          </SheetDescription>
        </SheetHeader>
        <FinishVisitForm
          visit={visit}
          draft={draft}
          setDraft={setDraft}
          onCancel={() => onOpenChange(false)}
          onDone={onFinished}
        />
      </SheetContent>
    </Sheet>
  );
}

function FinishVisitForm({
  visit,
  draft,
  setDraft,
  onCancel,
  onDone,
}: {
  visit: Visit;
  draft: FinishVisitDraft;
  setDraft: Dispatch<SetStateAction<FinishVisitDraft>>;
  onCancel: () => void;
  onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const finish = useFinishVisit();
  const conditions = useQuery({
    ...conditionsQuery(visit.patientId ?? ""),
    enabled: Boolean(visit.patientId),
  });
  const active = useMemo(
    () =>
      conditions.data
        ? groupConditionRows(toConditionRows(conditions.data.resources)).problems
        : [],
    [conditions.data],
  );
  const [submitted, setSubmitted] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const check = useMemo(() => checkFinishVisit(draft), [draft]);
  const errors = submitted ? check.errors : {};

  // Warm the clinic lookup (for Dr. Anu's reference) so the save itself is a single request.
  useEffect(() => {
    void queryClient.prefetchQuery(clinicQuery);
  }, [queryClient]);

  const set = <K extends keyof FinishVisitDraft>(key: K, value: FinishVisitDraft[K]) =>
    setDraft((d) => ({ ...d, [key]: value }));
  const toggleStillActive = (row: ConditionRow) =>
    setDraft((d) => ({
      ...d,
      stillActive: d.stillActive.includes(row.name)
        ? d.stillActive.filter((n) => n !== row.name)
        : [...d.stillActive, row.name],
    }));
  const addDiagnosis = (entry: DiagnosisEntry) =>
    setDraft((d) =>
      d.diagnoses.some((x) => x.label.toLowerCase() === entry.label.toLowerCase())
        ? d
        : { ...d, diagnoses: [...d.diagnoses, entry] },
    );
  const setMedicine = (i: number, patch: Partial<MedicineDraft>) =>
    setDraft((d) => ({
      ...d,
      medicines: d.medicines.map((m, j) => (j === i ? { ...m, ...patch } : m)),
    }));

  const submit = async () => {
    setSubmitted(true);
    setSaveError(null);
    if (!check.values) return;
    try {
      await finish.mutateAsync({ visit, values: check.values });
      onDone();
    } catch (error) {
      setSaveError(
        isVersionConflict(error)
          ? "This visit was changed on another device, so nothing was saved. Your notes are still here — check the queue, then finish again."
          : error instanceof Error
            ? `Nothing was saved. ${error.message}`
            : "Nothing was saved. Try again.",
      );
    }
  };

  return (
    <>
      <div className="flex-1 space-y-6 overflow-y-auto px-5 py-5">
        <fieldset className="space-y-3">
          <legend className="mb-1 font-display text-lg text-foreground">Notes</legend>
          <NoteField
            label="Complaint"
            value={draft.complaint}
            onChange={(v) => set("complaint", v)}
            error={errors["complaint"]}
            rows={2}
          />
          <NoteField
            label="Findings"
            value={draft.findings}
            onChange={(v) => set("findings", v)}
            error={errors["findings"]}
            rows={3}
          />
          <NoteField
            label="Plan / advice"
            value={draft.plan}
            onChange={(v) => set("plan", v)}
            error={errors["plan"]}
            rows={3}
          />
        </fieldset>

        <fieldset className="space-y-3">
          <legend className="mb-1 font-display text-lg text-foreground">
            Diagnosis today{" "}
            <span className="font-sans text-sm text-muted-foreground">optional</span>
          </legend>
          {active.length > 0 && (
            <div>
              <p className="text-sm text-muted-foreground">
                Already on the problem list — tap to confirm still active:
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                {active.map((row) => {
                  const on = draft.stillActive.includes(row.name);
                  return (
                    <button
                      key={row.id}
                      type="button"
                      aria-pressed={on}
                      onClick={() => toggleStillActive(row)}
                      className={cn(
                        "inline-flex min-h-10 items-center gap-1.5 rounded-full border px-3 text-sm",
                        on
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-border bg-card text-foreground hover:bg-muted",
                      )}
                    >
                      {on && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
                      {row.name}
                      {on && <span className="sr-only">, still active</span>}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          <DiagnosisSearch active={active} onAdd={addDiagnosis} onConfirm={toggleStillActive} />
          {draft.diagnoses.length > 0 && (
            <ul className="space-y-2">
              {draft.diagnoses.map((d, i) => (
                <li
                  key={d.label}
                  className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2"
                >
                  <span className="min-w-0 flex-1 text-base">
                    {d.label}
                    {!d.code && (
                      <span className="ml-1.5 text-sm text-muted-foreground">(free text)</span>
                    )}
                  </span>
                  <button
                    type="button"
                    aria-pressed={d.suspected}
                    onClick={() =>
                      set(
                        "diagnoses",
                        draft.diagnoses.map((x, j) =>
                          j === i ? { ...x, suspected: !x.suspected } : x,
                        ),
                      )
                    }
                    className={cn(
                      "min-h-9 rounded-full border px-3 text-sm",
                      d.suspected
                        ? "border-signal bg-signal text-signal-foreground"
                        : "border-border bg-card text-muted-foreground",
                    )}
                  >
                    Suspected
                  </button>
                  <Button
                    type="button"
                    variant="ghost"
                    className="h-9 w-9 p-0"
                    aria-label={`Remove ${d.label}`}
                    onClick={() =>
                      set(
                        "diagnoses",
                        draft.diagnoses.filter((_, j) => j !== i),
                      )
                    }
                  >
                    <X />
                  </Button>
                  {errors[`diagnosis-${i}`] && (
                    <p className="w-full text-sm text-destructive">{errors[`diagnosis-${i}`]}</p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </fieldset>

        <fieldset className="space-y-3">
          <legend className="mb-1 font-display text-lg text-foreground">
            Medicines today{" "}
            <span className="font-sans text-sm text-muted-foreground">optional</span>
          </legend>
          {draft.medicines.map((m, i) => (
            <MedicineRow
              key={i}
              index={i}
              medicine={m}
              errors={errors}
              onChange={(patch) => setMedicine(i, patch)}
              onRemove={
                draft.medicines.length > 1
                  ? () =>
                      set(
                        "medicines",
                        draft.medicines.filter((_, j) => j !== i),
                      )
                  : undefined
              }
            />
          ))}
          <Button
            type="button"
            variant="outline"
            className="h-11 text-base"
            onClick={() => set("medicines", [...draft.medicines, emptyMedicine()])}
          >
            <Plus /> Add medicine
          </Button>
        </fieldset>

        <FollowUpField
          value={draft.followUp}
          reason={draft.followUpFor}
          error={errors["followUpFor"]}
          onChange={(followUp) => set("followUp", followUp)}
          onReasonChange={(followUpFor) => set("followUpFor", followUpFor)}
        />

        {submitted && Object.keys(check.errors).length > 0 && (
          <p className="text-sm text-destructive">Fix the fields marked above, then finish.</p>
        )}
        {saveError && (
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" />
            <AlertDescription>{saveError}</AlertDescription>
          </Alert>
        )}
      </div>

      <SheetFooter className="flex-col-reverse gap-2 border-t border-border px-5 py-4 sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" className="h-12 px-5 text-base" onClick={onCancel}>
          Not yet
        </Button>
        <Button
          type="button"
          className="h-12 px-5 text-base"
          disabled={finish.isPending}
          onClick={() => void submit()}
        >
          {finish.isPending ? <Loader2 className="animate-spin" /> : <Check />}
          Finish visit
        </Button>
      </SheetFooter>
    </>
  );
}

/** "Wed 2 Dec – Sun 6 Dec" for a requested window. */
function windowText(start: string, end: string): string {
  const short = (date: string) => {
    const [weekday, day] = formatClinicDay(date).split(", ");
    return `${weekday!.slice(0, 3)} ${day}`;
  };
  return `${short(start)} – ${short(end)}`;
}

/** The doctor's follow-up: None or a period, and optionally what it is for. */
function FollowUpField({
  value,
  reason,
  error,
  onChange,
  onReasonChange,
}: {
  value: FinishVisitDraft["followUp"];
  reason: string;
  error: string | undefined;
  onChange: (value: FinishVisitDraft["followUp"]) => void;
  onReasonChange: (reason: string) => void;
}) {
  const id = useId();
  const option = FOLLOW_UP_OPTIONS.find((o) => o.key === value);
  const window = option ? followUpWindow(option, clinicDate()) : null;
  const chips = [{ key: "none" as const, label: "None" }, ...FOLLOW_UP_OPTIONS];
  return (
    <fieldset className="space-y-3">
      <legend className="mb-1 flex items-center gap-2 font-display text-lg text-foreground">
        <CalendarClock className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
        Follow-up
      </legend>
      <div role="radiogroup" aria-label="Follow-up in" className="flex flex-wrap gap-2">
        {chips.map((c) => (
          <button
            key={c.key}
            type="button"
            role="radio"
            aria-checked={value === c.key}
            onClick={() => onChange(c.key)}
            className={cn(
              "inline-flex min-h-11 items-center rounded-full border px-4 text-base",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              value === c.key
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border bg-card text-foreground hover:bg-muted",
            )}
          >
            {c.label}
          </button>
        ))}
      </div>
      {window && (
        <div className="space-y-1.5">
          <p className="text-sm text-muted-foreground">
            The front desk books it at checkout, between {windowText(window.start, window.end)}.
          </p>
          <Label htmlFor={id} className="text-base">
            For <span className="text-sm font-normal text-muted-foreground">optional</span>
          </Label>
          <Input
            id={id}
            value={reason}
            maxLength={FOLLOW_UP_FOR_MAX}
            placeholder="e.g. BP review"
            onChange={(e) => onReasonChange(e.target.value)}
            aria-invalid={Boolean(error)}
            className="h-11 text-base md:text-base"
          />
          {error && <p className="text-sm text-destructive">{error}</p>}
        </div>
      )}
    </fieldset>
  );
}

function NoteField({
  label,
  value,
  onChange,
  error,
  rows,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  error: string | undefined;
  rows: number;
}) {
  const id = useId();
  const ref = useRef<HTMLTextAreaElement>(null);
  const [interim, setInterim] = useState("");
  return (
    <div className="space-y-1.5">
      <div className="flex min-h-10 items-end justify-between gap-2">
        <Label htmlFor={id} className="text-base">
          {label}
        </Label>
        <DictationButton
          label={label}
          textarea={ref}
          value={value}
          onChange={onChange}
          onInterim={setInterim}
        />
      </div>
      <Textarea
        id={id}
        ref={ref}
        value={value}
        rows={rows}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? `${id}-error` : undefined}
        className="min-h-0 text-base md:text-base"
      />
      {interim && (
        <p className="text-base italic text-muted-foreground" aria-live="polite">
          {interim}…
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * Search-as-you-type over the local diagnosis list. Arrow keys move, Enter picks the highlighted
 * option, or adds what was typed as free text when nothing is highlighted. A diagnosis already
 * on the problem list confirms it as still active instead of adding a duplicate.
 */
function DiagnosisSearch({
  active,
  onAdd,
  onConfirm,
}: {
  active: ConditionRow[];
  onAdd: (entry: DiagnosisEntry) => void;
  onConfirm: (row: ConditionRow) => void;
}) {
  const id = useId();
  const [query, setQuery] = useState("");
  const [highlight, setHighlight] = useState(-1);
  const options = useMemo(() => searchDiagnoses(query), [query]);
  const activeFor = (o: DiagnosisOption) => active.find((r) => r.code === o.code);
  const text = query.trim();

  const pick = (o: DiagnosisOption) => {
    const existing = activeFor(o);
    if (existing) onConfirm(existing);
    else onAdd({ label: o.label, code: o.code, suspected: Boolean(o.suspected) });
    setQuery("");
    setHighlight(-1);
  };
  const addFree = () => {
    if (!text) return;
    onAdd({ label: text, code: null, suspected: false });
    setQuery("");
    setHighlight(-1);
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
        Add a diagnosis
      </Label>
      <Input
        id={id}
        role="combobox"
        aria-expanded={text.length > 0}
        aria-controls={`${id}-list`}
        aria-autocomplete="list"
        aria-activedescendant={highlight >= 0 ? `${id}-opt-${highlight}` : undefined}
        autoComplete="off"
        placeholder="Type, e.g. fever, URTI, dengue"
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
          aria-label="Matching diagnoses"
          className="mt-1 overflow-hidden rounded-lg border border-border bg-popover shadow-md"
        >
          {options.map((o, i) => {
            const existing = activeFor(o);
            return (
              <li
                key={o.code}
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
                <span className="text-sm text-muted-foreground">
                  {existing ? "on the list — confirm" : o.suspected ? "usually suspected" : ""}
                </span>
              </li>
            );
          })}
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

function MedicineRow({
  index,
  medicine,
  errors,
  onChange,
  onRemove,
}: {
  index: number;
  medicine: MedicineDraft;
  errors: Record<string, string>;
  onChange: (patch: Partial<MedicineDraft>) => void;
  onRemove: (() => void) | undefined;
}) {
  const id = useId();
  const rowErrors = [errors[`drug-${index}`], errors[`dosage-${index}`], errors[`days-${index}`]]
    .filter(Boolean)
    .join(" ");
  return (
    <div className="rounded-lg border border-border p-3">
      <div className="grid grid-cols-[minmax(0,1fr)_5rem_auto] gap-2 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_5rem_auto]">
        <div className="col-span-3 space-y-1 sm:col-span-1">
          <Label htmlFor={`${id}-drug`} className="text-sm">
            Medicine
          </Label>
          <Input
            id={`${id}-drug`}
            value={medicine.drug}
            placeholder="Paracetamol 650 mg"
            onChange={(e) => onChange({ drug: e.target.value })}
            aria-invalid={Boolean(errors[`drug-${index}`])}
            className="h-11 text-base md:text-base"
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${id}-dosage`} className="text-sm">
            Dosage
          </Label>
          <Input
            id={`${id}-dosage`}
            value={medicine.dosage}
            placeholder="1-0-1"
            onChange={(e) => onChange({ dosage: e.target.value })}
            aria-invalid={Boolean(errors[`dosage-${index}`])}
            className="h-11 text-base md:text-base"
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${id}-days`} className="text-sm">
            Days
          </Label>
          <Input
            id={`${id}-days`}
            value={medicine.days}
            inputMode="numeric"
            placeholder="5"
            onChange={(e) => onChange({ days: e.target.value })}
            aria-invalid={Boolean(errors[`days-${index}`])}
            className="h-11 w-20 text-base md:text-base"
          />
        </div>
        <div className="flex items-end">
          {onRemove && (
            <Button
              type="button"
              variant="ghost"
              className="h-11 w-11 p-0"
              aria-label={`Remove medicine ${index + 1}`}
              onClick={onRemove}
            >
              <X />
            </Button>
          )}
        </div>
      </div>
      {rowErrors && <p className="mt-1.5 text-sm text-destructive">{rowErrors}</p>}
    </div>
  );
}
