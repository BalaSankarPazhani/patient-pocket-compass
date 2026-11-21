import { useQuery } from "@tanstack/react-query";

import { sessionQuery } from "@/lib/login";

/**
 * Who is signed in, as the screens branch on it: the doctor or the front desk (spec 08 A7).
 * Comes from the session (GET /api/session, cached for the session); the server enforces what
 * each role may read and write — this only decides what the screen shows and asks for.
 *
 * Null until the session is known (and on the server and the hydrating render), so screens never
 * send the other role's requests first.
 */
export type Role = "doctor" | "front-desk";

export function useRole(): Role | null {
  const { data } = useQuery(sessionQuery);
  if (!data) return null;
  return data.role === "doctor" ? "doctor" : "front-desk";
}
