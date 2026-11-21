import { useQuery } from "@tanstack/react-query";
import { BadgeCheck, Loader2, NotebookText, PenLine, Printer } from "lucide-react";

import { SectionError } from "@/components/patient-details/section-state";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { formatClinicTime, parseInstant } from "@/lib/clinic-time";
import { fromBase64 } from "@/lib/finish-visit";
import { visitNoteQuery } from "@/lib/patient-queries";
import { useSignPrescription, visitRecordQuery } from "@/lib/visit-queries";

interface NoteDoc {
  date?: string;
  author?: { display?: string }[];
  content?: { attachment?: { data?: string; contentType?: string } }[];
}

function noteText(doc: NoteDoc): string | null {
  const attachment = doc.content?.find((c) => c.attachment?.data)?.attachment;
  if (!attachment?.data || !attachment.contentType?.startsWith("text/plain")) return null;
  try {
    return fromBase64(attachment.data);
  } catch {
    return null;
  }
}

/** The outpatient note written when today's visit was finished (its DocumentReference). */
export function TodaysNote({ patientId, encounterId }: { patientId: string; encounterId: string }) {
  const query = useQuery(visitNoteQuery(patientId, encounterId));
  const doc = query.data?.[0] as NoteDoc | undefined;
  const text = doc ? noteText(doc) : null;
  const at = parseInstant(doc?.date);
  return (
    <section className="rounded-xl border border-border bg-card p-5 shadow-card sm:p-6">
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="flex items-center gap-2 font-display text-xl text-foreground">
          <NotebookText className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
          Today's note
        </h2>
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {doc && (
            <span className="text-sm text-muted-foreground">
              {doc.author?.[0]?.display ?? "Doctor"}
              {at && <> · {formatClinicTime(at)}</>}
            </span>
          )}
          <Button asChild variant="outline" size="sm" className="h-10">
            <a href={`/visit/${encounterId}/print`} target="_blank" rel="noopener noreferrer">
              <Printer /> Prescription
            </a>
          </Button>
        </span>
      </header>
      {query.error ? (
        <div className="mt-4">
          <SectionError
            title="Couldn't load today's note"
            error={query.error}
            onRetry={() => void query.refetch()}
          />
        </div>
      ) : query.isPending ? (
        <Skeleton className="mt-4 h-20 w-full" />
      ) : text ? (
        <div className="mt-3 whitespace-pre-line text-base leading-relaxed text-foreground">
          {text}
        </div>
      ) : (
        <p className="mt-3 text-base text-muted-foreground">No note was written for this visit.</p>
      )}
      <PrescriptionSignature encounterId={encounterId} />
    </section>
  );
}

/**
 * Whether today's prescription carries the doctor's signature (spec 08 E4): "Signed · RX-…", or
 * why not and **Sign prescription** (a new signature; the old one stays as history).
 */
function PrescriptionSignature({ encounterId }: { encounterId: string }) {
  const slip = useQuery(visitRecordQuery(encounterId));
  const sign = useSignPrescription();
  const signature = slip.data?.signature;
  if (!signature) return null;
  return (
    <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-border pt-3 text-base">
      {signature.state === "signed" ? (
        <p className="flex items-center gap-2 text-foreground">
          <BadgeCheck className="h-5 w-5 text-[#2f6b3a]" aria-hidden="true" />
          Prescription signed {signature.signedAt} ·{" "}
          <span className="font-mono text-sm">{signature.code}</span>
        </p>
      ) : (
        <>
          <p className="text-destructive">
            {signature.state === "changed"
              ? "Prescription changed after signing — re-sign required"
              : "Prescription not signed"}
          </p>
          <Button
            variant="outline"
            size="sm"
            className="h-10"
            disabled={sign.isPending}
            onClick={() => sign.mutate(encounterId)}
          >
            {sign.isPending ? <Loader2 className="animate-spin" /> : <PenLine />} Sign prescription
          </Button>
          {sign.error && <span className="text-sm text-destructive">{sign.error.message}</span>}
        </>
      )}
    </div>
  );
}
