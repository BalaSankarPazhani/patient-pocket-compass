import { useEffect, useMemo, useState, type FormEvent, type KeyboardEvent } from "react";
import { toast } from "sonner";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, Loader2 } from "lucide-react";

import { PatientAvatar } from "@/components/patients/patient-avatar";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useIsMobile } from "@/hooks/use-mobile";
import { useTempUnit } from "@/hooks/use-temp-unit";
import { isVersionConflict } from "@/lib/fhir-client";
import { patientDisplayName, tokenWithInitials } from "@/lib/patient";
import { latestHeightQuery } from "@/lib/patient-queries";
import { clinicQuery, useCorrectVitals, useRecordVitals } from "@/lib/visit-queries";
import type { Visit } from "@/lib/visits";
import {
  bmiCategory,
  checkVitals,
  draftFromRecorded,
  emptyVitalsDraft,
  fieldRule,
  recordedVitals,
  type VitalField,
  type VitalsDraft,
} from "@/lib/vitals-entry";
import { cn } from "@/lib/utils";

interface Props {
  visit: Visit;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** "edit": correct the vitals already recorded on this visit (before the doctor calls in). */
  mode?: "record" | "edit";
}

/**
 * Record vitals for a visit at the front desk: a dialog, or a bottom sheet at phone width.
 * Saving is one FHIR transaction that also sends the patient to the doctor. In "edit" mode the
 * form opens with what was recorded and saves only the corrections, also in one transaction.
 */
export function RecordVitalsDialog({ visit, open, onOpenChange, mode = "record" }: Props) {
  const isMobile = useIsMobile();
  const name = visit.patient ? patientDisplayName(visit.patient) : "Patient";
  const description = `Token ${tokenWithInitials(visit.token, visit.patient)}${visit.reason ? ` · ${visit.reason}` : ""}`;
  // Focus systolic on open (Radix would otherwise focus the first button).
  const onOpenAutoFocus = (e: Event) => {
    e.preventDefault();
    document.getElementById(fieldId(visit.id, "systolic"))?.focus();
  };
  const header = (
    <div className="flex items-center gap-4 text-left">
      <PatientAvatar patient={visit.patient} size="lg" />
      <div className="min-w-0">
        <p className="eyebrow">{mode === "edit" ? "Correct vitals" : "Record vitals"}</p>
        {isMobile ? (
          <>
            <SheetTitle className="font-display text-2xl">{name}</SheetTitle>
            <SheetDescription className="text-base">{description}</SheetDescription>
          </>
        ) : (
          <>
            <DialogTitle className="font-display text-2xl">{name}</DialogTitle>
            <DialogDescription className="text-base">{description}</DialogDescription>
          </>
        )}
      </div>
    </div>
  );
  // The form unmounts on close, so every open starts empty.
  const form = open ? (
    <VitalsForm visit={visit} mode={mode} onDone={() => onOpenChange(false)} />
  ) : null;

  if (isMobile) {
    return (
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent
          side="bottom"
          className="max-h-[94vh] overflow-y-auto rounded-t-2xl px-4"
          onOpenAutoFocus={onOpenAutoFocus}
        >
          <SheetHeader>{header}</SheetHeader>
          {form}
        </SheetContent>
      </Sheet>
    );
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-h-[92vh] overflow-y-auto sm:max-w-xl"
        onOpenAutoFocus={onOpenAutoFocus}
      >
        <DialogHeader>{header}</DialogHeader>
        {form}
      </DialogContent>
    </Dialog>
  );
}

const fieldId = (visitId: string, field: VitalField) => `vitals-${visitId}-${field}`;

/** Field order for Enter-to-next, matching the layout. */
const ORDER: VitalField[] = [
  "systolic",
  "diastolic",
  "heartRate",
  "respiratoryRate",
  "temperature",
  "oxygenSaturation",
  "height",
  "weight",
];

