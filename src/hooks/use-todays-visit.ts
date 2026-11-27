import { useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { useNow } from "@/hooks/use-now";
import { clinicDate } from "@/lib/clinic-time";
import { patientDayVisitsQuery } from "@/lib/visit-queries";
import { patientVisitToday, toVisits } from "@/lib/visits";

/**
 * The patient's checked-in visit today, from today's queue query (shared with the queue, so
 * opening a patient from it costs no request). Refreshed every 15 s only while the visit is in a
 * stage the other role will move, and when the tab regains focus (spec 12 B1).
 */
export function useTodaysVisit(patientId: string, preferId?: string) {
  const now = useNow();
  const queryClient = useQueryClient();
  const query = useQuery(
    patientDayVisitsQuery(clinicDate(now), queryClient, (data) =>
      patientVisitToday(toVisits(data), patientId, preferId),
    ),
  );
  const visit = useMemo(
    () => (query.data ? patientVisitToday(toVisits(query.data), patientId, preferId) : null),
    [query.data, patientId, preferId],
  );
  return { visit, now, isPending: query.isPending };
}
