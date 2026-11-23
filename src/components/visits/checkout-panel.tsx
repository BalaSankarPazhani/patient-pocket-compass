import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, CalendarCheck, Check, Loader2, Printer } from "lucide-react";

import { HelpLink } from "@/components/help/help-link";
import { ShowToPatientButton } from "@/components/counter/show-to-patient";
import { SectionError } from "@/components/patient-details/section-state";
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
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { FollowUpSlotPicker, type Slot } from "@/components/visits/follow-up-slot-picker";
import { useIsMobile } from "@/hooks/use-mobile";
import {
  FEE_MAX,
  PAYMENT_METHOD_LABELS,
  bookedText,
  checkPayment,
  followUpRequest,
  shortDay,
  windowText,
  type PaymentDraft,
  type PaymentMethod,
} from "@/lib/checkout";
import { lastChangedText, type PaymentMode } from "@/lib/clinic-settings";
import { checkoutPayload, counterClinic, prescriptionPayload } from "@/lib/counter";
import { clinicInstant, formatClinicTime } from "@/lib/clinic-time";
import { binaryImageUrl, isVersionConflict } from "@/lib/fhir-client";
import { patientDisplayName, tokenWithInitials } from "@/lib/patient";
import {
  clinicQuery,
  useCheckout,
  useClinicProfile,
  useClinicSettings,
  visitRecordQuery,
} from "@/lib/visit-queries";
import { medicineLine } from "@/lib/visit-record";
import type { FhirAppointment, Visit } from "@/lib/visits";
import { cn } from "@/lib/utils";

interface Props {
  visit: Visit;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  now: Date;
}

/**
 * The front desk's checkout (spec 05 C): the visit summary, the prescription slip, booking the
 * doctor's follow-up, payment per the clinic's setting, and "Complete checkout" in one
 * transaction. A side sheet; a bottom sheet on phones.
 */
export function CheckoutPanel({ visit, open, onOpenChange, now }: Props) {
  const isMobile = useIsMobile();
  const name = visit.patient ? patientDisplayName(visit.patient) : "Patient";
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
          <div className="flex items-center gap-2">
            <p className="eyebrow">Checkout</p>
            <HelpLink anchor="checkout" topic="checkout" newTab className="h-7 w-7 text-sm" />
          </div>
          <SheetTitle className="font-display text-2xl">{name}</SheetTitle>
          <SheetDescription className="text-base">
            Token {tokenWithInitials(visit.token, visit.patient)}
            {visit.reason ? ` · ${visit.reason}` : ""}
          </SheetDescription>
        </SheetHeader>
        {open && <CheckoutForm visit={visit} now={now} onDone={() => onOpenChange(false)} />}
      </SheetContent>
    </Sheet>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="font-display text-lg text-foreground">{title}</h3>
      {children}
    </section>
  );
}

