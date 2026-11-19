import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, UserX } from "lucide-react";

import { AppShell } from "@/components/app-shell";
import { PatientAvatar } from "@/components/patients/patient-avatar";
import { VisitBar } from "@/components/visits/visit-bar";
import { ConditionsTable, MedicationsTable } from "@/components/patient-details/clinical-tables";
import { SectionError } from "@/components/patient-details/section-state";
import type { VitalsView } from "@/components/patient-details/vital-card";
import { VitalsSection } from "@/components/patient-details/vitals-section";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { FhirRequestError } from "@/lib/fhir-client";
import { patientQuery as patientQueryOptions } from "@/lib/patient-queries";
import { ageInYears, formatBirthDate, patientDisplayName } from "@/lib/patient";

/** `from`: the list the patient was opened from; the back link returns there (default: queue). */
interface PatientSearch {
  view?: VitalsView | undefined;
  from?: "patients" | "appointments" | undefined;
  /** Appointment id of the visit the doctor is seeing (shows the "Finish visit" bar). */
  visit?: string | undefined;
}

const BACK_LINKS = {
  queue: { to: "/", label: "Queue" },
  patients: { to: "/patients", label: "All patients" },
  appointments: { to: "/appointments", label: "Appointments" },
} as const;

export const Route = createFileRoute("/patient/$id")({
  validateSearch: (search: Record<string, unknown>): PatientSearch => ({
    ...(search["view"] === "table" ? { view: "table" as const } : {}),
    ...(search["from"] === "patients" || search["from"] === "appointments"
      ? { from: search["from"] }
      : {}),
    ...(typeof search["visit"] === "string" && /^[A-Za-z0-9\-.]{1,64}$/.test(search["visit"])
      ? { visit: search["visit"] }
      : {}),
  }),
  head: () => ({
    meta: [
      { title: "Patient · Phoenix" },
      { name: "description", content: "Demographics, vital-sign trends, conditions and medications from your FHIR R4 server." },
      { property: "og:title", content: "Patient · Phoenix" },
      { property: "og:description", content: "Demographics, vital-sign trends, conditions and medications from your FHIR R4 server." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: PatientDetailsPage,
});

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="eyebrow">{label}</dt>
      <dd className="mt-1 text-lg text-foreground">{children}</dd>
    </div>
  );
}

function PatientDetailsPage() {
  const { id } = Route.useParams();
  const { view = "chart", from, visit } = Route.useSearch();
  const back = BACK_LINKS[from ?? "queue"];
  const navigate = useNavigate({ from: Route.fullPath });

  const patientQuery = useQuery(patientQueryOptions(id));
  const patient = patientQuery.data;
  const displayName = patient ? patientDisplayName(patient) : null;
  // The patient loads client-side, so head() can only give the fallback title. React rewrites
  // <title> only when the route's title string changes, so this survives until navigation.
  useEffect(() => {
    document.title = displayName ? `${displayName} · Phoenix` : "Patient · Phoenix";
  }, [displayName]);

  const notFound =
    patientQuery.error instanceof FhirRequestError &&
    (patientQuery.error.status === 404 || patientQuery.error.status === 410);

  const backLink = (
    <Button asChild variant="ghost" size="sm" className="-ml-3 text-muted-foreground">
      <Link to={back.to}>
        <ArrowLeft /> {back.label}
      </Link>
    </Button>
  );

  if (notFound) {
    return (
      <AppShell>
        <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-10">
          {backLink}
          <div className="mt-10 rounded-xl border border-border bg-card px-6 py-16 text-center shadow-card">
            <UserX className="mx-auto h-8 w-8 text-muted-foreground" />
            <h1 className="mt-3 font-display text-2xl text-foreground">Patient not found</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              There's no patient with id <span className="font-mono">{id}</span> on the FHIR server.
            </p>
          </div>
        </main>
      </AppShell>
    );
  }

  const age = ageInYears(patient?.birthDate);

  return (
    <AppShell>
      {visit && <VisitBar appointmentId={visit} />}
      <main className="mx-auto max-w-6xl space-y-12 px-4 py-8 sm:px-6 sm:py-10">
        <div>
          {backLink}
          <section className="mt-4 rounded-xl border border-border bg-card p-6 shadow-card sm:p-8">
            {patientQuery.error ? (
              <SectionError
                title="Couldn't load this patient"
                error={patientQuery.error}
                onRetry={() => void patientQuery.refetch()}
              />
            ) : !patient ? (
              <div className="flex items-center gap-5">
                <Skeleton className="h-16 w-16 rounded-full" />
                <div className="space-y-3">
                  <Skeleton className="h-8 w-64" />
                  <Skeleton className="h-4 w-80" />
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-6 sm:flex-row sm:items-center">
                <PatientAvatar patient={patient} size="lg" />
                <div className="min-w-0 flex-1">
                  <p className="eyebrow">Patient · <span className="normal-case tracking-normal">{id}</span></p>
                  <h1 className="mt-1 font-display text-3xl tracking-tight text-foreground sm:text-4xl">
                    {patientDisplayName(patient)}
                  </h1>
                  <dl className="mt-5 grid grid-cols-2 gap-6 sm:max-w-lg">
                    <Field label="Gender">
                      <span className="capitalize">{patient.gender ?? "Not set"}</span>
                    </Field>
                    <Field label="Date of birth">
                      {formatBirthDate(patient.birthDate)}
                      {age !== null && (
                        <span className="ml-2 text-sm text-muted-foreground">{age}y</span>
                      )}
                    </Field>
                  </dl>
                </div>
              </div>
            )}
          </section>
        </div>

        <VitalsSection
          patientId={id}
          view={view}
          onViewChange={(next) =>
            void navigate({ search: (prev) => ({ ...prev, view: next === "table" ? "table" : undefined }), replace: true, resetScroll: false })
          }
        />

        <div className="grid items-start gap-6 lg:grid-cols-2">
          <ConditionsTable patientId={id} />
          <MedicationsTable patientId={id} />
        </div>
      </main>
    </AppShell>
  );
}
