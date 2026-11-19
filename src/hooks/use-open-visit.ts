import { useNavigate } from "@tanstack/react-router";

import type { Visit } from "@/lib/visits";

/** Opens the patient page for a visit the doctor is seeing; it shows the "Finish visit" bar. */
export function useOpenVisit() {
  const navigate = useNavigate();
  return (visit: Visit) => {
    if (!visit.patientId) return;
    void navigate({
      to: "/patient/$id",
      params: { id: visit.patientId },
      search: { visit: visit.id },
    });
  };
}
