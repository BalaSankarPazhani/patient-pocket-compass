import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Loader2, PenLine, Printer } from "lucide-react";

import { ShowToPatientButton } from "@/components/counter/show-to-patient";
import { SectionError } from "@/components/patient-details/section-state";
import { Button } from "@/components/ui/button";
import { followUpLine } from "@/lib/checkout";
import { counterClinic, prescriptionPayload } from "@/lib/counter";
import { clinicDate, parseInstant } from "@/lib/clinic-time";
import {
  formatMobile,
  patientAgeText,
  patientDisplayName,
  patientMobile,
  type FhirPatient,
} from "@/lib/patient";
import {
  addressLine,
  credentialsLine,
  doctorLine,
  hoursLine,
  printLink,
  type Letterhead,
} from "@/lib/clinic-settings";
import type { OpeningHours } from "@/lib/clinic-time";
import { FhirRequestError, binaryImageUrl } from "@/lib/fhir-client";
import { useRole } from "@/hooks/use-role";
import { VERIFY_HOST } from "@/lib/rx-signature";
import { printSlipQuery, useClinicProfile, useSignPrescription } from "@/lib/visit-queries";
import {
  slipMedicineLine,
  slipVitals,
  type SlipSignature,
  type VisitRecord,
} from "@/lib/visit-record";

