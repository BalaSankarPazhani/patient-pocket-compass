import { useId, useState } from "react";
import { Link } from "@tanstack/react-router";
import { ChevronDown } from "lucide-react";

import { PatientAvatar } from "@/components/patients/patient-avatar";
import { StageChip } from "@/components/visits/stage-chip";
import { VisitActions } from "@/components/visits/visit-actions";
import { useMediaQuery } from "@/hooks/use-queue-view";
import type { Role } from "@/hooks/use-role";
import { formatClinicTime, formatDuration } from "@/lib/clinic-time";
import { patientAgeText, patientDisplayName, tokenInitials } from "@/lib/patient";
import type { useVisitActions } from "@/lib/visit-queries";
import {
  LANES,
  STAGE_LABELS,
  groupByLane,
  isRecallDue,
  minutesInStage,
  recallMinutes,
  visitRecordMissing,
  type Lane,
  type Visit,
} from "@/lib/visits";
import { cn } from "@/lib/utils";

type Actions = ReturnType<typeof useVisitActions>;

/** The lane's top stripe: the same colours as the stage chips and the old tiles. */
const STRIPE: Record<Lane, string> = {
  booked: "bg-foreground/30",
  "front-desk": "bg-accent",
  ready: "bg-signal",
  "with-doctor": "bg-primary",
  "sent-out": "bg-primary/40",
  checkout: "bg-primary/70",
  done: "bg-[#8fc48a]",
};

/** On phones and tablets the lanes stack; these start open (spec 07 A7). */
const OPEN_FIRST: Lane[] = ["front-desk", "checkout"];

function ageSex(visit: Visit): string {
  const p = visit.patient;
  if (!p) return "";
  const age = patientAgeText(p);
  const sex = p.gender === "male" ? "M" : p.gender === "female" ? "F" : "";
  return [age !== null ? `${age}y` : null, sex || null].filter(Boolean).join(" · ");
}

/** What the card says about time: the booked slot, the recall countdown, or minutes in stage. */
function timeLine(visit: Visit, lane: Lane, now: Date): string | null {
  if (lane === "booked") return visit.start ? formatClinicTime(visit.start) : null;
  if (visit.stage === "sent-out") {
    // Once due, the "Recall now" chip says the rest.
    if (isRecallDue(visit, now)) return visit.recallReason || null;
    const reason = visit.recallReason ? `${visit.recallReason} · ` : "";
    return `${reason}recall in ${recallMinutes(visit, now)} min`;
  }
  const minutes = minutesInStage(visit, now);
  return minutes === null ? null : formatDuration(minutes);
}

function LaneCard({
  visit,
  lane,
  role,
  now,
  actions,
}: {
  visit: Visit;
  lane: Lane;
  role: Role;
  now: Date;
  actions: Actions;
}) {
  const name = visit.patient ? patientDisplayName(visit.patient) : "Unknown patient";
  const initials = visit.token !== null && visit.patient ? tokenInitials(visit.patient) : "";
  const due = isRecallDue(visit, now);
  const time = timeLine(visit, lane, now);
  const meta = [ageSex(visit), time].filter(Boolean).join(" · ");
  return (
    <li
      className={cn(
        "relative space-y-2 rounded-lg border border-border bg-card p-2.5 shadow-card",
        "focus-within:ring-2 focus-within:ring-ring",
        lane === "done" && "opacity-80",
        due && "border-signal bg-[#fdf3dc]",
        visitRecordMissing(visit) && "border-destructive",
      )}
    >
      <div className="flex items-center gap-2 pr-9">
        <PatientAvatar patient={visit.patient} />
        <p className="min-w-0 whitespace-nowrap leading-tight" aria-hidden="true">
          <span className="font-display text-2xl text-foreground">{visit.token ?? "—"}</span>
          {initials && (
            <span className="text-sm font-medium tracking-wide text-muted-foreground">
              {" "}
              · {initials}
            </span>
          )}
        </p>
      </div>
      <div className="min-w-0">
        {visit.patientId ? (
          <Link
            to="/patient/$id"
            params={{ id: visit.patientId }}
            search={visit.stage === "with-doctor" ? { visit: visit.id } : {}}
            className={cn(
              "block text-base font-medium leading-snug text-foreground [overflow-wrap:anywhere]",
              "underline-offset-4 hover:text-primary hover:underline focus-visible:outline-none",
              // The whole card opens the patient; the buttons sit above this layer.
              "after:absolute after:inset-0 after:rounded-lg after:content-['']",
            )}
          >
            <span className="sr-only">
              {visit.token !== null
                ? `Token ${visit.token}${initials ? `, ${initials}` : ""}, `
                : ""}
            </span>
            {name}
          </Link>
        ) : (
          <span className="block text-base font-medium leading-snug [overflow-wrap:anywhere]">
            {name}
          </span>
        )}
        {meta && <p className="text-sm leading-snug text-muted-foreground">{meta}</p>}
      </div>
      {due && <StageChip stage="sent-out" due />}
      {role === "front-desk" && (
        <VisitActions visit={visit} role={role} now={now} actions={actions} layout="card" />
      )}
    </li>
  );
}

