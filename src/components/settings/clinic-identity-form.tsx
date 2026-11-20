import { useId, useMemo, useState, type FormEvent } from "react";
import { AlertCircle, Loader2, Plus, X } from "lucide-react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  DEFAULT_HOURS,
  SOCIAL_MAX,
  TAGLINE_MAX,
  checkHours,
  checkLetterhead,
  hoursLine,
  linkLabel,
  type Letterhead,
  type LetterheadErrors,
} from "@/lib/clinic-settings";
import {
  WEEKDAYS_FHIR,
  formatClinicTime,
  clinicInstant,
  type OpeningHours,
  type Session,
  type Weekday,
} from "@/lib/clinic-time";
import { isVersionConflict } from "@/lib/fhir-client";
import type { useSaveClinicIdentity } from "@/lib/visit-queries";
import { cn } from "@/lib/utils";

const DAY_NAMES: Record<Weekday, string> = {
  mon: "Monday",
  tue: "Tuesday",
  wed: "Wednesday",
  thu: "Thursday",
  fri: "Friday",
  sat: "Saturday",
  sun: "Sunday",
};

/** 05:00 … 23:45 in 15-minute steps. */
const TIMES = Array.from({ length: (24 - 5) * 4 }, (_, i) => {
  const m = 5 * 60 + i * 15;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
});
const timeLabel = (t: string) => formatClinicTime(new Date(clinicInstant("2026-01-01", t)));

function Field({
  id,
  label,
  hint,
  error,
  children,
  className,
}: {
  id: string;
  label: string;
  hint?: string | undefined;
  error?: string | undefined;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("space-y-1.5", className)}>
      <Label htmlFor={id} className={cn("text-base", error && "text-destructive")}>
        {label}
        {hint && <span className="ml-1.5 text-sm font-normal text-muted-foreground">{hint}</span>}
      </Label>
      {children}
      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  );
}

const inputClass = "h-11 text-base md:text-base";

/**
 * The clinic's letterhead and opening hours (spec 07 D), entered once by the doctor. One Save
 * writes the changed Organization, Practitioner and Location in one transaction.
 */
