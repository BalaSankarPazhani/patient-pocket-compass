import { useEffect, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation } from "@tanstack/react-router";
import { LogOut, MonitorUp, Settings } from "lucide-react";

import {
  clearCounter,
  openCounterWindow,
  setCounterClinic,
  useCounterConnected,
  useCounterSupported,
} from "@/hooks/use-counter";
import { useRole } from "@/hooks/use-role";
import { counterClinic } from "@/lib/counter";
import { sessionQuery, signOut } from "@/lib/login";
import { useClinicProfile } from "@/lib/visit-queries";
import { cn } from "@/lib/utils";

/** The kolam mark without its background square, for use on the maroon bar. */
function KolamMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 96 96" className={className} aria-hidden="true" focusable="false">
      <g fill="none" stroke="#FBF5EA" strokeWidth="5" strokeLinecap="round">
        <path d="M48 14 C66 14 66 38 48 38 C30 38 30 14 48 14 Z" />
        <path d="M82 48 C82 66 58 66 58 48 C58 30 82 30 82 48 Z" />
        <path d="M48 82 C30 82 30 58 48 58 C66 58 66 82 48 82 Z" />
        <path d="M14 48 C14 30 38 30 38 48 C38 66 14 66 14 48 Z" />
      </g>
      <circle cx="48" cy="48" r="7" fill="#E9B44C" />
    </svg>
  );
}

function KolamStrip() {
  return (
    <svg className="block h-[22px] w-full bg-background" aria-hidden="true" focusable="false">
      <defs>
        <pattern id="phoenix-kolam-strip" width="28" height="22" patternUnits="userSpaceOnUse">
          <rect
            x="6"
            y="3"
            width="16"
            height="16"
            rx="5"
            transform="rotate(45 14 11)"
            fill="none"
            stroke="var(--primary)"
            strokeOpacity="0.55"
            strokeWidth="1.3"
          />
          <circle cx="14" cy="11" r="1.8" fill="var(--primary)" />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill="url(#phoenix-kolam-strip)" />
    </svg>
  );
}

const navItem = "inline-flex min-h-11 items-center gap-2 rounded-full px-3 text-base";

export type Section = "queue" | "patients" | "appointments" | "practice" | "settings";

const SECTIONS: {
  value: Section;
  label: string;
  to: "/" | "/patients" | "/appointments" | "/practice";
  doctorOnly?: boolean;
}[] = [
  { value: "queue", label: "Queue", to: "/" },
  { value: "patients", label: "Patients", to: "/patients" },
  { value: "appointments", label: "Appointments", to: "/appointments" },
  // The practice dashboard is the doctor's (spec 09 C); the route sends the desk to the queue.
  { value: "practice", label: "Practice", to: "/practice", doctorOnly: true },
];

/** The nav section a path belongs to. A patient page belongs to where it was opened from. */
function sectionFor(pathname: string, from: unknown): Section {
  if (pathname.startsWith("/patients")) return "patients";
  if (pathname.startsWith("/appointments")) return "appointments";
  if (pathname.startsWith("/practice")) return "practice";
  if (pathname.startsWith("/settings")) return "settings";
  if (pathname.startsWith("/patient/") && (from === "patients" || from === "appointments")) {
    return from;
  }
  return "queue";
}

/** Who is signed in, and Sign out (spec 08 A7; replaces the role switcher, D-011). */
function SignedIn() {
  const { data: session } = useQuery(sessionQuery);
  const queryClient = useQueryClient();
  const [leaving, setLeaving] = useState(false);
  if (!session) return null;
  const out = async () => {
    setLeaving(true);
    clearCounter();
    await signOut();
    // Nothing of this session stays in memory: a full load of the login page.
    queryClient.clear();
    window.location.assign("/login");
  };
  return (
    <div className="flex items-center gap-1 rounded-full bg-black/20 py-1 pl-4 pr-1">
      <span className="text-base text-[#F3E3CF]">
        <span className="sr-only">Signed in as </span>
        {session.name}
      </span>
      <button
        type="button"
        onClick={() => void out()}
        disabled={leaving}
        className="inline-flex min-h-11 items-center gap-2 rounded-full px-3 text-base font-medium text-primary-foreground hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F3E3CF] disabled:opacity-60"
      >
        <LogOut className="h-4 w-4" aria-hidden="true" />
        Sign out
      </button>
    </div>
  );
}

