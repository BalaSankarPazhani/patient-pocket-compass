import { useQuery } from "@tanstack/react-query";
import { Printer } from "lucide-react";

import { Button } from "@/components/ui/button";
import { formatFhirDate } from "@/lib/clinical";
import { latestPrescriptionQuery } from "@/lib/patient-queries";

/**
 * The front desk's "Print latest prescription" (spec 10b): opens the slip of the patient's newest
 * finished visit at this clinic on the print page, which records the print (AuditEvent) and labels
 * every print after the first a reprint. Older slips stay with the doctor. Nothing shows until the
 * search answers, nor when the patient has no finished visit here.
 */
export function LatestPrescriptionButton({ patientId }: { patientId: string }) {
  const query = useQuery(latestPrescriptionQuery(patientId));
  const rx = query.data;
  if (!rx) return null;
  const day = rx.date ? formatFhirDate(rx.date) : null;
  return (
    <Button asChild variant="outline" className="h-11 px-4 text-base">
      <a
        href={`/visit/${encodeURIComponent(rx.encounterId)}/print`}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={day ? `Print latest prescription, visit of ${day}` : undefined}
      >
        <Printer /> Print latest prescription
        {day && <span className="hidden text-muted-foreground sm:inline">· {day}</span>}
      </a>
    </Button>
  );
}
