import { useState, type FormEvent } from "react";
import * as RadioGroupPrimitive from "@radix-ui/react-radio-group";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { AlertCircle, Loader2, RotateCw } from "lucide-react";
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
import { Skeleton } from "@/components/ui/skeleton";
import { ShowToPatientButton } from "@/components/counter/show-to-patient";
import { PatientAvatar } from "@/components/patients/patient-avatar";
import { PhotoCaptureDialog, type TakenPhoto } from "@/components/patients/photo-capture-dialog";
import { PossibleMatches } from "@/components/patients/possible-matches";
import { useCounterFollow } from "@/hooks/use-counter";
import { counterClinic, enrolmentPayload } from "@/lib/counter";
import { patientAbha } from "@/lib/abha";
import { AbhaTakenError } from "@/lib/abha-unique";
import {
  createPatient,
  findAbhaHolder,
  isVersionConflict,
  savePatientTransaction,
  updatePatient,
} from "@/lib/fhir-client";
import { clinicNow, toClinicIso } from "@/lib/clinic-time";
import { patientQuery } from "@/lib/patient-queries";
import {
  ADDRESS_MAX,
  EARLIEST_BIRTH_DATE,
  GENDERS,
  MAX_AGE,
  buildNameText,
  buildPatientPhotoTransaction,
  buildPatientResource,
  createPatientFormSchema,
  patientDisplayName,
  patientPhotoSrc,
  patientToFormValues,
  todayIso,
  type FhirPatient,
  type PatientFormValues,
} from "@/lib/patient";
import { clinicProfileQuery, useClinicProfile } from "@/lib/visit-queries";
import { cn } from "@/lib/utils";

type FieldName = keyof PatientFormValues;
type Draft = ReturnType<typeof patientToFormValues>;

const EMPTY: Draft = {
  initials: "",
  given: "",
  family: "",
  gender: "",
  birthMode: "exact",
  birthDate: "",
  age: "",
  mobile: "",
  email: "",
  address: "",
  abha: "",
};
const GENDER_LABELS: Record<(typeof GENDERS)[number], string> = {
  male: "Male",
  female: "Female",
  other: "Other",
  unknown: "Unknown",
};

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Id of the patient to edit; null opens the form for a new patient. */
  patientId: string | null;
  /** New patient only: the user chose an existing patient from the possible matches. */
  onUseExisting?: (patient: FhirPatient & { id: string }) => void;
}

