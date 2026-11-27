import { useQuery } from "@tanstack/react-query";

import { useHydrated } from "@/hooks/use-hydrated";
import { sessionQuery } from "@/lib/login";
import { useShell } from "@/lib/shell";

/**
 * Who is signed in, as the screens branch on it: the doctor or the front desk (spec 08 A7).
 * Comes from the session (cached for the session); the server enforces what each role may read
 * and write — this only decides what the screen shows and asks for.
 *
 * In the server render and the hydrating one it is the session the server read from the cookie
 * (spec 12 B3): the same on both sides, so the HTML matches and the header doesn't change after
 * load. Without one (signed out, or a public page) it is null until the session is known, so
 * screens never send the other role's requests first.
 */
export type Role = "doctor" | "front-desk";

export function useRole(): Role | null {
  const hydrated = useHydrated();
  const { data } = useQuery(sessionQuery);
  const { session: serverSession } = useShell();
  const session = hydrated ? data : serverSession;
  if (!session) return null;
  return session.role === "doctor" ? "doctor" : "front-desk";
}
