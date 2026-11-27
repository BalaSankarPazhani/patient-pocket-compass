import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, UserX } from "lucide-react";

import { AppShell } from "@/components/app-shell";
import { OtherFacilities } from "@/components/network/other-facilities";
import { ConditionsTable, MedicationsTable } from "@/components/patient-details/clinical-tables";
import { FinishVisitPanel } from "@/components/patient-details/finish-visit-panel";
import { LabsPanel } from "@/components/patient-details/labs-panel";
import { RecentVisits } from "@/components/patient-details/recent-visits";
import { RemindersPanel } from "@/components/patient-details/reminders-panel";
import { TodayTiles } from "@/components/patient-details/today-tiles";
import { TodaysNote } from "@/components/patient-details/todays-note";
import type { VitalsView } from "@/components/patient-details/vital-card";
import { VitalsSection } from "@/components/patient-details/vitals-section";
import { FinishVisitBar, PatientHeader } from "@/components/patient-details/visit-header";
import { SendOutDialog } from "@/components/patient-details/send-out-dialog";
import { Button } from "@/components/ui/button";
import { useRole } from "@/hooks/use-role";
import { useTodaysVisit } from "@/hooks/use-todays-visit";
import { hasOtherFacilities } from "@/lib/consent";
import { FhirRequestError } from "@/lib/fhir-client";
import { patientQuery as patientQueryOptions } from "@/lib/patient-queries";
import { patientDisplayName } from "@/lib/patient";
import { useClinicName, useVisitActions } from "@/lib/visit-queries";
import { cn } from "@/lib/utils";

