import { useQuery } from "@tanstack/react-query";

import { useHydrated } from "@/hooks/use-hydrated";
import { sessionQuery } from "@/lib/login";

/**
 * Who is signed in, as the screens branch on it: the doctor or the front desk (spec 08 A7).
 * Comes from the session (GET /api/session, cached for the session); the server enforces what
 * each role may read and write — this only decides what the screen shows and asks for.
 *
 * Null until the session is known, so screens never send the other role's requests first; and
 * null on the server and in the hydrating render even when the session is already cached (a lazy
 * route hydrates after the root has fetched it), so that render matches the server's HTML.
 */
export type Role = "doctor" | "front-desk";

export function useRole(): Role | null {
  const hydrated = useHydrated();
  const { data } = useQuery(sessionQuery);
  if (!hydrated || !data) return null;
  return data.role === "doctor" ? "doctor" : "front-desk";
}
