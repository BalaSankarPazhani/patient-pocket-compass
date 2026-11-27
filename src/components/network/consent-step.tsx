import { useState } from "react";
import { ArrowLeft, Check, Loader2, X } from "lucide-react";

import { ShowToPatientButton } from "@/components/counter/show-to-patient";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { sendToCounter, useCounterConnected, useCounterFollow } from "@/hooks/use-counter";
import {
  DATA_FROM,
  DETAIL_FIELDS,
  DURATIONS,
  PRESETS,
  RELATIONSHIPS,
  SHARE_CLASSES,
  choiceLines,
  choiceSummary,
  detailedDefault,
  parseChoice,
  type ConsentChoice,
  type DetailChange,
  type DetailField,
  type Preset,
  type Relationship,
} from "@/lib/consent";
import { counterClinic, type ConsentPayload } from "@/lib/counter";
import { declineConsent, recordConsent } from "@/lib/fhir-client";
import { useClinicProfile } from "@/lib/visit-queries";
import { cn } from "@/lib/utils";

export type ConsentOutcome = { kind: "agreed"; until: string } | { kind: "declined" };

const ASKER = "Dr. Anu Darshini, Swasthya Clinic";

/**
 * The consent screen, staff side (spec 10 E): the patient reads the same choices on the counter
 * screen (or the same-screen view) and says what they want; the desk presses it. First three big
 * choices and Don't share; "Choose in detail…" opens every option. Nothing is written until
 * **Patient agreed**; **Patient declined** writes only an audit record.
 */