/** `from`: the list the patient was opened from; the back link returns there (default: queue). */
interface PatientSearch {
  view?: VitalsView | undefined;
  from?: "patients" | "appointments" | undefined;
  /** Appointment id of the visit the page was opened for (preferred for the visit header). */
  visit?: string | undefined;
  /** Open the Finish visit panel at once (the queue row's Finish visit). */
  finish?: boolean | undefined;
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
    ...(search["finish"] === true || search["finish"] === "true" ? { finish: true } : {}),
  }),
  head: () => ({
    meta: [
      { title: "Patient · Phoenix" },
      {
        name: "description",
        content:
          "Today's visit, vitals against last time, labs, reminders, conditions and medications from your FHIR R4 server.",
      },
      { property: "og:title", content: "Patient · Phoenix" },
      {
        property: "og:description",
        content:
          "Today's visit, vitals against last time, labs, reminders, conditions and medications from your FHIR R4 server.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: PatientDetailsPage,
});

/**
 * One column on phones (header, reminders, today's tiles, problems and medications, labs, recent
 * visits, charts); on wide screens the reminders and recent visits move to a right-hand column.
 */
const LAYOUT =
  "grid grid-cols-[minmax(0,1fr)] gap-6 [grid-template-areas:'header'_'reminders'_'tiles'_'note'_'problems'_'labs'_'visits'_'charts'] " +
  "lg:grid-cols-[minmax(0,1fr)_22rem] lg:[grid-template-areas:'header_reminders'_'tiles_reminders'_'note_reminders'_'problems_reminders'_'labs_visits'_'charts_visits']";
/** The front desk's page has no right-hand column (no reminders or recent visits, spec 08 B4). */
const DESK_LAYOUT =
  "grid grid-cols-[minmax(0,1fr)] gap-6 [grid-template-areas:'header'_'tiles'_'charts']";
/**
 * With records from other facilities (spec 10): their own section, apart from Swasthya's — after
 * the labs for the doctor, under the header for the desk. Only for patients with an ABHA or a link.
 */
// Records from other facilities sit just under the visit header (spec 12 A5).
const NETWORK_LAYOUT =
  "grid grid-cols-[minmax(0,1fr)] gap-6 [grid-template-areas:'header'_'network'_'reminders'_'tiles'_'note'_'problems'_'labs'_'visits'_'charts'] " +
  "lg:grid-cols-[minmax(0,1fr)_22rem] lg:[grid-template-areas:'header_reminders'_'network_reminders'_'tiles_reminders'_'note_reminders'_'problems_reminders'_'labs_visits'_'charts_visits']";
const DESK_NETWORK_LAYOUT =
  "grid grid-cols-[minmax(0,1fr)] gap-6 [grid-template-areas:'header'_'network'_'tiles'_'charts']";

function PatientDetailsPage() {
  const { id } = Route.useParams();
  const { view = "chart", from, visit: visitParam, finish: finishParam } = Route.useSearch();
  const back = BACK_LINKS[from ?? "queue"];
  const navigate = useNavigate({ from: Route.fullPath });
  const role = useRole();
  const [finishing, setFinishing] = useState(false);
  const [sendingOut, setSendingOut] = useState(false);
  const actions = useVisitActions();

  const patientQuery = useQuery(patientQueryOptions(id));
  const patient = patientQuery.data;
  const displayName = patient ? patientDisplayName(patient) : null;
  const network = hasOtherFacilities(patient);
  const { name: clinicName } = useClinicName();
  // The patient loads client-side, so head() can only give the fallback title. React rewrites
  // <title> only when the route's title string changes, so this survives until navigation.
  useEffect(() => {
    const site = clinicName ?? "Phoenix";
    document.title = displayName ? `${displayName} · ${site}` : `Patient · ${site}`;
  }, [displayName, clinicName]);

  const { visit, now } = useTodaysVisit(id, visitParam);
  const doctor = role === "doctor";
  const withDoctor = doctor && visit?.stage === "with-doctor";
  const finishedEncounterId =
    visit?.stage === "done" || visit?.stage === "checkout" ? visit.encounter?.id : undefined;

  // Opened from the queue row's "Finish visit": open the panel once the visit is known, then drop
  // the flag so going back and forth doesn't reopen it.
  useEffect(() => {
    if (!finishParam || !visit) return;
    if (withDoctor) setFinishing(true);
    void navigate({
      search: (prev) => ({ ...prev, finish: undefined }),
      replace: true,
      resetScroll: false,
    });
  }, [finishParam, visit, withDoctor, navigate]);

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
              This patient isn't in the register. The link may be old, or the record was removed.
            </p>
          </div>
        </main>
      </AppShell>
    );
  }

  return (
    <AppShell>
      <main
        className={cn(
          "mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-8",
          withDoctor && "pb-28 sm:pb-28",
        )}
      >
        {backLink}
        <div
          className={cn(
            "mt-3",
            role === "front-desk"
              ? network
                ? DESK_NETWORK_LAYOUT
                : DESK_LAYOUT
              : network
                ? NETWORK_LAYOUT
                : LAYOUT,
          )}
        >
          <div className="[grid-area:header]">
            <PatientHeader patientId={id} visit={visit} now={now} />
          </div>
          {/* Clinical sections: the doctor only. The front desk sees the header, today's
              vitals and the charts, and never sends the clinical searches (spec 08 B4). */}
          {doctor && (
            <div className="self-start [grid-area:reminders]">
              <RemindersPanel patientId={id} now={now} />
            </div>
          )}
          {network && role && (
            <div className="[grid-area:network]">
              <OtherFacilities patientId={id} role={role} />
            </div>
          )}
          <div className="[grid-area:tiles]">
            <TodayTiles patientId={id} now={now} />
          </div>
          {doctor && finishedEncounterId && (
            <div className="[grid-area:note]">
              <TodaysNote patientId={id} encounterId={finishedEncounterId} />
            </div>
          )}
          {doctor && (
            <>
              <div className="grid items-start gap-6 [grid-area:problems] md:grid-cols-2">
                <ConditionsTable patientId={id} />
                <MedicationsTable patientId={id} />
              </div>
              <div className="[grid-area:labs]">
                <LabsPanel patientId={id} now={now} />
              </div>
              <div className="self-start [grid-area:visits]">
                <RecentVisits patientId={id} />
              </div>
            </>
          )}
          <div className="[grid-area:charts]">
            <VitalsSection
              patientId={id}
              view={view}
              onViewChange={(next) =>
                void navigate({
                  search: (prev) => ({ ...prev, view: next === "table" ? "table" : undefined }),
                  replace: true,
                  resetScroll: false,
                })
              }
            />
          </div>
        </div>
      </main>

      {withDoctor && visit && (
        <>
          <FinishVisitBar
            visit={visit}
            name={displayName ?? "Patient"}
            now={now}
            onSendOut={() => setSendingOut(true)}
            onFinish={() => setFinishing(true)}
          />
          <SendOutDialog
            key={`send-out-${visit.id}`}
            name={displayName ?? "the patient"}
            open={sendingOut}
            onOpenChange={setSendingOut}
            onSend={(out) => {
              // Optimistic: the queue shows the countdown at once; a failure is reported there.
              actions.run("send-out", visit, out);
              setSendingOut(false);
              void navigate({ to: "/" });
            }}
          />
          <FinishVisitPanel
            key={visit.id}
            visit={visit}
            now={now}
            open={finishing}
            onOpenChange={setFinishing}
            onFinished={() => {
              setFinishing(false);
              void navigate({ to: "/" });
            }}
          />
        </>
      )}
    </AppShell>
  );
}