function CheckoutForm({ visit, now, onDone }: { visit: Visit; now: Date; onDone: () => void }) {
  const encounterId = visit.encounter?.id ?? "";
  const record = useQuery({ ...visitRecordQuery(encounterId), enabled: Boolean(encounterId) });
  const { settings, isPending: settingsPending } = useClinicSettings();
  const { letterhead, paymentQr } = useClinicProfile();
  const qrSrc = binaryImageUrl(paymentQr?.url);
  const checkout = useCheckout();
  const queryClient = useQueryClient();
  // Warm the clinic lookup (front desk, OPD) so "Complete checkout" is a single request.
  useEffect(() => {
    void queryClient.prefetchQuery(clinicQuery);
  }, [queryClient]);

  const followUp: FhirAppointment | null = visit.followUp ?? record.data?.followUp ?? null;
  const request = useMemo(() => (followUp ? followUpRequest(followUp) : null), [followUp]);
  const [slot, setSlot] = useState<Slot | null>(null);
  const [payment, setPayment] = useState<PaymentDraft>(() => ({
    paid: false,
    fee: settings.defaultFee !== null ? String(settings.defaultFee) : "",
    method: "cash",
  }));
  const [feeTouched, setFeeTouched] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  // The settings may arrive after the panel opens: take the default fee unless one was typed.
  const draft: PaymentDraft =
    !feeTouched && !payment.fee && settings.defaultFee !== null
      ? { ...payment, fee: String(settings.defaultFee) }
      : payment;
  const paymentCheck = checkPayment(settings.paymentMode, draft);
  const slotReady = slot && slot.time ? slot : null;

  const submit = async () => {
    setSubmitted(true);
    setSaveError(null);
    if (paymentCheck.error) return;
    try {
      await checkout.mutateAsync({ visit, slot: slotReady, payment: paymentCheck.payment });
      onDone();
    } catch (error) {
      setSaveError(
        isVersionConflict(error)
          ? "This visit was changed on another device, so nothing was saved. Check the queue and try again."
          : error instanceof Error
            ? `Nothing was saved. ${error.message}`
            : "Nothing was saved. Try again.",
      );
    }
  };

  const data = record.data;
  return (
    <>
      <div className="flex-1 space-y-6 overflow-y-auto px-5 py-5">
        <Section title="Visit summary">
          {record.error ? (
            <SectionError
              title="Couldn't load the visit"
              error={record.error}
              onRetry={() => void record.refetch()}
            />
          ) : !data ? (
            <div className="space-y-2" aria-busy="true">
              <Skeleton className="h-5 w-2/3" />
              <Skeleton className="h-5 w-1/2" />
              <Skeleton className="h-16 w-full" />
            </div>
          ) : (
            <dl className="space-y-3 text-base">
              <div>
                <dt className="text-sm text-muted-foreground">Diagnosis</dt>
                <dd className="text-foreground">
                  {data.diagnoses.length
                    ? data.diagnoses
                        .map((d) => `${d.label}${d.suspected ? " (suspected)" : ""}`)
                        .join(", ")
                    : "None recorded"}
                </dd>
              </div>
              <div>
                <dt className="text-sm text-muted-foreground">Medicines</dt>
                <dd>
                  {data.medicines.length ? (
                    <ol className="list-decimal space-y-0.5 pl-5 text-foreground">
                      {data.medicines.map((m) => (
                        <li key={m.id}>
                          <span className="font-medium">{m.drug}</span>
                          {medicineLine(m) && (
                            <span className="text-muted-foreground"> — {medicineLine(m)}</span>
                          )}
                        </li>
                      ))}
                    </ol>
                  ) : (
                    <span className="text-foreground">None prescribed</span>
                  )}
                </dd>
              </div>
              {data.note?.plan && (
                <div>
                  <dt className="text-sm text-muted-foreground">Plan / advice</dt>
                  <dd className="whitespace-pre-line text-foreground">{data.note.plan}</dd>
                </div>
              )}
            </dl>
          )}
          <div className="flex flex-wrap gap-2">
            {encounterId && (
              <Button asChild variant="outline" className="h-11 text-base">
                <a href={`/visit/${encounterId}/print`} target="_blank" rel="noopener noreferrer">
                  <Printer /> Print prescription
                </a>
              </Button>
            )}
            {data && (
              <ShowToPatientButton
                label="Show medicines"
                getPayload={() => prescriptionPayload(counterClinic(letterhead), data)}
              />
            )}
          </div>
        </Section>

        <Section title="Follow-up">
          {!followUp || !request ? (
            <p className="text-base text-muted-foreground">
              {record.isPending && !visit.followUp ? "Loading…" : "No follow-up was asked for."}
            </p>
          ) : followUp.status === "booked" ? (
            <p className="flex items-center gap-2 text-base text-foreground">
              <CalendarCheck className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              Booked for {bookedText(followUp)}
            </p>
          ) : (
            <div className="space-y-3">
              <p className="text-base text-foreground">
                Dr. Anu asked to see the patient <strong>{request.when}</strong>
                {request.reason !== "Follow-up" && <> for {request.reason}</>}:{" "}
                {windowText(request)}.
              </p>
              <FollowUpSlotPicker request={request} value={slot} onChange={setSlot} now={now} />
              <div className="flex flex-wrap items-center gap-2">
                {slotReady ? (
                  <p className="text-base text-foreground">
                    <Check className="mr-1 inline h-4 w-4 text-primary" aria-hidden="true" />
                    Will be booked for {shortDay(slotReady.date)},{" "}
                    {formatClinicTime(new Date(clinicInstant(slotReady.date, slotReady.time)))}
                  </p>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    Choose a day and time to book it now, or leave it for later.
                  </p>
                )}
                {slot && (
                  <Button
                    type="button"
                    variant="ghost"
                    className="h-11 text-base"
                    onClick={() => setSlot(null)}
                  >
                    Not now
                  </Button>
                )}
              </div>
            </div>
          )}
        </Section>

        {/* The clinic's QR (spec 07 C), shown whatever the payment setting; "last changed" makes a
            swapped QR visible. */}
        {qrSrc && paymentQr && (
          <div className="flex items-center gap-4">
            <img
              src={qrSrc}
              alt="The clinic's payment QR code"
              width={96}
              height={96}
              className="h-24 w-24 rounded-md border border-border bg-white object-contain p-1"
            />
            <p className="text-sm text-muted-foreground">
              Payment QR
              {lastChangedText(paymentQr.creation) && (
                <>
                  <br />
                  last changed {lastChangedText(paymentQr.creation)}
                </>
              )}
            </p>
          </div>
        )}

        {/* What to pay and the clinic's QR, shown to the patient (spec 07 B, C). */}
        <ShowToPatientButton
          label="Show payment to patient"
          getPayload={() =>
            checkoutPayload(counterClinic(letterhead), {
              recordsAmounts: settings.paymentMode === "amounts",
              fee: draft.fee,
              qr: qrSrc ? { src: qrSrc } : null,
            })
          }
        />

        {!settingsPending && settings.paymentMode !== "off" && (
          <PaymentSection
            mode={settings.paymentMode}
            draft={draft}
            onChange={(next) => setPayment(next)}
            onFeeTyped={() => setFeeTouched(true)}
            error={submitted ? paymentCheck.error : null}
          />
        )}

        {saveError && (
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" />
            <AlertDescription>{saveError}</AlertDescription>
          </Alert>
        )}
      </div>

      <SheetFooter className="flex-col-reverse gap-2 border-t border-border px-5 py-4 sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" className="h-12 px-5 text-base" onClick={onDone}>
          Not yet
        </Button>
        <Button
          type="button"
          className="h-12 px-5 text-base"
          disabled={checkout.isPending || settingsPending}
          onClick={() => void submit()}
        >
          {checkout.isPending ? <Loader2 className="animate-spin" /> : <Check />}
          Complete checkout
        </Button>
      </SheetFooter>
    </>
  );
}

