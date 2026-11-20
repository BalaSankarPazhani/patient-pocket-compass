import { ClipboardCheck } from "lucide-react";

import { revealSource, sourceAnchor } from "@/components/patient-details/reveal";
import { Skeleton } from "@/components/ui/skeleton";
import { useReminders } from "@/hooks/use-reminders";
import type { ReminderSource } from "@/lib/reminders";

const KIND_LABEL: Record<ReminderSource["kind"], string> = {
  condition: "Condition",
  medication: "Medication",
  lab: "Lab",
  vital: "Vital",
  smoking: "Observation",
};

function SourceLinks({ sources }: { sources: ReminderSource[] }) {
  return (
    <p className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-sm">
      {sources.map((s) => {
        const anchor = sourceAnchor(s.kind, s.id);
        return (
          <a
            key={anchor}
            href={`#${anchor}`}
            onClick={(e) => {
              e.preventDefault();
              revealSource(anchor);
            }}
            className="inline-flex min-h-8 items-center text-secondary-foreground underline decoration-secondary-foreground/40 underline-offset-4 hover:decoration-secondary-foreground"
          >
            <span className="mr-1 text-xs uppercase tracking-wider opacity-80">
              {KIND_LABEL[s.kind]}
            </span>
            {s.label}
          </a>
        );
      })}
    </p>
  );
}

/**
 * "Check during this visit": deterministic rule-based reminders over the data already on the
 * page (no extra request), labelled as illustrative. Each links to its source records.
 */
export function RemindersPanel({ patientId, now }: { patientId: string; now: Date }) {
  const { reminders, failed } = useReminders(patientId, now);

  const cards = reminders?.filter((r) => !r.quiet) ?? [];
  const quiet = reminders?.filter((r) => r.quiet) ?? [];

  return (
    <section
      aria-labelledby="check-during-visit"
      className="rounded-xl border border-signal/70 bg-secondary p-5 text-secondary-foreground shadow-card"
    >
      <header className="flex items-start gap-3">
        <ClipboardCheck className="mt-1 h-5 w-5 shrink-0" aria-hidden="true" />
        <div>
          <h2 id="check-during-visit" className="font-display text-xl text-foreground">
            Check during this visit
          </h2>
          <p className="text-sm">Rule-based reminders · verify before acting</p>
        </div>
      </header>

      {failed.length > 0 ? (
        <p className="mt-4 text-base text-destructive">
          Couldn't check: the {failed.join(", ")} didn't load. Reload the page to try again.
        </p>
      ) : !reminders ? (
        <div className="mt-4 space-y-3" aria-busy="true">
          <Skeleton className="h-12 w-full bg-signal/30" />
          <Skeleton className="h-12 w-full bg-signal/30" />
        </div>
      ) : reminders.length === 0 ? (
        <p className="mt-4 text-base text-foreground">Nothing flagged</p>
      ) : (
        <ol className="mt-4 space-y-3">
          {cards.map((r) => (
            <li key={r.id} className="rounded-lg border border-signal/60 bg-card/80 px-4 py-3">
              <p className="text-base font-semibold text-foreground">{r.title}</p>
              <p className="mt-0.5 text-base text-foreground">{r.why}</p>
              <SourceLinks sources={r.sources} />
            </li>
          ))}
          {quiet.map((r) => (
            <li key={r.id} className="px-1 text-sm">
              <span className="font-medium text-foreground">{r.title}:</span> {r.why}
              <SourceLinks sources={r.sources} />
            </li>
          ))}
        </ol>
      )}

      <p className="mt-4 border-t border-signal/50 pt-3 text-xs">
        Illustrative rules written for the Phoenix demo, not clinical guidance.
      </p>
    </section>
  );
}