export function ConsentStep({
  patientId,
  proof,
  changes = [],
  facility,
  onFinished,
  onCancel,
}: {
  patientId: string;
  /** The OTP proof; absent when the patient is already linked ("Ask to share again"). */
  proof?: string;
  /** What copying each detail would change, old → new (spec 12 A2; from the code check). */
  changes?: DetailChange[];
  facility: string;
  onFinished: (outcome: ConsentOutcome) => void;
  onCancel: () => void;
}) {
  const [step, setStep] = useState<"choices" | "detail">("choices");
  const [selected, setSelected] = useState<Preset | null>(null);
  const [detail, setDetail] = useState<ConsentChoice>(detailedDefault);
  const [busy, setBusy] = useState<"agree" | "decline" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { letterhead } = useClinicProfile();
  const clinic = counterClinic(letterhead);
  const connected = useCounterConnected();

  const choice: ConsentChoice | null =
    step === "detail" ? detail : selected ? stripPreset(selected) : null;

  const payload: ConsentPayload = {
    mode: "consent",
    clinic,
    facility,
    asker: ASKER,
    step,
    selected: step === "choices" ? selected : null,
    detail: step === "detail" ? choiceLines(detail) : null,
    until: null,
  };
  // With a counter window open, it follows the staff screen live.
  useCounterFollow(payload, busy === null);

  const finish = async (agreed: boolean) => {
    setError(null);
    if (agreed) {
      const checked = choice ? parseChoice(choice) : "Choose what the patient wants first.";
      if (typeof checked === "string") {
        setError(checked);
        return;
      }
      setBusy("agree");
      try {
        const result = await recordConsent({
          patientId,
          ...(proof ? { proof } : {}),
          choice: checked,
        });
        if (connected) sendToCounter({ ...payload, step: "done", until: result.until });
        onFinished({ kind: "agreed", until: result.until });
      } catch (e) {
        setError(e instanceof Error ? e.message : "Couldn't record the consent. Try again.");
        setBusy(null);
      }
      return;
    }
    setBusy("decline");
    try {
      await declineConsent(patientId);
      if (connected) sendToCounter({ ...payload, step: "declined" });
      onFinished({ kind: "declined" });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't record that. Try again.");
      setBusy(null);
    }
  };

  return (
    <div className="space-y-4" data-consent-step={step}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-display text-lg text-foreground">Ask the patient</h3>
          <p className="text-sm text-muted-foreground">
            {connected
              ? "The choices are on the counter screen. Press what the patient says."
              : "Show the choices to the patient, then press what they say."}
          </p>
        </div>
        {!connected && (
          <ShowToPatientButton
            getPayload={() => payload}
            label="Show to patient"
            className="h-10"
          />
        )}
      </div>

      {step === "choices" ? (
        <div className="grid gap-2">
          {([PRESETS.all, PRESETS.recent, PRESETS.details] as const).map((p, i) => (
            <button
              key={p.preset}
              type="button"
              aria-pressed={selected === p.preset}
              onClick={() => setSelected(p.preset ?? null)}
              className={cn(
                "flex items-start justify-between gap-3 rounded-lg border px-4 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                // Hover only darkens the border: right after "Check the code" the pointer rests
                // on the second choice, and a hover fill read as a choice already made (spec 12 C4).
                selected === p.preset
                  ? "border-primary bg-primary/10 ring-1 ring-primary"
                  : "border-input bg-card hover:border-primary/60",
              )}
            >
              <span>
                <span className="block font-medium text-foreground">
                  {i + 1}. {p.title}
                </span>
                <span className="block text-sm text-muted-foreground">{p.hint}</span>
              </span>
              {selected === p.preset && (
                <span className="inline-flex shrink-0 items-center gap-1 text-sm font-medium text-primary">
                  <Check className="h-4 w-4" aria-hidden="true" /> Selected
                </span>
              )}
            </button>
          ))}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <Button
              type="button"
              variant="outline"
              className="h-10"
              disabled={busy !== null}
              onClick={() => void finish(false)}
            >
              {busy === "decline" ? <Loader2 className="animate-spin" /> : <X />} Don't share
            </Button>
            <Button
              type="button"
              variant="link"
              className="h-10 px-0"
              onClick={() => {
                setSelected(null);
                setStep("detail");
              }}
            >
              Choose in detail…
            </Button>
          </div>
        </div>
      ) : (
        <DetailForm choice={detail} onChange={setDetail} facility={facility} />
      )}

      {changes.length > 0 && (
        <DetailChanges changes={changes} details={(choice ?? detailedDefault()).details} />
      )}

      {choice && (
        <p className="rounded-md bg-muted px-3 py-2 text-sm text-foreground" data-consent-summary>
          {choiceSummary(choice)}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        {(choice || step === "detail") && (
          <>
            <Button
              type="button"
              className="h-11"
              disabled={busy !== null || !choice}
              onClick={() => void finish(true)}
            >
              {busy === "agree" ? <Loader2 className="animate-spin" /> : <Check />} Patient agreed
            </Button>
            <Button
              type="button"
              variant="outline"
              className="h-11"
              disabled={busy !== null}
              onClick={() => void finish(false)}
            >
              Patient declined
            </Button>
          </>
        )}
        <Button
          type="button"
          variant="ghost"
          className="h-11"
          disabled={busy !== null}
          onClick={() => {
            if (step === "detail") setStep("choices");
            else onCancel();
          }}
        >
          <ArrowLeft /> {step === "detail" ? "Back to the three choices" : "Cancel"}
        </Button>
      </div>
    </div>
  );
}

/**
 * Their details, old → new (spec 12 A2): what each ticked detail would change, highlighted, and
 * what stays the clinic's own. Phone and address are added only when ticked, never replaced.
 */
function DetailChanges({ changes, details }: { changes: DetailChange[]; details: DetailField[] }) {
  return (
    <div className="space-y-1.5 rounded-lg border border-border p-3 text-sm" data-detail-changes>
      <p className="font-medium text-foreground">Their details: registered here → in the record</p>
      <ul className="space-y-1">
        {changes.map((c) => {
          const copied = details.includes(c.key);
          return (
            <li key={c.key} data-detail-change={c.key} data-copied={copied}>
              <span className="font-medium">{c.label}:</span>{" "}
              {copied ? (
                <>
                  <span className="line-through decoration-muted-foreground">{c.here}</span> →{" "}
                  <mark className="rounded bg-amber-100 px-1 text-foreground">
                    {c.kind === "add" ? `adds ${c.record}` : c.record}
                  </mark>
                </>
              ) : (
                <>
                  {c.here}{" "}
                  <span className="text-muted-foreground">(kept; the record has {c.record})</span>
                </>
              )}
            </li>
          );
        })}
      </ul>
      <p className="text-muted-foreground">
        Change what is copied in <span className="font-medium">Choose in detail…</span>
      </p>
    </div>
  );
}

function stripPreset(preset: Preset): ConsentChoice {
  const { title: _t, hint: _h, ...choice } = PRESETS[preset];
  return choice;
}

/** Every option (spec 10 E1, "Choose in detail…"). */
function DetailForm({
  choice,
  onChange,
  facility,
}: {
  choice: ConsentChoice;
  onChange: (next: ConsentChoice) => void;
  facility: string;
}) {
  const toggle = <T extends string>(list: T[], key: T) =>
    list.includes(key) ? list.filter((k) => k !== key) : [...list, key];
  const guardian = choice.agreedBy.kind === "guardian" ? choice.agreedBy : null;
  return (
    <div className="space-y-4 text-sm">
      <dl className="grid gap-1">
        <div>
          <dt className="inline font-medium">Who asks: </dt>
          <dd className="inline">
            {ASKER} asks to see the patient's records from {facility}
          </dd>
        </div>
        <div>
          <dt className="inline font-medium">Why: </dt>
          <dd className="inline">For the patient's treatment at Swasthya Clinic</dd>
        </div>
      </dl>
      <fieldset className="space-y-1">
        <legend className="font-medium">Their details (choose what to copy)</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {DETAIL_FIELDS.map((f) => (
            <Tick
              key={f.key}
              label={f.label}
              checked={choice.details.includes(f.key)}
              onChange={() => onChange({ ...choice, details: toggle(choice.details, f.key) })}
            />
          ))}
        </div>
      </fieldset>
      <fieldset className="space-y-1">
        <legend className="font-medium">Records to share</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {SHARE_CLASSES.map((c) => (
            <Tick
              key={c.key}
              label={c.label}
              checked={choice.classes.includes(c.key)}
              onChange={() => onChange({ ...choice, classes: toggle(choice.classes, c.key) })}
            />
          ))}
        </div>
        <Tick
          label="Leave out sensitive records (mental health, sexual and reproductive health, HIV)"
          checked={choice.leaveOutSensitive}
          onChange={() => onChange({ ...choice, leaveOutSensitive: !choice.leaveOutSensitive })}
        />
      </fieldset>
      <Choice
        legend="From"
        name="consent-from"
        options={DATA_FROM.filter((d) => d.key !== "12m")}
        value={choice.from}
        onChange={(from) => onChange({ ...choice, from })}
      />
      <Choice
        legend="For how long"
        name="consent-duration"
        options={DURATIONS}
        value={choice.duration}
        onChange={(duration) => onChange({ ...choice, duration })}
      />
      <fieldset className="space-y-2">
        <legend className="font-medium">Who agrees</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          <Radio
            name="consent-who"
            label="The patient"
            checked={!guardian}
            onChange={() => onChange({ ...choice, agreedBy: { kind: "patient" } })}
          />
          <Radio
            name="consent-who"
            label="Someone for them"
            checked={Boolean(guardian)}
            onChange={() =>
              onChange({
                ...choice,
                agreedBy: { kind: "guardian", relationship: "child", name: "" },
              })
            }
          />
        </div>
        {guardian && (
          <div className="grid gap-2 sm:grid-cols-[12rem_minmax(0,1fr)]">
            <select
              aria-label="Relationship to the patient"
              value={guardian.relationship}
              onChange={(e) =>
                onChange({
                  ...choice,
                  agreedBy: { ...guardian, relationship: e.target.value as Relationship },
                })
              }
              className="h-10 rounded-md border border-input bg-card px-3"
            >
              {RELATIONSHIPS.map((r) => (
                <option key={r.key} value={r.key}>
                  {r.label}
                </option>
              ))}
            </select>
            <Input
              aria-label="Name of the person who agrees"
              placeholder="Their name"
              value={guardian.name}
              maxLength={100}
              onChange={(e) =>
                onChange({ ...choice, agreedBy: { ...guardian, name: e.target.value } })
              }
            />
          </div>
        )}
      </fieldset>
    </div>
  );
}

function Tick({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: () => void;
}) {
  return (
    <label className="inline-flex min-h-8 cursor-pointer items-center gap-2">
      <input
        type="checkbox"
        checked={checked}
        onChange={onChange}
        className="h-4 w-4 accent-primary"
      />
      {label}
    </label>
  );
}

function Radio({
  name,
  label,
  checked,
  onChange,
}: {
  name: string;
  label: string;
  checked: boolean;
  onChange: () => void;
}) {
  return (
    <label className="inline-flex min-h-8 cursor-pointer items-center gap-2">
      <input
        type="radio"
        name={name}
        checked={checked}
        onChange={onChange}
        className="h-4 w-4 accent-primary"
      />
      {label}
    </label>
  );
}

function Choice<T extends string>({
  legend,
  name,
  options,
  value,
  onChange,
}: {
  legend: string;
  name: string;
  options: readonly { key: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <fieldset className="space-y-1">
      <legend className="font-medium">{legend}</legend>
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        {options.map((o) => (
          <Radio
            key={o.key}
            name={name}
            label={o.label}
            checked={value === o.key}
            onChange={() => onChange(o.key)}
          />
        ))}
      </div>
    </fieldset>
  );
}