function PaymentSection({
  mode,
  draft,
  onChange,
  onFeeTyped,
  error,
}: {
  mode: Exclude<PaymentMode, "off">;
  draft: PaymentDraft;
  onChange: (draft: PaymentDraft) => void;
  onFeeTyped: () => void;
  error: string | null;
}) {
  return (
    <Section title="Payment">
      {mode === "amounts" && (
        <div className="flex flex-wrap items-end gap-4">
          <div className="space-y-1.5">
            <Label htmlFor="checkout-fee" className="text-base">
              Fee (₹)
            </Label>
            <Input
              id="checkout-fee"
              inputMode="numeric"
              value={draft.fee}
              maxLength={String(FEE_MAX).length}
              onChange={(e) => {
                onFeeTyped();
                onChange({ ...draft, fee: e.target.value });
              }}
              aria-invalid={Boolean(error)}
              className="h-11 w-32 text-base md:text-base"
            />
          </div>
          <div role="radiogroup" aria-label="Paid by" className="flex gap-2">
            {(Object.keys(PAYMENT_METHOD_LABELS) as PaymentMethod[]).map((m) => (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={draft.method === m}
                onClick={() => onChange({ ...draft, method: m })}
                className={cn(
                  "inline-flex min-h-11 items-center rounded-full border px-4 text-base",
                  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  draft.method === m
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-card text-foreground hover:bg-muted",
                )}
              >
                {PAYMENT_METHOD_LABELS[m]}
              </button>
            ))}
          </div>
        </div>
      )}
      <label className="flex min-h-11 items-center gap-3 text-base text-foreground">
        <Switch checked={draft.paid} onCheckedChange={(paid) => onChange({ ...draft, paid })} />
        Paid
      </label>
      {error && <p className="text-sm text-destructive">{error}</p>}
    </Section>
  );
}
