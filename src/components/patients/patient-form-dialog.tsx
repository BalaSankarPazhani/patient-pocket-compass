import { useState, type FormEvent } from "react";
import * as RadioGroupPrimitive from "@radix-ui/react-radio-group";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, Loader2 } from "lucide-react";
import { toast } from "sonner";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { createPatient, updatePatient } from "@/lib/fhir-client";
import {
  EARLIEST_BIRTH_DATE,
  GENDERS,
  buildPatientResource,
  createPatientFormSchema,
  patientDisplayName,
  patientToFormValues,
  todayIso,
  type FhirPatient,
  type PatientFormValues,
} from "@/lib/patient";
import { cn } from "@/lib/utils";

type FieldName = keyof PatientFormValues;
type Draft = ReturnType<typeof patientToFormValues>;

const EMPTY: Draft = { given: "", family: "", gender: "", birthDate: "" };
const GENDER_LABELS: Record<(typeof GENDERS)[number], string> = {
  male: "Male",
  female: "Female",
  other: "Other",
  unknown: "Unknown",
};

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Patient being edited; null opens the form for a new patient. */
  patient: FhirPatient | null;
}

export function PatientFormDialog({ open, onOpenChange, patient }: Props) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        {/* Content unmounts when the dialog closes, so each open starts fresh. */}
        <PatientForm key={patient?.id ?? "new"} patient={patient} onDone={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function PatientForm({ patient, onDone }: { patient: FhirPatient | null; onDone: () => void }) {
  const isEdit = Boolean(patient?.id);
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<Draft>(() => (patient ? patientToFormValues(patient) : EMPTY));
  const [errors, setErrors] = useState<Partial<Record<FieldName, string>>>({});

  const mutation = useMutation({
    mutationFn: async (values: PatientFormValues) => {
      const resource = buildPatientResource(values, patient ?? undefined);
      if (patient?.id) return updatePatient(patient.id, resource);
      return createPatient(resource);
    },
    onSuccess: async (_saved, values) => {
      const name = `${values.given} ${values.family}`.trim();
      toast.success(isEdit ? `Updated ${name}` : `Added ${name}`);
      await queryClient.invalidateQueries({ queryKey: ["patients"] });
      onDone();
    },
  });

  const setField = (field: FieldName, value: string) => {
    setDraft((d) => ({ ...d, [field]: value }));
    if (errors[field]) setErrors((e) => ({ ...e, [field]: undefined }));
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    const result = createPatientFormSchema().safeParse(draft);
    if (!result.success) {
      const next: Partial<Record<FieldName, string>> = {};
      for (const issue of result.error.issues) {
        const field = issue.path[0] as FieldName | undefined;
        if (field && !next[field]) next[field] = issue.message;
      }
      setErrors(next);
      return;
    }
    setErrors({});
    mutation.mutate(result.data);
  };

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-6">
      <DialogHeader>
        <p className="eyebrow">{isEdit ? `PUT Patient/${patient?.id}` : "POST Patient"}</p>
        <DialogTitle className="font-display text-2xl font-semibold tracking-tight">
          {isEdit && patient ? `Edit ${patientDisplayName(patient)}` : "New patient"}
        </DialogTitle>
        <DialogDescription>
          {isEdit
            ? "Changes are saved directly to the FHIR server."
            : "The patient is created on the FHIR server."}
        </DialogDescription>
      </DialogHeader>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="given" label="Given name" error={errors.given}>
          <Input
            id="given"
            value={draft.given}
            onChange={(e) => setField("given", e.target.value)}
            placeholder="e.g. Mary Anne"
            autoComplete="off"
            aria-invalid={Boolean(errors.given)}
            maxLength={100}
          />
        </Field>
        <Field id="family" label="Family name" error={errors.family}>
          <Input
            id="family"
            value={draft.family}
            onChange={(e) => setField("family", e.target.value)}
            placeholder="e.g. Fernandes"
            autoComplete="off"
            aria-invalid={Boolean(errors.family)}
            maxLength={100}
          />
        </Field>
      </div>

      <Field id="gender" label="Gender" error={errors.gender}>
        <RadioGroupPrimitive.Root
          id="gender"
          value={draft.gender}
          onValueChange={(v) => setField("gender", v)}
          className="grid grid-cols-2 gap-2 sm:grid-cols-4"
          aria-invalid={Boolean(errors.gender)}
        >
          {GENDERS.map((g) => (
            <RadioGroupPrimitive.Item
              key={g}
              value={g}
              className={cn(
                "h-10 rounded-md border border-input bg-card text-sm font-medium text-foreground transition-colors",
                "hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                "data-[state=checked]:border-primary data-[state=checked]:bg-primary data-[state=checked]:text-primary-foreground",
              )}
            >
              {GENDER_LABELS[g]}
            </RadioGroupPrimitive.Item>
          ))}
        </RadioGroupPrimitive.Root>
      </Field>

      <Field id="birthDate" label="Date of birth" error={errors.birthDate}>
        <Input
          id="birthDate"
          type="date"
          value={draft.birthDate}
          min={EARLIEST_BIRTH_DATE}
          max={todayIso()}
          onChange={(e) => setField("birthDate", e.target.value)}
          aria-invalid={Boolean(errors.birthDate)}
          className="font-mono"
        />
      </Field>

      {mutation.isError && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertTitle>{isEdit ? "Couldn't update the patient" : "Couldn't create the patient"}</AlertTitle>
          <AlertDescription>{mutation.error.message}</AlertDescription>
        </Alert>
      )}

      <DialogFooter className="gap-2">
        <Button type="button" variant="ghost" onClick={onDone} disabled={mutation.isPending}>
          Cancel
        </Button>
        <Button type="submit" disabled={mutation.isPending}>
          {mutation.isPending && <Loader2 className="animate-spin" />}
          {isEdit ? "Save changes" : "Create patient"}
        </Button>
      </DialogFooter>
    </form>
  );
}

function Field({
  id,
  label,
  error,
  children,
}: {
  id: string;
  label: string;
  error: string | undefined;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className={cn(error && "text-destructive")}>
        {label}
      </Label>
      {children}
      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  );
}