/**
 * "Open counter screen" (spec 07 B3) and, while a counter window answers, a "Counter screen
 * connected" chip with Clear. Hidden where BroadcastChannel is missing (overlay only).
 */
function CounterControls() {
  const supported = useCounterSupported();
  const connected = useCounterConnected();
  const { letterhead } = useClinicProfile();
  const clinic = letterhead.name ? JSON.stringify(counterClinic(letterhead)) : null;
  useEffect(() => {
    if (clinic) setCounterClinic(JSON.parse(clinic));
  }, [clinic]);
  if (!supported) return null;
  return (
    <div className="flex items-center gap-1">
      {connected && (
        <span className="inline-flex min-h-9 items-center gap-2 rounded-full bg-black/20 py-1 pl-3 pr-1 text-sm text-[#F3E3CF]">
          <span aria-hidden="true" className="h-2 w-2 rounded-full bg-signal" />
          <span role="status">Counter screen connected</span>
          <button
            type="button"
            onClick={() => clearCounter()}
            className="min-h-9 rounded-full px-3 text-sm font-medium text-primary-foreground hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F3E3CF]"
          >
            Clear
          </button>
        </span>
      )}
      <button
        type="button"
        onClick={openCounterWindow}
        aria-label="Open counter screen"
        title="Open counter screen (for a second monitor)"
        className="inline-flex h-11 w-11 items-center justify-center rounded-full text-primary-foreground hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F3E3CF]"
      >
        <MonitorUp className="h-5 w-5" aria-hidden="true" />
      </button>
    </div>
  );
}

/**
 * Clinic top bar and kolam strip around every screen. Children render below the strip. The
 * clinic is called by its Organization name (spec 07 D3); `title` makes the tab "Queue · <name>".
 */
export function AppShell({ children, title }: { children: ReactNode; title?: string }) {
  const section = useLocation({
    select: (l) => sectionFor(l.pathname, (l.search as Record<string, unknown>)["from"]),
  });
  const role = useRole();
  const { letterhead } = useClinicProfile();
  const name = letterhead.name;
  const shortName = letterhead.shortName || name;

  // head() runs at SSR without the clinic's records; the name replaces "Phoenix" once loaded.
  // React rewrites <title> only when the route's own title string changes.
  useEffect(() => {
    if (title && name) document.title = `${title} · ${name}`;
  }, [title, name]);

  return (
    <div className="min-h-screen bg-background">
      <header className="bg-primary text-primary-foreground">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-1 px-4 py-2 sm:px-6">
          <div className="flex flex-wrap items-center gap-x-4">
            <Link
              to="/"
              activeOptions={{ exact: true, includeSearch: false }}
              className="flex min-h-11 items-center gap-2.5 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F3E3CF]"
            >
              <KolamMark className="h-[34px] w-[34px] shrink-0" />
              <span className="font-display text-2xl leading-none">Phoenix</span>
            </Link>
            <span className="min-h-5 text-sm text-[#F3E3CF]">
              {name && (
                <>
                  <span className="hidden sm:inline">{name}</span>
                  <span className="sm:hidden">{shortName}</span>
                  {letterhead.city && <> · {letterhead.city}</>}
                </>
              )}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 lg:ml-auto">
            <nav aria-label="Main">
              <ul className="flex flex-wrap items-center gap-1">
                {SECTIONS.filter((item) => !item.doctorOnly || role === "doctor").map((item) => (
                  <li key={item.value}>
                    <Link
                      to={item.to}
                      aria-current={section === item.value ? "page" : undefined}
                      className={cn(
                        navItem,
                        "font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F3E3CF]",
                        section === item.value
                          ? "bg-background text-primary"
                          : "text-primary-foreground hover:bg-white/10",
                      )}
                    >
                      {item.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
            <CounterControls />
            <SignedIn />
            {/* Settings belong to the doctor (spec 08 B4); the proxy refuses the desk's saves. */}
            {role === "doctor" && (
              <Link
                to="/settings"
                aria-label="Settings"
                title="Settings"
                aria-current={section === "settings" ? "page" : undefined}
                className={cn(
                  "inline-flex h-11 w-11 items-center justify-center rounded-full",
                  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F3E3CF]",
                  section === "settings"
                    ? "bg-background text-primary"
                    : "text-primary-foreground hover:bg-white/10",
                )}
              >
                <Settings className="h-5 w-5" aria-hidden="true" />
              </Link>
            )}
          </div>
        </div>
      </header>
      <KolamStrip />
      {children}
    </div>
  );
}