export const Route = createFileRoute("/visit/$encounterId/print")({
  head: () => ({
    meta: [
      { title: "Prescription · Phoenix" },
      { name: "description", content: "Prescription slip for one visit." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: PrintPage,
});

/** A5 portrait (also fine on A4); only the slip prints, black on white. */
const PRINT_CSS = `
@page { size: A5 portrait; margin: 10mm; }
@media print {
  html, body { background: #fff !important; }
  .rx-slip { width: auto !important; min-height: 0 !important; box-shadow: none !important;
    border: 0 !important; padding: 0 !important; margin: 0 !important; }
}
`;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const longDate = (date: string) => {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return `${d} ${MONTHS[m - 1]} ${y}`;
};

function sex(patient: FhirPatient | null): string | null {
  return patient?.gender === "male"
    ? "Male"
    : patient?.gender === "female"
      ? "Female"
      : patient?.gender === "other"
        ? "Other"
        : null;
}

/**
 * The prescription slip the front desk prints at checkout (spec 05 D). One request to the slip
 * endpoint (spec 08 D) loads the visit: patient, date, token, diagnoses, investigations, medicines,
 * vitals, advice and the follow-up. The front desk may open only the patient's latest finished
 * visit; an older one shows the endpoint's "available from the doctor" message. Opens in its own
 * tab; Print uses the browser's dialog.
 */
function PrintPage() {
  const { encounterId } = Route.useParams();
  const query = useQuery(printSlipQuery(encounterId));
  const record = query.data;
  const role = useRole();
  const sign = useSignPrescription();
  const needsSigning =
    role === "doctor" && record?.signature && record.signature.state !== "signed";
  // The letterhead: one request in parallel with the visit, cached for the session.
  const clinic = useClinicProfile();
  const clinicReady = !clinic.isPending || Boolean(clinic.query.error);

  useEffect(() => {
    const name = record?.patient ? patientDisplayName(record.patient) : null;
    const site = clinic.letterhead.name || "Phoenix";
    document.title = name ? `Prescription · ${name} · ${site}` : `Prescription · ${site}`;
  }, [record, clinic.letterhead.name]);

  return (
    <div className="min-h-screen bg-muted/40 px-4 py-6 print:bg-white print:p-0">
      <style>{PRINT_CSS}</style>
      <div className="mx-auto mb-4 flex max-w-[148mm] items-center justify-between gap-3 print:hidden">
        <p className="mr-auto text-sm text-muted-foreground">A5 prescription slip</p>
        {record && (
          <ShowToPatientButton
            getPayload={() => prescriptionPayload(counterClinic(clinic.letterhead), record)}
          />
        )}
        {needsSigning && (
          <Button
            variant="outline"
            className="h-11 px-5 text-base"
            disabled={sign.isPending}
            onClick={() => sign.mutate(encounterId)}
          >
            {sign.isPending ? <Loader2 className="animate-spin" /> : <PenLine />} Sign prescription
          </Button>
        )}
        <Button
          className="h-11 px-5 text-base"
          onClick={() => window.print()}
          disabled={!record || !clinicReady}
        >
          <Printer /> Print
        </Button>
      </div>
      {query.error instanceof FhirRequestError && query.error.status === 403 ? (
        // A refusal, not a failure: the front desk opened an older slip (spec 08 D2).
        <p className="mx-auto max-w-[148mm] rounded-xl border border-border bg-card p-5 text-base text-foreground shadow-card">
          {query.error.message}
        </p>
      ) : query.error ? (
        <div className="mx-auto max-w-[148mm]">
          <SectionError
            title="Couldn't load this visit"
            error={query.error}
            onRetry={() => void query.refetch()}
          />
        </div>
      ) : query.isPending || !clinicReady ? (
        <p className="mx-auto flex max-w-[148mm] items-center gap-2 text-base text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading the visit…
        </p>
      ) : !record ? (
        <p className="mx-auto max-w-[148mm] text-base text-foreground">
          There's no visit with this id on the FHIR server.
        </p>
      ) : (
        <Slip
          record={record}
          banner={binaryImageUrl(clinic.banner?.url)}
          letterhead={clinic.letterhead}
          hours={clinic.hours}
          alsoClosed={clinic.alsoClosed}
        />
      )}
    </div>
  );
}

/**
 * The text letterhead (spec 07 D3): clinic name, tagline, doctor with qualifications, Reg. No.,
 * address and phone, and the hours in one compact line. Crisp in print and readable aloud.
 */
function SlipLetterhead({
  letterhead: l,
  hours,
  alsoClosed,
}: {
  letterhead: Letterhead;
  hours: OpeningHours | null;
  alsoClosed: string;
}) {
  const address = addressLine(l);
  return (
    <header className="border-b-2 border-black pb-2">
      <h1 className="font-display text-[20pt] leading-tight">{l.name || "Clinic"}</h1>
      {l.tagline && <p className="text-[9pt] italic">{l.tagline}</p>}
      <p className="mt-1 flex flex-wrap justify-between gap-x-4">
        <span className="font-semibold">{doctorLine(l)}</span>
        {l.registration && <span>Reg. No. {l.registration}</span>}
      </p>
      {(address || l.phone) && (
        <p>
          {address}
          {address && l.phone && " · "}
          {l.phone && <>Phone {l.phone}</>}
        </p>
      )}
      {hours && (
        <p className="text-[9pt]">
          {hoursLine(hours)}
          {alsoClosed && <> · {alsoClosed}</>}
        </p>
      )}
    </header>
  );
}

/**
 * The signature (spec 08 E3): the image, who signed and when, and the code to verify — only when
 * the latest signature matches the slip as it is now. Otherwise the reason and the blank line for
 * a wet signature.
 */
function SignatureBlock({
  signature,
  credentials,
}: {
  signature: SlipSignature | undefined;
  /** "MBBS · Reg. No. DEMO-0001" from Settings (spec 12 A4). */
  credentials: string;
}) {
  const creds = credentials ? <div className="text-[8.5pt]">{credentials}</div> : null;
  if (signature?.state === "signed") {
    return (
      <div className="ml-auto w-[88mm] max-w-full text-center">
        {signature.image && (
          <img
            src={signature.image}
            alt="Doctor's signature"
            className="mx-auto block max-h-[18mm] max-w-full object-contain"
          />
        )}
        <div className="border-t border-black pt-1 text-[9pt]">
          Digitally signed by {signature.by}, {signature.signedAt}
        </div>
        {creds}
        <div className="text-[8.5pt]">
          Verify: {VERIFY_HOST} ·{" "}
          <span className="whitespace-nowrap font-mono">{signature.code}</span>
        </div>
      </div>
    );
  }
  return (
    <div className="ml-auto w-[88mm] max-w-full text-center">
      <p className="mb-6 text-[9pt] font-semibold">
        {signature?.state === "changed" ? "Changed after signing — re-sign required" : "Not signed"}
      </p>
      <div className="border-t border-black pt-1">Doctor's signature</div>
      {creds}
    </div>
  );
}

function Slip({
  record,
  banner,
  letterhead,
  hours,
  alsoClosed,
}: {
  record: VisitRecord;
  /** The uploaded banner's URL; replaces the text letterhead (the footer stays). */
  banner: string | null;
  letterhead: Letterhead;
  hours: OpeningHours | null;
  alsoClosed: string;
}) {
  const links = [letterhead.website, letterhead.email, ...letterhead.social]
    .filter(Boolean)
    .map((x) => (x.includes("@") && !x.startsWith("https://") ? x : printLink(x)));
  const { patient, encounter } = record;
  const start = parseInstant(encounter.period?.start);
  const day = start ? clinicDate(start) : null;
  const age = patient ? patientAgeText(patient) : null;
  const mobile = patient ? patientMobile(patient) : null;
  const vitals = slipVitals(record.vitals);
  const followUpText = followUpLine(record.followUp);

  return (
    <article
      className="rx-slip mx-auto flex min-h-[210mm] w-full max-w-[148mm] flex-col border border-border bg-white px-[10mm] py-[9mm] font-sans text-[11pt] leading-snug text-black shadow-card"
      aria-label="Prescription slip"
    >
      {banner ? (
        <header className="border-b-2 border-black pb-2">
          <img
            src={banner}
            alt={letterhead.name ? `${letterhead.name} letterhead` : "Clinic letterhead"}
            className="block max-h-[30mm] w-full object-contain object-left"
          />
        </header>
      ) : (
        <SlipLetterhead letterhead={letterhead} hours={hours} alsoClosed={alsoClosed} />
      )}

      <section className="grid grid-cols-[1fr_auto] gap-x-4 border-b border-black py-2">
        <p>
          <span className="font-semibold">{patient ? patientDisplayName(patient) : "Patient"}</span>
          {[age !== null ? `${age} y` : null, sex(patient)].filter(Boolean).length > 0 && (
            <> · {[age !== null ? `${age} y` : null, sex(patient)].filter(Boolean).join(" · ")}</>
          )}
          {mobile && <> · {formatMobile(mobile)}</>}
        </p>
        <p className="text-right">
          {day ? longDate(day) : ""}
          {record.token !== null && <> · Token {record.token}</>}
        </p>
      </section>

      {vitals.length > 0 && (
        <section className="py-2">
          <h2 className="text-[9pt] font-semibold uppercase tracking-wider">Today</h2>
          <p>{vitals.join(" · ")}</p>
        </section>
      )}

      {/* Sections with nothing in them are left out (spec 07 H4). */}
      {record.diagnoses.length > 0 && (
        <section className="py-2">
          <h2 className="text-[9pt] font-semibold uppercase tracking-wider">Diagnosis</h2>
          <p>
            {record.diagnoses
              .map((d) => `${d.label}${d.suspected ? " (suspected)" : ""}`)
              .join(", ")}
          </p>
        </section>
      )}

      {record.investigations.length > 0 && (
        <section className="py-2">
          <h2 className="text-[9pt] font-semibold uppercase tracking-wider">Investigations</h2>
          <p>{record.investigations.map((x) => x.label).join(", ")}</p>
        </section>
      )}

      {record.medicines.length > 0 && (
        <section className="py-2">
          <h2 className="font-display text-[18pt] leading-none" aria-label="Prescription">
            ℞
          </h2>
          <ol className="mt-1 list-decimal space-y-1 pl-6">
            {record.medicines.map((m) => (
              <li key={m.id}>
                <span className="font-semibold">{m.drug}</span>
                {slipMedicineLine(m) && <span> — {slipMedicineLine(m)}</span>}
              </li>
            ))}
          </ol>
        </section>
      )}

      {record.note?.plan && (
        <section className="py-2">
          <h2 className="text-[9pt] font-semibold uppercase tracking-wider">Advice / plan</h2>
          <p className="whitespace-pre-line">{record.note.plan}</p>
        </section>
      )}

      {followUpText && (
        <section className="py-2">
          <h2 className="text-[9pt] font-semibold uppercase tracking-wider">Follow-up</h2>
          <p>{followUpText}</p>
        </section>
      )}

      <footer className="mt-auto pt-10">
        <SignatureBlock signature={record.signature} credentials={credentialsLine(letterhead)} />
        {links.length > 0 && (
          <p className="mt-5 text-center text-[8.5pt] [overflow-wrap:anywhere]">
            {links.join(" · ")}
          </p>
        )}
        <p className="mt-2 text-center text-[8pt]">Generated by Phoenix — synthetic demo data</p>
        {record.reprint && (
          <p className="mt-1 text-center text-[8.5pt] font-semibold">{record.reprint}</p>
        )}
      </footer>
    </article>
  );
}