function LaneBody({
  visits,
  lane,
  role,
  now,
  actions,
}: {
  visits: Visit[];
  lane: Lane;
  role: Role;
  now: Date;
  actions: Actions;
}) {
  if (visits.length === 0) {
    return <p className="px-1 py-3 text-sm text-muted-foreground">No one</p>;
  }
  return (
    <ul className="space-y-2">
      {visits.map((v) => (
        <LaneCard key={v.id} visit={v} lane={lane} role={role} now={now} actions={actions} />
      ))}
    </ul>
  );
}

/**
 * The front desk's swimlanes (spec 07 A): Booked · Waiting for vitals · Ready for doctor · With
 * doctor · Sent out · Checkout · Done. A view over the day's visits — the same single queue
 * request. ≥ 1280 px all seven fit; 1024–1279 px the strip scrolls sideways with snap; below 1024 px
 * the lanes stack as collapsible sections.
 */
export function QueueLanes({
  visits,
  role,
  now,
  actions,
}: {
  visits: Visit[];
  role: Role;
  now: Date;
  actions: Actions;
}) {
  const id = useId();
  const wide = useMediaQuery("(min-width: 1024px)");
  const lanes = groupByLane(visits, now);
  const [open, setOpen] = useState<Set<Lane>>(() => new Set(OPEN_FIRST));
  const [showDone, setShowDone] = useState(false);
  const toggle = (lane: Lane) =>
    setOpen((s) => {
      const next = new Set(s);
      if (next.has(lane)) next.delete(lane);
      else next.add(lane);
      return next;
    });

  if (wide) {
    return (
      <div
        role="region"
        aria-label="Lanes"
        tabIndex={0}
        className={cn(
          "-mx-1 flex snap-x snap-mandatory gap-2 overflow-x-auto px-1 pb-2",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          "xl:grid xl:grid-cols-7 xl:overflow-visible",
        )}
      >
        {LANES.map((lane) => {
          const list = lanes[lane];
          const headingId = `${id}-${lane}`;
          const collapsed = lane === "done" && !showDone;
          return (
            <section
              key={lane}
              aria-labelledby={headingId}
              className="relative flex w-[200px] shrink-0 snap-start flex-col overflow-hidden rounded-xl border border-border bg-muted/50 xl:w-auto xl:min-w-0"
            >
              <span aria-hidden="true" className={cn("h-1.5 shrink-0", STRIPE[lane])} />
              <h2
                id={headingId}
                className="flex items-baseline justify-between gap-2 px-2.5 pb-2 pt-2.5 text-base font-medium text-foreground"
              >
                <span className="leading-tight">{STAGE_LABELS[lane]}</span>
                <span className="font-display text-2xl leading-none">{list.length}</span>
              </h2>
              <div className="flex-1 px-1.5 pb-1.5">
                {collapsed ? (
                  list.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowDone(true)}
                      aria-expanded={false}
                      className="min-h-11 w-full rounded-lg px-2 text-left text-base text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      Show
                    </button>
                  )
                ) : (
                  <>
                    <LaneBody visits={list} lane={lane} role={role} now={now} actions={actions} />
                    {lane === "done" && list.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setShowDone(false)}
                        aria-expanded={true}
                        className="mt-1 min-h-11 w-full rounded-lg px-2 text-left text-base text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        Hide
                      </button>
                    )}
                  </>
                )}
              </div>
            </section>
          );
        })}
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {LANES.map((lane) => {
        const list = lanes[lane];
        const isOpen = open.has(lane);
        const bodyId = `${id}-${lane}-body`;
        return (
          <section
            key={lane}
            aria-labelledby={`${id}-${lane}`}
            className="overflow-hidden rounded-xl border border-border bg-muted/50"
          >
            <span aria-hidden="true" className={cn("block h-1.5", STRIPE[lane])} />
            <h2 id={`${id}-${lane}`}>
              <button
                type="button"
                aria-expanded={isOpen}
                aria-controls={bodyId}
                onClick={() => toggle(lane)}
                className="flex min-h-12 w-full items-center gap-2 px-3 text-left text-base font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              >
                <ChevronDown
                  aria-hidden="true"
                  className={cn("h-4 w-4 shrink-0 transition-transform", isOpen && "rotate-180")}
                />
                <span className="flex-1">{STAGE_LABELS[lane]}</span>
                <span className="font-display text-2xl leading-none">{list.length}</span>
              </button>
            </h2>
            {isOpen && (
              <div id={bodyId} className="px-2 pb-2">
                <LaneBody visits={list} lane={lane} role={role} now={now} actions={actions} />
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}