export function ClinicIdentityForm({
  initial,
  initialHours,
  initialAlsoClosed,
  save,
}: {
  initial: Letterhead;
  initialHours: OpeningHours | null;
  initialAlsoClosed: string;
  /** Owned by the page, so a conflict's message survives the form restarting on the latest. */
  save: ReturnType<typeof useSaveClinicIdentity>;
}) {
  const id = useId();
  const [l, setL] = useState<Letterhead>(() => ({
    ...initial,
    addressLines: [initial.addressLines[0] ?? "", initial.addressLines[1] ?? ""],
  }));
  const [hours, setHours] = useState<OpeningHours>(initialHours ?? DEFAULT_HOURS);
  const [alsoClosed, setAlsoClosed] = useState(initialAlsoClosed);
  const [submitted, setSubmitted] = useState(false);

  const errors: LetterheadErrors = useMemo(() => checkLetterhead(l), [l]);
  const hourErrors = useMemo(() => checkHours(hours), [hours]);
  const invalid = Object.keys(errors).length > 0 || Object.keys(hourErrors).length > 0;
  const dirty =
    JSON.stringify({ ...l, addressLines: l.addressLines.filter((x) => x.trim()) }) !==
      JSON.stringify(initial) ||
    JSON.stringify(hours) !== JSON.stringify(initialHours ?? DEFAULT_HOURS) ||
    // Hours never saved before: saving the shown default stores it.
    initialHours === null ||
    alsoClosed.trim() !== initialAlsoClosed;
  const shown = (key: keyof LetterheadErrors) => (submitted ? errors[key] : undefined);

  const set = <K extends keyof Letterhead>(key: K, value: Letterhead[K]) =>
    setL((x) => ({ ...x, [key]: value }));

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    if (invalid) return;
    save.mutate({
      letterhead: { ...l, addressLines: l.addressLines.filter((x) => x.trim()) },
      hours,
      alsoClosed,
    });
  };

  const setDay = (day: Weekday, sessions: Session[]) =>
    setHours((h) => ({ ...h, [day]: sessions }));

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-8">
      <div>
        <h2 className="font-display text-2xl text-foreground">Letterhead</h2>
        <p className="mt-1 text-base text-muted-foreground">
          Printed at the top of every prescription and shown on the counter screen.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field id={`${id}-name`} label="Clinic name" error={shown("name")}>
          <Input
            id={`${id}-name`}
            value={l.name}
            onChange={(e) => set("name", e.target.value)}
            maxLength={80}
            aria-invalid={Boolean(shown("name"))}
            className={inputClass}
          />
        </Field>
        <Field id={`${id}-short`} label="Short name" hint="Optional, for narrow screens">
          <Input
            id={`${id}-short`}
            value={l.shortName}
            onChange={(e) => set("shortName", e.target.value)}
            maxLength={30}
            placeholder="e.g. Swasthya"
            className={inputClass}
          />
        </Field>
        <Field
          id={`${id}-tagline`}
          label="Tagline"
          hint={`Optional, up to ${TAGLINE_MAX} characters`}
          error={shown("tagline")}
          className="sm:col-span-2"
        >
          <Input
            id={`${id}-tagline`}
            value={l.tagline}
            onChange={(e) => set("tagline", e.target.value)}
            maxLength={TAGLINE_MAX}
            placeholder="e.g. Family medicine since 2009"
            className={inputClass}
          />
        </Field>
      </div>

      <fieldset className="space-y-4">
        <legend className="text-base font-medium text-foreground">Address</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          {[0, 1].map((i) => (
            <Field
              key={i}
              id={`${id}-line${i}`}
              label={i === 0 ? "Street" : "Area"}
              hint={i === 1 ? "Optional" : undefined}
            >
              <Input
                id={`${id}-line${i}`}
                value={l.addressLines[i] ?? ""}
                onChange={(e) => {
                  const lines = [...l.addressLines];
                  lines[i] = e.target.value;
                  set("addressLines", lines);
                }}
                maxLength={80}
                className={inputClass}
              />
            </Field>
          ))}
          <Field id={`${id}-city`} label="City">
            <Input
              id={`${id}-city`}
              value={l.city}
              onChange={(e) => set("city", e.target.value)}
              maxLength={60}
              className={inputClass}
            />
          </Field>
          <div className="grid grid-cols-[8rem_minmax(0,1fr)] gap-4">
            <Field id={`${id}-pin`} label="PIN" error={shown("postalCode")}>
              <Input
                id={`${id}-pin`}
                value={l.postalCode}
                inputMode="numeric"
                onChange={(e) => set("postalCode", e.target.value)}
                maxLength={6}
                aria-invalid={Boolean(shown("postalCode"))}
                className={inputClass}
              />
            </Field>
            <Field id={`${id}-state`} label="State">
              <Input
                id={`${id}-state`}
                value={l.state}
                onChange={(e) => set("state", e.target.value)}
                maxLength={60}
                className={inputClass}
              />
            </Field>
          </div>
        </div>
      </fieldset>

      <fieldset className="space-y-4">
        <legend className="text-base font-medium text-foreground">Contact and links</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id={`${id}-phone`} label="Phone" hint="Optional" error={shown("phone")}>
            <Input
              id={`${id}-phone`}
              type="tel"
              value={l.phone}
              onChange={(e) => set("phone", e.target.value)}
              maxLength={20}
              aria-invalid={Boolean(shown("phone"))}
              className={inputClass}
            />
          </Field>
          <Field id={`${id}-email`} label="Email" hint="Optional" error={shown("email")}>
            <Input
              id={`${id}-email`}
              type="email"
              value={l.email}
              onChange={(e) => set("email", e.target.value)}
              maxLength={254}
              aria-invalid={Boolean(shown("email"))}
              className={inputClass}
            />
          </Field>
          <Field
            id={`${id}-web`}
            label="Website"
            hint="Optional, https:// only"
            error={shown("website")}
            className="sm:col-span-2"
          >
            <Input
              id={`${id}-web`}
              type="url"
              value={l.website}
              onChange={(e) => set("website", e.target.value)}
              maxLength={200}
              placeholder="https://"
              aria-invalid={Boolean(shown("website"))}
              className={inputClass}
            />
          </Field>
        </div>
        <div className="space-y-2">
          <p className="text-base text-foreground">
            Social links{" "}
            <span className="text-sm text-muted-foreground">
              Optional, up to {SOCIAL_MAX}: Instagram, Facebook, YouTube, X, LinkedIn, WhatsApp
              channel or Google Maps — the full https:// link, not a handle
            </span>
          </p>
          {l.social.map((s, i) => {
            const err = submitted ? errors[`social.${i}`] : undefined;
            return (
              <div key={i} className="space-y-1">
                <div className="flex items-center gap-2">
                  <Input
                    aria-label={`Social link ${i + 1}`}
                    type="url"
                    value={s}
                    onChange={(e) => {
                      const next = [...l.social];
                      next[i] = e.target.value;
                      set("social", next);
                    }}
                    maxLength={200}
                    placeholder="https://"
                    aria-invalid={Boolean(err)}
                    className={inputClass}
                  />
                  <span className="hidden w-24 shrink-0 text-sm text-muted-foreground sm:block">
                    {s.trim() && !err ? linkLabel(s.trim()) : ""}
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    className="h-11 w-11 shrink-0 p-0"
                    aria-label={`Remove social link ${i + 1}`}
                    onClick={() =>
                      set(
                        "social",
                        l.social.filter((_, j) => j !== i),
                      )
                    }
                  >
                    <X />
                  </Button>
                </div>
                {err && <p className="text-sm text-destructive">{err}</p>}
              </div>
            );
          })}
          {l.social.length < SOCIAL_MAX && (
            <Button
              type="button"
              variant="outline"
              className="h-11 text-base"
              onClick={() => set("social", [...l.social, ""])}
            >
              <Plus /> Add a link
            </Button>
          )}
        </div>
      </fieldset>

      <fieldset className="space-y-4">
        <legend className="text-base font-medium text-foreground">Doctor</legend>
        <p className="text-base text-foreground">{l.doctorName || "—"}</p>
        <div className="space-y-2">
          <p className="text-base text-foreground">
            Qualifications <span className="text-sm text-muted-foreground">in printed order</span>
          </p>
          {l.qualifications.map((q, i) => (
            <div key={i} className="flex items-center gap-2">
              <Input
                aria-label={`Qualification ${i + 1}`}
                value={q}
                onChange={(e) => {
                  const next = [...l.qualifications];
                  next[i] = e.target.value;
                  set("qualifications", next);
                }}
                maxLength={60}
                placeholder="e.g. MD (General Medicine)"
                className={inputClass}
              />
              <Button
                type="button"
                variant="ghost"
                className="h-11 w-11 shrink-0 p-0"
                aria-label={`Remove qualification ${i + 1}`}
                onClick={() =>
                  set(
                    "qualifications",
                    l.qualifications.filter((_, j) => j !== i),
                  )
                }
              >
                <X />
              </Button>
            </div>
          ))}
          {l.qualifications.length < 6 && (
            <Button
              type="button"
              variant="outline"
              className="h-11 text-base"
              onClick={() => set("qualifications", [...l.qualifications, ""])}
            >
              <Plus /> Add a qualification
            </Button>
          )}
        </div>
        <Field id={`${id}-reg`} label="Registration number" hint="Medical council">
          <Input
            id={`${id}-reg`}
            value={l.registration}
            onChange={(e) => set("registration", e.target.value)}
            maxLength={40}
            className={cn(inputClass, "max-w-xs")}
          />
        </Field>
      </fieldset>

      <fieldset className="space-y-3">
        <legend className="font-display text-2xl text-foreground">Opening hours</legend>
        <p className="text-base text-muted-foreground">
          Booking and follow-ups offer only these times. Now: {hoursLine(hours)}
        </p>
        <ul className="divide-y divide-border rounded-lg border border-border">
          {WEEKDAYS_FHIR.map((day) => {
            const sessions = hours[day];
            const open = sessions.length > 0;
            return (
              <li key={day} className="space-y-2 px-3 py-3 sm:px-4">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                  <span className="w-28 text-base font-medium text-foreground">
                    {DAY_NAMES[day]}
                  </span>
                  <label className="flex min-h-11 items-center gap-2 text-base text-foreground">
                    <input
                      type="checkbox"
                      checked={!open}
                      onChange={(e) =>
                        setDay(day, e.target.checked ? [] : [{ start: "09:00", end: "13:00" }])
                      }
                      className="h-5 w-5 accent-[var(--primary)]"
                    />
                    Closed
                  </label>
                </div>
                {sessions.map((s, i) => (
                  <div key={i} className="flex flex-wrap items-center gap-2 sm:pl-32">
                    <select
                      aria-label={`${DAY_NAMES[day]} session ${i + 1} opens`}
                      value={s.start}
                      onChange={(e) =>
                        setDay(
                          day,
                          sessions.map((x, j) => (j === i ? { ...x, start: e.target.value } : x)),
                        )
                      }
                      className="h-11 rounded-md border border-input bg-card px-2 text-base"
                    >
                      {TIMES.map((t) => (
                        <option key={t} value={t}>
                          {timeLabel(t)}
                        </option>
                      ))}
                    </select>
                    <span className="text-muted-foreground">to</span>
                    <select
                      aria-label={`${DAY_NAMES[day]} session ${i + 1} closes`}
                      value={s.end}
                      onChange={(e) =>
                        setDay(
                          day,
                          sessions.map((x, j) => (j === i ? { ...x, end: e.target.value } : x)),
                        )
                      }
                      className="h-11 rounded-md border border-input bg-card px-2 text-base"
                    >
                      {TIMES.map((t) => (
                        <option key={t} value={t}>
                          {timeLabel(t)}
                        </option>
                      ))}
                    </select>
                    <Button
                      type="button"
                      variant="ghost"
                      className="h-11 w-11 p-0"
                      aria-label={`Remove ${DAY_NAMES[day]} session ${i + 1}`}
                      onClick={() =>
                        setDay(
                          day,
                          sessions.filter((_, j) => j !== i),
                        )
                      }
                    >
                      <X />
                    </Button>
                  </div>
                ))}
                {open && sessions.length < 2 && (
                  <div className="sm:pl-32">
                    <Button
                      type="button"
                      variant="ghost"
                      className="h-10 px-2 text-sm"
                      onClick={() => setDay(day, [...sessions, { start: "17:00", end: "20:00" }])}
                    >
                      <Plus /> Add a session
                    </Button>
                  </div>
                )}
                {hourErrors[day] && (
                  <p className="text-sm text-destructive sm:pl-32">{hourErrors[day]}</p>
                )}
              </li>
            );
          })}
        </ul>
        <Field id={`${id}-closed`} label="Also closed" hint="Optional">
          <Input
            id={`${id}-closed`}
            value={alsoClosed}
            onChange={(e) => setAlsoClosed(e.target.value)}
            maxLength={120}
            placeholder="e.g. Closed on public holidays"
            className={inputClass}
          />
        </Field>
      </fieldset>

      {save.error && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>
            {isVersionConflict(save.error)
              ? "Changed elsewhere, reload: the clinic's details were saved on another device. The latest are loaded above."
              : save.error.message}
          </AlertDescription>
        </Alert>
      )}

      <div className="flex flex-wrap items-center justify-end gap-3">
        {!dirty && !save.isPending && (
          <p className="text-sm text-muted-foreground">No changes to save.</p>
        )}
        {dirty && submitted && invalid && (
          <p className="text-sm text-destructive">Fix the marked fields to save.</p>
        )}
        <Button type="submit" className="h-11 px-5 text-base" disabled={!dirty || save.isPending}>
          {save.isPending && <Loader2 className="animate-spin" />}
          Save clinic details
        </Button>
      </div>
    </form>
  );
}
