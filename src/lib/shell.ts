/**
 * What the app shell knows before the browser has fetched anything (spec 12 B3): the session
 * (from the signed cookie) and the clinic's name line. Read once per full page load on the server
 * by the root route's loader, so the server's HTML and the hydrating render show the same header
 * — no menu items or name popping in after load. Client navigations never reload it.
 */
import { createContext, useContext } from "react";
import { createServerFn } from "@tanstack/react-start";

import type { LoginInfo, SessionInfo } from "./login";

export interface ShellInfo {
  /** The session as GET /api/session would answer it; null when not signed in. */
  session: SessionInfo | null;
  clinic: LoginInfo["clinic"];
}

export const getShell = createServerFn({ method: "GET" }).handler(async (): Promise<ShellInfo> => {
  const { readShell } = await import("./shell-server");
  return readShell();
});

export const EMPTY_SHELL: ShellInfo = { session: null, clinic: null };

/** The server's view of the shell, the same in the server render and the hydrating one. */
export const ShellContext = createContext<ShellInfo>(EMPTY_SHELL);
export const useShell = () => useContext(ShellContext);