function VitalsForm({
  visit,
  mode,
  onDone,
}: {
  visit: Visit;
  mode: "record" | "edit";
  onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const editing = mode === "edit";
  const [tempUnit, setTempUnit] = useTempUnit();
  // What was recorded, as read when the form opened (corrections are made against this).
  const [recorded] = useState(() => recordedVitals(visit.observations));
  const [draft, setDraft] = useState<VitalsDraft>(() =>
    editing ? draftFromRecorded(recorded, tempUnit) : emptyVitalsDraft(tempUnit),
  );
  const [prefilledHeight, setPrefilledHeight] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const record = useRecordVitals();
  const correct = useCorrectVitals();
  const saving = editing ? correct.isPending : record.isPending;

  // Warm the clinic lookup (for the performer) so the save itself is a single request.
  useEffect(() => {
    void queryClient.prefetchQuery(clinicQuery);
  }, [queryClient]);

  const height = useQuery({
    ...latestHeightQuery(visit.patientId ?? ""),
    enabled: Boolean(visit.patientId) && !editing,
  });
  // Record mode only: a correction starts from what was recorded (and the cached latest height
  // must not mark the recorded height as "unchanged, don't save").
  useEffect(() => {
    if (editing || typeof height.data !== "number") return;
    const text = String(height.data);
    setDraft((d) => (d.height ? d : { ...d, height: text }));
    setPrefilledHeight((p) => p || text);
  }, [height.data, editing]);

  const check = useMemo(() => checkVitals(draft, prefilledHeight), [draft, prefilledHeight]);
  const set = (field: VitalField, value: string) => setDraft((d) => ({ ...d, [field]: value }));
  const changeUnit = (unit: string) => {
    if (unit !== "F" && unit !== "C") return;
    setTempUnit(unit);
    setDraft((d) => ({ ...d, tempUnit: unit }));
  };

  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    setSubmitted(true);
    setSaveError(null);
    if (!check.values) {
      const first = ORDER.find((f) => check.errors[f]);
      if (first) document.getElementById(fieldId(visit.id, first))?.focus();
      return;
    }
    try {
      if (editing) {
        const saved = await correct.mutateAsync({ visit, values: check.values, recorded });
        if (!saved) toast.info("Nothing changed, so nothing was saved.");
      } else {
        await record.mutateAsync({ visit, values: check.values });
      }
      onDone();
    } catch (error) {
      setSaveError(
        isVersionConflict(error)
          ? editing
            ? "The doctor may have called this patient in, or the visit changed on another device, so nothing was saved. The queue has been refreshed."
            : "This visit was changed on another device, so nothing was saved. The queue has been refreshed — check the patient is still waiting, then save again."
          : error instanceof Error
            ? `Nothing was saved. ${error.message}`
            : "Nothing was saved. Try again.",
      );
    }
  };

  // Enter moves to the next field; on the last one it saves.
  const onKeyDown = (e: KeyboardEvent<HTMLFormElement>) => {
    if (e.key !== "Enter" || !(e.target instanceof HTMLInputElement)) return;
    const i = ORDER.findIndex((f) => fieldId(visit.id, f) === (e.target as HTMLInputElement).id);
    if (i < 0) return;
    e.preventDefault();
    const next = ORDER[i + 1];
    if (next) document.getElementById(fieldId(visit.id, next))?.focus();
    else void submit();
  };

  const field = (
    f: VitalField,
    opts: { label?: string; className?: string; notes?: boolean } = {},
  ) => {
    const rule = fieldRule(f, draft.tempUnit);
    const error = submitted ? check.errors[f] : undefined;
    const hint = check.hints[f];
    const id = fieldId(visit.id, f);
    return (
      <div className={cn("min-w-0 space-y-1.5", opts.className)}>
        {opts.label !== "" && (
          <Label htmlFor={id} className="text-base">
            {opts.label ?? rule.label}
          </Label>
        )}
        <div className="relative">
          <Input
            id={id}
            value={draft[f]}
            onChange={(e) => set(f, e.target.value)}
            inputMode={rule.decimals ? "decimal" : "numeric"}
            enterKeyHint={f === "weight" ? "done" : "next"}
            autoComplete="off"
            aria-invalid={Boolean(error)}
            aria-describedby={
              error || hint ? (opts.notes === false ? "vitals-bp-note" : `${id}-note`) : undefined
            }
            aria-label={opts.label === "" ? rule.label : undefined}
            className="h-12 w-full min-w-0 pr-14 text-lg"
          />
          <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">
            {rule.unit}
          </span>
        </div>
        {opts.notes !== false && (error || hint) && (
          <p
            id={`${id}-note`}
            className={cn("text-sm", error ? "text-destructive" : "text-secondary-foreground")}
          >
            {error ?? hint}
          </p>
        )}
      </div>
    );
  };

  const bpNote = submitted ? (check.errors.systolic ?? check.errors.diastolic) : undefined;
  const bpHint = check.hints.systolic ?? check.hints.diastolic;

  return (
    <form onSubmit={(e) => void submit(e)} onKeyDown={onKeyDown} noValidate className="space-y-5">
      <fieldset className="space-y-1.5">
        <legend className="mb-1.5 text-base font-medium">Blood pressure</legend>
        <div className="flex items-start gap-2">
          {field("systolic", { label: "", className: "flex-1", notes: false })}
          <span className="pt-2.5 text-2xl text-muted-foreground" aria-hidden="true">
            /
          </span>
          {field("diastolic", { label: "", className: "flex-1", notes: false })}
        </div>
        {/* BP notes read better once, under the pair, than under each half. */}
        {!(bpNote || bpHint) ? null : (
          <p
            id="vitals-bp-note"
            className={cn("text-sm", bpNote ? "text-destructive" : "text-secondary-foreground")}
          >
            {bpNote ?? [check.hints.systolic, check.hints.diastolic].filter(Boolean).join(" · ")}
          </p>
        )}
      </fieldset>

      <div className="grid gap-4 sm:grid-cols-2">
        {field("heartRate")}
        {field("respiratoryRate")}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <Label htmlFor={fieldId(visit.id, "temperature")} className="text-base">
              Temperature
            </Label>
            <ToggleGroup
              type="single"
              size="sm"
              variant="outline"
              value={draft.tempUnit}
              onValueChange={changeUnit}
              aria-label="Temperature unit"
            >
              <ToggleGroupItem value="F" className="h-8 px-2.5" aria-label="Fahrenheit">
                °F
              </ToggleGroupItem>
              <ToggleGroupItem value="C" className="h-8 px-2.5" aria-label="Celsius">
                °C
              </ToggleGroupItem>
            </ToggleGroup>
          </div>
          {field("temperature", { label: "" })}
        </div>
        {field("oxygenSaturation")}
        {field("height", {
          label:
            prefilledHeight && draft.height === prefilledHeight ? "Height (last visit)" : "Height",
        })}
        {field("weight")}
      </div>

      <div className="flex items-center justify-between rounded-lg border border-border bg-muted/50 px-4 py-3">
        <span className="text-base text-muted-foreground">BMI</span>
        <span className="text-right text-base text-foreground" aria-live="polite">
          {check.bmi !== null ? (
            <>
              <span className="font-display text-2xl">{check.bmi}</span>{" "}
              <span className="text-sm text-muted-foreground">kg/m²</span>
              <span
                className={cn(
                  "ml-2 font-medium",
                  bmiCategory(check.bmi) === "Normal"
                    ? "text-foreground"
                    : "text-secondary-foreground",
                )}
              >
                {bmiCategory(check.bmi)}
              </span>
              <span className="block text-xs text-muted-foreground">Asian cut-offs</span>
            </>
          ) : (
            <span className="text-sm text-muted-foreground">Enter height and weight</span>
          )}
        </span>
      </div>

      {submitted && check.errors.form && (
        <p className="text-sm text-destructive">{check.errors.form}</p>
      )}
      {saveError && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>{saveError}</AlertDescription>
        </Alert>
      )}

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" className="h-12 px-5 text-base" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" className="h-12 px-5 text-base" disabled={saving}>
          {saving && <Loader2 className="animate-spin" />}
          {editing ? "Save corrections" : "Save and send to doctor"}
        </Button>
      </div>
    </form>
  );
}
