import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Loader2, Printer } from "lucide-react";

import { SectionError } from "@/components/patient-details/section-state";
import { Button } from "@/components/ui/button";
import { bookedText, followUpRequest, windowText } from "@/lib/checkout";
import { clinicDate, parseInstant } from "@/lib/clinic-time";
import {
  formatMobile,
  patientAgeText,
  patientDisplayName,
  patientMobile,
  type FhirPatient,
} from "@/lib/patient";
import { visitRecordQuery } from "@/lib/visit-queries";
import { medicineLine, slipVitals, type VisitRecord } from "@/lib/visit-record";

export const Route = createFileRoute("/visit/$encounterId/print")({
  head: () => ({
    meta: [
      { title: "Prescription · Phoenix" },
      { name: "description", content: "Prescription slip for one visit at Swasthya Clinic." },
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
 * The prescription slip the front desk prints at checkout (spec 05 D). One FHIR batch request
 * loads the visit: Encounter, Patient, Appointment (token), note, diagnoses, investigations,
 * medicines, vitals and the follow-up. Opens in its own tab; Print uses the browser's dialog.
 */
function PrintPage() {
  const { encounterId } = Route.useParams();
  const query = useQuery(visitRecordQuery(encounterId));
  const record = query.data;

  useEffect(() => {
    const name = record?.patient ? patientDisplayName(record.patient) : null;
    document.title = name ? `Prescription · ${name} · Phoenix` : "Prescription · Phoenix";
  }, [record]);

  return (
    <div className="min-h-screen bg-muted/40 px-4 py-6 print:bg-white print:p-0">
      <style>{PRINT_CSS}</style>
      <div className="mx-auto mb-4 flex max-w-[148mm] items-center justify-between gap-3 print:hidden">
        <p className="text-sm text-muted-foreground">A5 prescription slip</p>
        <Button className="h-11 px-5 text-base" onClick={() => window.print()} disabled={!record}>
          <Printer /> Print
        </Button>
      </div>
      {query.error ? (
        <div className="mx-auto max-w-[148mm]">
          <SectionError
            title="Couldn't load this visit"
            error={query.error}
            onRetry={() => void query.refetch()}
          />
        </div>
      ) : query.isPending ? (
        <p className="mx-auto flex max-w-[148mm] items-center gap-2 text-base text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading the visit…
        </p>
      ) : !record ? (
        <p className="mx-auto max-w-[148mm] text-base text-foreground">
          There's no visit with this id on the FHIR server.
        </p>
      ) : (
        <Slip record={record} />
      )}
    </div>
  );
}

function Slip({ record }: { record: VisitRecord }) {
  const { patient, encounter } = record;
  const start = parseInstant(encounter.period?.start);
  const day = start ? clinicDate(start) : null;
  const age = patient ? patientAgeText(patient) : null;
  const mobile = patient ? patientMobile(patient) : null;
  const vitals = slipVitals(record.vitals);
  const request = record.followUp ? followUpRequest(record.followUp) : null;
  const followUpText = record.followUp
    ? record.followUp.status === "booked"
      ? `${bookedText(record.followUp)}${request && request.reason !== "Follow-up" ? ` — ${request.reason}` : ""}`
      : request
        ? `${request.when} (${windowText(request)})${request.reason !== "Follow-up" ? ` — ${request.reason}` : ""}`
        : null
    : null;

  return (
    <article
      className="rx-slip mx-auto flex min-h-[210mm] w-full max-w-[148mm] flex-col border border-border bg-white px-[10mm] py-[9mm] font-sans text-[11pt] leading-snug text-black shadow-card"
      aria-label="Prescription slip"
    >
      <header className="border-b-2 border-black pb-2">
        <h1 className="font-display text-[20pt] leading-tight">Swasthya Clinic</h1>
        <p>Pondicherry, India</p>
        <p className="mt-1 flex flex-wrap justify-between gap-x-4">
          <span className="font-semibold">Dr. Anu Darshini, MBBS</span>
          <span>Reg. No. DEMO-0001</span>
        </p>
      </header>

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

      <section className="py-2">
        <h2 className="text-[9pt] font-semibold uppercase tracking-wider">Diagnosis</h2>
        <p>
          {record.diagnoses.length
            ? record.diagnoses
                .map((d) => `${d.label}${d.suspected ? " (suspected)" : ""}`)
                .join(", ")
            : "—"}
        </p>
      </section>

      {record.investigations.length > 0 && (
        <section className="py-2">
          <h2 className="text-[9pt] font-semibold uppercase tracking-wider">Investigations</h2>
          <p>{record.investigations.map((x) => x.label).join(", ")}</p>
        </section>
      )}

      <section className="py-2">
        <h2 className="font-display text-[18pt] leading-none" aria-label="Prescription">
          ℞
        </h2>
        {record.medicines.length ? (
          <ol className="mt-1 list-decimal space-y-1 pl-6">
            {record.medicines.map((m) => (
              <li key={m.id}>
                <span className="font-semibold">{m.drug}</span>
                {medicineLine(m) && <span> — {medicineLine(m)}</span>}
              </li>
            ))}
          </ol>
        ) : (
          <p className="mt-1">No medicines prescribed.</p>
        )}
      </section>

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
        <div className="ml-auto w-48 border-t border-black pt-1 text-center">Dr. Anu Darshini</div>
        <p className="mt-6 text-center text-[8pt]">Generated by Phoenix — synthetic demo data</p>
      </footer>
    </article>
  );
}