export function PatientFormDialog({ open, onOpenChange, patientId, onUseExisting }: Props) {
  const close = () => onOpenChange(false);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-lg">
        {/* Content unmounts when the dialog closes, so each open starts fresh. */}
        {patientId ? (
          <EditPatient key={patientId} patientId={patientId} onDone={close} />
        ) : (
          <PatientForm
            key="new"
            patient={null}
            onDone={close}
            {...(onUseExisting
              ? {
                  onUseExisting: (p: FhirPatient & { id: string }) => {
                    close();
                    onUseExisting(p);
                  },
                }
              : {})}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

/**
 * Loads the patient from the server before editing (never the list's copy), so a save
 * carries every field on the server and the version that was actually edited.
 */
function EditPatient({ patientId, onDone }: { patientId: string; onDone: () => void }) {
  const query = useQuery(patientQuery(patientId));
  // Bumped by "Reload" so the form restarts from the freshly fetched version.
  const [reloads, setReloads] = useState(0);

  const header = (
    <DialogHeader>
      <DialogTitle className="font-display text-2xl tracking-tight">Edit patient</DialogTitle>
      <DialogDescription>Loading the latest details…</DialogDescription>
    </DialogHeader>
  );

  if (!query.data) {
    return (
      <div className="space-y-6">
        {header}
        {query.error ? (
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" />
            <AlertTitle>Couldn't load the patient</AlertTitle>
            <AlertDescription className="space-y-3">
              <p>{query.error.message}</p>
              <Button size="sm" variant="outline" onClick={() => void query.refetch()}>
                <RotateCw /> Try again
              </Button>
            </AlertDescription>
          </Alert>
        ) : (
          <div className="space-y-6" aria-busy="true">
            <div className="grid gap-4 sm:grid-cols-2">
              <FieldSkeleton />
              <FieldSkeleton />
            </div>
            <FieldSkeleton />
            <FieldSkeleton />
          </div>
        )}
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onDone}>
            Cancel
          </Button>
        </DialogFooter>
      </div>
    );
  }

  const reload = async () => {
    const result = await query.refetch();
    if (result.error) throw result.error;
    setReloads((n) => n + 1);
  };

  return <PatientForm key={reloads} patient={query.data} onDone={onDone} onReload={reload} />;
}

const isFullDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v);

/** "Stored as born about 1951" under the age box. */
function ageHint(age: string): string {
  const n = /^\d{1,3}$/.test(age.trim()) ? Number(age.trim()) : NaN;
  if (!(n >= 0 && n <= MAX_AGE)) return "When the date of birth isn't known.";
  return `Saved as born about ${Number(todayIso().slice(0, 4)) - n}.`;
}

function FieldSkeleton() {
  return (
    <div className="space-y-2">
      <Skeleton className="h-4 w-24" />
      <Skeleton className="h-10 w-full" />
    </div>
  );
}

export function PatientForm({
  patient: initialPatient,
  onDone,
  onReload,
  onSaved,
  onUseExisting,
}: {
  patient: FhirPatient | null;
  onDone: () => void;
  /** Refetches the patient and restarts the form; throws when the refetch fails. */
  onReload?: () => Promise<void>;
  /** Called with the server's copy after a successful save, before onDone. */
  onSaved?: (saved: FhirPatient | null) => void;
  /** New patient only: shows possible existing patients; called when one is chosen. */
  onUseExisting?: (patient: FhirPatient & { id: string }) => void;
}) {
  // The version this form edits. Later background refetches don't change it, so a save
  // always carries the version the user saw; a newer one on the server is a conflict.
  const [patient] = useState(initialPatient);
  const isEdit = Boolean(patient?.id);
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<Draft>(() => (patient ? patientToFormValues(patient) : EMPTY));
  const [errors, setErrors] = useState<Partial<Record<FieldName, string>>>({});
  const [reloading, setReloading] = useState(false);
  const [reloadError, setReloadError] = useState<string | null>(null);
  // The mobile shows on the patient view only while the desk is on that field (spec 07 B1).
  const [mobileActive, setMobileActive] = useState(false);
  const { letterhead } = useClinicProfile();
  const enrolment = enrolmentPayload(counterClinic(letterhead), draft, {
    editingMobile: mobileActive,
    photo: patient ? patientPhotoSrc(patient) : null,
  });
  // With a counter window open, its view follows the form as the desk types.
  useCounterFollow(enrolment, true);
  // A new photo (spec 07 E), taken with consent; saved with the patient in one transaction.
  const [photo, setPhoto] = useState<TakenPhoto | null>(null);
  const [photoOpen, setPhotoOpen] = useState(false);

  const mutation = useMutation({
    mutationFn: async (values: PatientFormValues) => {
      // One ABHA, one patient (spec 12 0.3): one search when the ABHA is new or changed. The
      // proxy checks again on the server.
      if (values.abha && values.abha !== (patient ? patientAbha(patient) : null)) {
        const holder = await findAbhaHolder(values.abha, patient?.id ?? null);
        if (holder) throw new AbhaTakenError(holder);
      }
      const { organization } = await queryClient.fetchQuery(clinicProfileQuery);
      const resource = buildPatientResource(values, patient ?? undefined, undefined, {
        reference: `Organization/${organization.id}`,
        display: String(organization["name"] ?? "Swasthya Clinic"),
      });
      if (photo) {
        return savePatientTransaction(
          buildPatientPhotoTransaction({
            resource,
            ...(patient?.id ? { edited: patient } : {}),
            photo: { contentType: photo.image.contentType, base64: photo.image.base64 },
            now: toClinicIso(clinicNow()),
            binaryPlaceholder: crypto.randomUUID(),
            patientPlaceholder: crypto.randomUUID(),
          }),
        );
      }
      if (patient?.id) return updatePatient(patient.id, resource, patient);
      return createPatient(resource);
    },
    onSuccess: async (saved, values) => {
      const name = buildNameText(values.initials, values.given.trim().split(/\s+/), values.family);
      toast.success(isEdit ? `Updated ${name}` : `Added ${name}`);
      await queryClient.invalidateQueries({ queryKey: ["patients"] });
      // The queue's token initials come from the day's visits (spec 12 A2).
      void queryClient.invalidateQueries({ queryKey: ["visits", "day"] });
      onSaved?.(saved);
      onDone();
    },
  });
  const conflict = isVersionConflict(mutation.error);
  const abhaTaken = mutation.error instanceof AbhaTakenError ? mutation.error.holder : null;

  const reload = async () => {
    if (!onReload) return;
    setReloading(true);
    setReloadError(null);
    try {
      await onReload();
    } catch (error) {
      setReloadError(error instanceof Error ? error.message : "Couldn't reload the patient.");
      setReloading(false);
    }
  };

  const setField = (field: FieldName, value: string) => {
    setDraft((d) => ({ ...d, [field]: value }));
    if (errors[field]) setErrors((e) => ({ ...e, [field]: undefined }));
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    // After a version conflict, only Reload (which restarts the form) can make Save usable again.
    if (conflict) return;
    const result = createPatientFormSchema(
      todayIso(),
      patient?.birthDate,
      patient ? patientToFormValues(patient).mobile : undefined,
    ).safeParse(draft);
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
    <form
      onSubmit={onSubmit}
      noValidate
      className="space-y-6"
      onFocusCapture={(e) => {
        const el = e.target as HTMLElement;
        if (el.id === "mobile") setMobileActive(true);
        else if (el.tagName === "INPUT" || el.getAttribute("role") === "radio") {
          setMobileActive(false);
        }
      }}
    >
      <DialogHeader>
        <DialogTitle className="font-display text-2xl tracking-tight">
          {isEdit && patient ? `Edit ${patientDisplayName(patient)}` : "New patient"}
        </DialogTitle>
        <DialogDescription>
          {isEdit
            ? "Changes are saved for everyone at the clinic."
            : "Add a patient to the clinic's register."}
        </DialogDescription>
      </DialogHeader>

      <div className="flex items-center gap-4">
        {photo ? (
          <img
            src={photo.preview}
            alt="New photo"
            width={64}
            height={64}
            className="h-16 w-16 shrink-0 rounded-full object-cover"
          />
        ) : (
          <PatientAvatar patient={patient} size="lg" />
        )}
        <div className="space-y-1">
          <Button
            type="button"
            variant="outline"
            className="h-10 text-sm"
            onClick={() => setPhotoOpen(true)}
          >
            {photo || (patient && patientPhotoSrc(patient)) ? "Change photo" : "Add photo"}
          </Button>
          <p className="text-sm text-muted-foreground">
            {photo ? "Taken with consent; saved with the patient." : "Optional, with consent."}
          </p>
        </div>
      </div>
      <PhotoCaptureDialog open={photoOpen} onOpenChange={setPhotoOpen} onUse={setPhoto} />

      <div className="grid gap-4 sm:grid-cols-[6rem_minmax(0,1fr)_minmax(0,1fr)]">
        <Field id="initials" label="Initial(s)" hint="Optional" error={errors.initials}>
          <Input
            id="initials"
            value={draft.initials}
            onChange={(e) => setField("initials", e.target.value)}
            placeholder="e.g. G."
            autoComplete="off"
            aria-invalid={Boolean(errors.initials)}
            maxLength={6}
          />
        </Field>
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
        <Field id="family" label="Family name" hint="Optional" error={errors.family}>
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

      <fieldset className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <legend
            className={cn(
              "text-sm font-medium leading-none",
              (errors.birthDate || errors.age) && "text-destructive",
            )}
          >
            Date of birth
          </legend>
          <div role="radiogroup" aria-label="Date of birth known" className="inline-flex gap-1">
            {(
              [
                ["exact", "Exact date"],
                ["age", "Age only"],
              ] as const
            ).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                role="radio"
                aria-checked={draft.birthMode === mode}
                onClick={() => {
                  setDraft((d) => ({ ...d, birthMode: mode }));
                  setErrors(({ birthDate: _date, age: _age, ...rest }) => rest);
                }}
                className={cn(
                  "min-h-10 rounded-full border px-3 text-sm font-medium transition-colors",
                  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  draft.birthMode === mode
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-input bg-card text-foreground hover:bg-muted",
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        {draft.birthMode === "exact" ? (
          <>
            <Input
              id="birthDate"
              type={isFullDate(draft.birthDate) || !draft.birthDate ? "date" : "text"}
              value={draft.birthDate}
              min={EARLIEST_BIRTH_DATE}
              max={todayIso()}
              onChange={(e) => setField("birthDate", e.target.value)}
              aria-label="Date of birth"
              aria-invalid={Boolean(errors.birthDate)}
            />
            {errors.birthDate && <p className="text-sm text-destructive">{errors.birthDate}</p>}
          </>
        ) : (
          <>
            <div className="flex items-center gap-2">
              <Input
                id="age"
                value={draft.age}
                inputMode="numeric"
                maxLength={3}
                placeholder="e.g. 75"
                onChange={(e) => setField("age", e.target.value)}
                aria-label="Age in years"
                aria-invalid={Boolean(errors.age)}
                aria-describedby="age-hint"
                className="w-24"
              />
              <span className="text-base text-muted-foreground">years</span>
            </div>
            <p id="age-hint" className="text-sm text-muted-foreground">
              {ageHint(draft.age)}
            </p>
            {errors.age && <p className="text-sm text-destructive">{errors.age}</p>}
          </>
        )}
      </fieldset>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="mobile" label="Mobile" hint="Optional" error={errors.mobile}>
          <div className="flex">
            <span className="inline-flex items-center rounded-l-md border border-r-0 border-input bg-muted px-3 text-base text-muted-foreground">
              +91
            </span>
            <Input
              id="mobile"
              type="tel"
              inputMode="tel"
              autoComplete="off"
              value={draft.mobile}
              onChange={(e) => setField("mobile", e.target.value)}
              placeholder="10 digits"
              maxLength={16}
              aria-invalid={Boolean(errors.mobile)}
              className="rounded-l-none"
            />
          </div>
        </Field>
        <Field id="email" label="Email" hint="Optional" error={errors.email}>
          <Input
            id="email"
            type="email"
            inputMode="email"
            autoComplete="off"
            value={draft.email}
            onChange={(e) => setField("email", e.target.value)}
            placeholder="name@example.com"
            maxLength={254}
            aria-invalid={Boolean(errors.email)}
          />
        </Field>
      </div>

      <Field id="address" label="Address" hint="Optional" error={errors.address}>
        <Input
          id="address"
          autoComplete="off"
          value={draft.address}
          onChange={(e) => setField("address", e.target.value)}
          placeholder="e.g. Auroville, Tamil Nadu 605101"
          maxLength={ADDRESS_MAX}
          aria-invalid={Boolean(errors.address)}
        />
      </Field>

      <Field id="abha" label="ABHA address or number" hint="Optional" error={errors.abha}>
        <Input
          id="abha"
          autoComplete="off"
          value={draft.abha}
          onChange={(e) => {
            setField("abha", e.target.value);
            if (abhaTaken) mutation.reset();
          }}
          placeholder="e.g. name@sbx"
          maxLength={40}
          aria-invalid={Boolean(errors.abha) || Boolean(abhaTaken)}
          aria-describedby={abhaTaken ? "abha-taken abha-hint" : "abha-hint"}
        />
        {abhaTaken && (
          <p id="abha-taken" role="alert" className="text-sm font-medium text-destructive">
            {mutation.error?.message} —{" "}
            <Link
              to="/patient/$id"
              params={{ id: abhaTaken.id }}
              onClick={() => onDone()}
              className="underline underline-offset-2"
            >
              open
            </Link>
          </p>
        )}
        <p id="abha-hint" className="text-sm text-muted-foreground">
          The patient's health ID. With it, the clinic can ask for their records from other
          facilities — only if they agree. Demo: use name@sbx.
        </p>
      </Field>

      {!isEdit && onUseExisting && <PossibleMatches draft={draft} onUse={onUseExisting} />}

      {conflict && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertTitle>Not saved</AlertTitle>
          <AlertDescription className="space-y-3">
            <p>This patient was changed elsewhere. Reload to see the latest version.</p>
            {reloadError && <p>{reloadError}</p>}
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void reload()}
              disabled={reloading}
            >
              {reloading ? <Loader2 className="animate-spin" /> : <RotateCw />} Reload
            </Button>
          </AlertDescription>
        </Alert>
      )}

      {mutation.isError && !conflict && !abhaTaken && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertTitle>
            {isEdit ? "Couldn't update the patient" : "Couldn't create the patient"}
          </AlertTitle>
          <AlertDescription>{mutation.error.message}</AlertDescription>
        </Alert>
      )}

      <DialogFooter className="gap-2 sm:items-center">
        <ShowToPatientButton
          getPayload={() => enrolment}
          variant="ghost"
          className="h-10 text-sm sm:mr-auto"
        />
        {conflict && <p className="text-sm text-muted-foreground">Reload to save.</p>}
        <Button type="button" variant="ghost" onClick={onDone} disabled={mutation.isPending}>
          Cancel
        </Button>
        <Button type="submit" disabled={mutation.isPending || reloading || conflict}>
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
  hint,
  error,
  children,
}: {
  id: string;
  label: string;
  /** Short note after the label, e.g. "Optional". */
  hint?: string;
  error: string | undefined;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className={cn(error && "text-destructive")}>
        {label}
        {hint && <span className="ml-1.5 font-normal text-muted-foreground">{hint}</span>}
      </Label>
      {children}
      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  );
}
