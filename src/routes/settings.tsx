import { useEffect, useState, type FormEvent } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { AlertCircle, Loader2, ShieldCheck } from "lucide-react";

import { AppShell } from "@/components/app-shell";
import { HELP_TITLE_ROW, HelpLink } from "@/components/help/help-link";
import { SectionError } from "@/components/patient-details/section-state";
import { useRole } from "@/hooks/use-role";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { FEE_MAX } from "@/lib/checkout";
import { PAYMENT_MODES, readClinicSettings, type PaymentMode } from "@/lib/clinic-settings";
import { isVersionConflict } from "@/lib/fhir-client";
import { ClinicIdentityForm } from "@/components/settings/clinic-identity-form";
import { ClinicImageField } from "@/components/settings/clinic-image-field";
import { SignatureField } from "@/components/settings/signature-field";
import { LETTERHEAD_BANNER_URL, PAYMENT_QR_URL, readSignature } from "@/lib/clinic-settings";
import {
  useClinicName,
  useClinicProfile,
  useSaveClinicIdentity,
  useSaveClinicSettings,
} from "@/lib/visit-queries";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/settings")({
  head: () => ({
    meta: [
      { title: "Settings · Phoenix" },
      { name: "description", content: "Swasthya Clinic's settings: what Phoenix records." },
      { property: "og:title", content: "Settings · Phoenix" },
      { property: "og:description", content: "Swasthya Clinic's settings: what Phoenix records." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: SettingsPage,
});

/**
 * Clinic settings (spec 05 E), stored on the clinic's Organization. The doctor's: the front desk
 * is sent to the queue, and the proxy refuses the desk's saves anyway (spec 08 B4).
 */
function SettingsPage() {
  const role = useRole();
  const navigate = useNavigate();
  useEffect(() => {
    if (role === "front-desk") void navigate({ to: "/", replace: true });
  }, [role, navigate]);
  const { query, letterhead, hours, alsoClosed, paymentQr, banner } = useClinicProfile();
  const { name } = useClinicName();
  const saveIdentity = useSaveClinicIdentity();
  const data = query.data;
  // The forms restart from the latest versions after a save or a reload.
  const versions = data
    ? [data.organization, data.doctor, data.location].map((r) => r?.meta?.versionId).join(".")
    : "";
  const loading = (
    <div className="space-y-3" aria-busy="true">
      <Skeleton className="h-7 w-40" />
      <Skeleton className="h-12 w-full" />
      <Skeleton className="h-12 w-full" />
      <Skeleton className="h-12 w-full" />
    </div>
  );
  return (
    <AppShell title="Settings">
      <main className="mx-auto max-w-3xl px-4 py-8 sm:px-6 sm:py-10">
        <div className={HELP_TITLE_ROW}>
          <h1 className="font-display text-4xl tracking-tight text-foreground sm:text-5xl">
            Settings
          </h1>
          <HelpLink anchor="settings" topic="settings" />
        </div>
        <p className="mt-2 text-base text-muted-foreground">
          {name ? `${name} · ` : ""}saved on the clinic's own FHIR records.
        </p>
        {query.error ? (
          <section className="mt-8 rounded-xl border border-border bg-card p-5 shadow-card sm:p-7">
            <SectionError
              title="Couldn't load the settings"
              error={query.error}
              onRetry={() => void query.refetch()}
            />
          </section>
        ) : (
          <>
            <section className="mt-8 rounded-xl border border-border bg-card p-5 shadow-card sm:p-7">
              {!data ? (
                loading
              ) : (
                <ClinicIdentityForm
                  key={versions}
                  initial={letterhead}
                  initialHours={hours}
                  initialAlsoClosed={alsoClosed}
                  save={saveIdentity}
                />
              )}
            </section>
            <section className="mt-8 rounded-xl border border-border bg-card p-5 shadow-card sm:p-7">
              {!data ? (
                loading
              ) : (
                <ClinicImageField
                  extUrl={LETTERHEAD_BANNER_URL}
                  image={banner}
                  title="Letterhead banner"
                  previewClassName="h-auto max-h-32 w-full max-w-xl"
                  description={
                    <>
                      Optional. A wide image (up to 1600 × 400) printed instead of the text
                      letterhead above. The text letterhead is crisper in print and readable aloud;
                      the footer with your links prints either way.
                    </>
                  }
                />
              )}
            </section>
            <section className="mt-8 rounded-xl border border-border bg-card p-5 shadow-card sm:p-7">
              {!data ? (
                loading
              ) : (
                <PaymentsForm
                  key={data.organization.meta?.versionId ?? "v"}
                  initial={readClinicSettings(data.organization)}
                />
              )}
            </section>
            <section className="mt-8 rounded-xl border border-border bg-card p-5 shadow-card sm:p-7">
              {!data ? (
                loading
              ) : (
                <ClinicImageField
                  extUrl={PAYMENT_QR_URL}
                  image={paymentQr}
                  title="Payment QR"
                  previewClassName="h-48 w-48"
                  description={
                    <>
                      Shown at checkout and, large, to the patient — even when payments aren't
                      recorded. Check the "last changed" time now and then: swapping a clinic's QR
                      for someone else's is a known counter fraud. Never upload a real UPI QR to
                      this demo.
                    </>
                  }
                />
              )}
            </section>
            <section className="mt-8 rounded-xl border border-border bg-card p-5 shadow-card sm:p-7">
              {!data ? loading : <SignatureField image={readSignature(data.doctor)} />}
            </section>
          </>
        )}
      </main>
    </AppShell>
  );
}

function PaymentsForm({
  initial,
}: {
  initial: { paymentMode: PaymentMode; defaultFee: number | null };
}) {
  const save = useSaveClinicSettings();
  const [mode, setMode] = useState<PaymentMode>(initial.paymentMode);
  const [fee, setFee] = useState(initial.defaultFee !== null ? String(initial.defaultFee) : "");
  const [feeError, setFeeError] = useState<string | null>(null);
  useEffect(() => setFeeError(null), [mode, fee]);

  const dirty =
    mode !== initial.paymentMode ||
    (mode === "amounts" &&
      fee.trim() !== (initial.defaultFee !== null ? String(initial.defaultFee) : ""));

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    let defaultFee = initial.defaultFee;
    if (mode === "amounts") {
      const t = fee.trim();
      const n = /^\d+$/.test(t) ? Number(t) : NaN;
      if (t && !(n > 0 && n <= FEE_MAX)) {
        setFeeError(`Enter the fee in whole rupees, 1 to ${FEE_MAX}, or leave it empty.`);
        return;
      }
      defaultFee = t ? n : null;
    }
    save.mutate({ paymentMode: mode, defaultFee });
  };

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-5">
      <div>
        <h2 className="font-display text-2xl text-foreground">Payments</h2>
        <p className="mt-1 flex items-start gap-2 text-base text-foreground">
          <ShieldCheck className="mt-1 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
          Phoenix does not need to know what the clinic earns. Choose what to record.
        </p>
      </div>
      <fieldset>
        <legend className="sr-only">What to record at checkout</legend>
        <div role="radiogroup" className="space-y-2">
          {PAYMENT_MODES.map((m) => (
            <button
              key={m.value}
              type="button"
              role="radio"
              aria-checked={mode === m.value}
              onClick={() => setMode(m.value)}
              className={cn(
                "flex min-h-14 w-full flex-col items-start rounded-lg border px-4 py-3 text-left",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                mode === m.value
                  ? "border-primary bg-primary/5 ring-1 ring-primary"
                  : "border-border bg-card hover:bg-muted",
              )}
            >
              <span className="flex items-center gap-2 text-base font-medium text-foreground">
                <span
                  aria-hidden="true"
                  className={cn(
                    "inline-block h-4 w-4 rounded-full border-2",
                    mode === m.value ? "border-primary bg-primary" : "border-muted-foreground",
                  )}
                />
                {m.label}
                {m.value === "off" && (
                  <span className="text-sm font-normal text-muted-foreground">(default)</span>
                )}
              </span>
              <span className="mt-0.5 pl-6 text-sm text-muted-foreground">{m.hint}</span>
            </button>
          ))}
        </div>
      </fieldset>

      {mode === "amounts" && (
        <div className="space-y-1.5">
          <Label htmlFor="default-fee" className="text-base">
            Default consultation fee (₹)
          </Label>
          <Input
            id="default-fee"
            inputMode="numeric"
            value={fee}
            onChange={(e) => setFee(e.target.value)}
            maxLength={String(FEE_MAX).length}
            placeholder="e.g. 300"
            aria-invalid={Boolean(feeError)}
            className="h-11 w-40 text-base md:text-base"
          />
          <p className="text-sm text-muted-foreground">
            Prefilled at checkout; can be changed there.
          </p>
          {feeError && <p className="text-sm text-destructive">{feeError}</p>}
        </div>
      )}

      {save.error && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>
            {isVersionConflict(save.error)
              ? "The settings were changed on another device. The latest are loaded above; choose again and save."
              : save.error.message}
          </AlertDescription>
        </Alert>
      )}

      <div className="flex flex-wrap items-center justify-end gap-3">
        {!dirty && !save.isPending && (
          <p className="text-sm text-muted-foreground">No changes to save.</p>
        )}
        <Button type="submit" className="h-11 px-5 text-base" disabled={!dirty || save.isPending}>
          {save.isPending && <Loader2 className="animate-spin" />}
          Save
        </Button>
      </div>
    </form>
  );
}
