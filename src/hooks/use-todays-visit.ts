import { useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { useNow } from "@/hooks/use-now";
import { clinicDate } from "@/lib/clinic-time";
import { dayVisitsQuery } from "@/lib/visit-queries";
import { patientVisitToday, toVisits } from "@/lib/visits";

/**
 * The patient's checked-in visit today, from today's queue query (shared with the queue, so
 * opening a patient from it costs no request; refreshed every 15 s while visible).
 */
export function useTodaysVisit(patientId: string, preferId?: string) {
  const now = useNow();
  const queryClient = useQueryClient();
  const query = useQuery(dayVisitsQuery(clinicDate(now), queryClient, true));
  const visit = useMemo(
    () => (query.data ? patientVisitToday(toVisits(query.data), patientId, preferId) : null),
    [query.data, patientId, preferId],
  );
  return { visit, now, isPending: query.isPending };
}
