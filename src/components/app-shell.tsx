import { useEffect, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation } from "@tanstack/react-router";
import {
  BarChart3,
  CalendarDays,
  CircleHelp,
  ClipboardList,
  LogOut,
  Menu,
  MonitorUp,
  Settings,
  Users,
  type LucideIcon,
} from "lucide-react";

import {
  acknowledgeCounterNotice,
  clearCounter,
  counterNoticeSeen,
  openCounterWindow,
  setCounterClinic,
  useCounterConnected,
  useCounterSupported,
} from "@/hooks/use-counter";
import { ShowMe } from "@/components/help/show-me";
import { useHydrated } from "@/hooks/use-hydrated";
import { useRole, type Role } from "@/hooks/use-role";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { counterClinic } from "@/lib/counter";
import { clinicNowFrom, formatClinicTime } from "@/lib/clinic-time";
import { sessionQuery, signOut } from "@/lib/login";
import { useShell } from "@/lib/shell";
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
const focusRing = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F3E3CF]";

export type Section = "queue" | "patients" | "appointments" | "practice" | "settings" | "help";

type Destination = {
  value: Section;
  label: string;
  icon: LucideIcon;
  to: "/" | "/patients" | "/appointments" | "/practice" | "/settings" | "/help";
  doctorOnly?: boolean;
};

const QUEUE: Destination = { value: "queue", label: "Queue", icon: ClipboardList, to: "/" };
const PATIENTS: Destination = {
  value: "patients",
  label: "Patients",
  icon: Users,
  to: "/patients",
};
const APPOINTMENTS: Destination = {
  value: "appointments",
  label: "Appointments",
  icon: CalendarDays,
  to: "/appointments",
};
// The practice dashboard is the doctor's (spec 09 C); the route sends the desk to the queue.
const PRACTICE: Destination = {
  value: "practice",
  label: "Practice",
  icon: BarChart3,
  to: "/practice",
  doctorOnly: true,
};
// Settings belong to the doctor (spec 08 B4); the proxy refuses the desk's saves.
const SETTINGS: Destination = {
  value: "settings",
  label: "Settings",
  icon: Settings,
  to: "/settings",
  doctorOnly: true,
};

/**
 * The menu bar in order (spec 09c A): Queue · Patients · Appointments · Practice · Counter
 * screen · Settings · Help (10a). "counter" opens the counter window instead of navigating.
 */
// The help (spec 10a B): both roles, at the end.
const HELP: Destination = { value: "help", label: "Help", icon: CircleHelp, to: "/help" };

const MENU: (Destination | "counter")[] = [
  QUEUE,
  PATIENTS,
  APPOINTMENTS,
  PRACTICE,
  "counter",
  SETTINGS,
  HELP,
];

function menuFor(role: Role | null, counter: boolean): (Destination | "counter")[] {
  return MENU.filter((item) =>
    item === "counter" ? counter : !item.doctorOnly || role === "doctor",
  );
}

/** The nav section a path belongs to. A patient page belongs to where it was opened from. */
function sectionFor(pathname: string, from: unknown): Section {
  if (pathname.startsWith("/patients")) return "patients";
  if (pathname.startsWith("/appointments")) return "appointments";
  if (pathname.startsWith("/practice")) return "practice";
  if (pathname.startsWith("/settings")) return "settings";
  if (pathname.startsWith("/help")) return "help";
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
 * "Clinic clock · 11:32 am · demo" (spec 12 0.1): only when the session runs on the demo clinic
 * clock (DEMO_CLOCK_START), so a judge can tell the clinic's time from their own.
 */
function DemoClock() {
  const { data: session } = useQuery(sessionQuery);
  // From the session's own anchor, so the server's HTML already shows the clinic time.
  const [real, setReal] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setReal(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, []);
  if (!session?.clock) return null;
  const now = clinicNowFrom(session.clock, new Date(real));
  return (
    <span
      className="inline-flex min-h-7 items-center rounded-full border border-white/25 px-2.5 text-xs text-[#F3E3CF]"
      title="A demo clock: every session starts at the same clinic morning"
    >
      {/* One inline run: in the inline-flex badge, loose text would lose its edge spaces. */}
      <span>
        Clinic clock · <span suppressHydrationWarning>{formatClinicTime(now)}</span> · demo
      </span>
    </span>
  );
}

/** Sends the clinic's name to the counter window once the clinic's records are loaded. */
function useCounterClinic() {
  const { letterhead } = useClinicProfile();
  const clinic = letterhead.name ? JSON.stringify(counterClinic(letterhead)) : null;
  useEffect(() => {
    if (clinic) setCounterClinic(JSON.parse(clinic));
  }, [clinic]);
}

/** While a counter window answers: "Counter screen connected" with Clear (spec 07 B3). */
function CounterConnected() {
  const connected = useCounterConnected();
  if (!connected) return null;
  return (
    <span className="inline-flex min-h-9 items-center gap-2 rounded-full bg-black/20 py-1 pl-3 pr-1 text-sm text-[#F3E3CF]">
      <span aria-hidden="true" className="h-2 w-2 rounded-full bg-signal" />
      <span role="status">Counter screen connected</span>
      <button
        type="button"
        onClick={() => clearCounter()}
        className={cn(
          "min-h-9 rounded-full px-3 text-sm font-medium text-primary-foreground hover:bg-white/10",
          focusRing,
        )}
      >
        Clear
      </button>
    </span>
  );
}

const COUNTER_LABEL = "Counter screen";
const COUNTER_TITLE = "Open the counter screen (for a second monitor)";

/**
 * Opening the counter screen: the first time on a device, a notice says where it belongs (on
 * the desk, facing the patient being served, never in a waiting room) before the window opens.
 */
function useOpenCounter(): [() => void, ReactNode] {
  const [noticeOpen, setNoticeOpen] = useState(false);
  const open = () => (counterNoticeSeen() ? openCounterWindow() : setNoticeOpen(true));
  const notice = (
    <AlertDialog open={noticeOpen} onOpenChange={setNoticeOpen}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Counter screen</AlertDialogTitle>
          <AlertDialogDescription>
            Place this screen on the desk, facing the patient you&rsquo;re serving &mdash; not in
            the waiting room. It shows one patient&rsquo;s details.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className="h-11">Cancel</AlertDialogCancel>
          <AlertDialogAction
            className="h-11"
            onClick={() => {
              acknowledgeCounterNotice();
              openCounterWindow();
            }}
          >
            Open counter screen
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
  return [open, notice];
}

type MenuProps = {
  items: (Destination | "counter")[];
  section: Section;
  onCounter: () => void;
};

/** The bar's items, icon + label, from 1024 px up. */
function MenuBar({ items, section, onCounter }: MenuProps) {
  return (
    <nav aria-label="Main" className="-ml-3 hidden w-full pb-1 lg:block">
      <ul className="flex items-center gap-0.5">
        {items.map((item) => (
          <li key={item === "counter" ? "counter" : item.value}>
            {item === "counter" ? (
              <button
                type="button"
                onClick={onCounter}
                title={COUNTER_TITLE}
                className={cn(
                  navItem,
                  "font-medium text-primary-foreground hover:bg-white/10",
                  focusRing,
                )}
              >
                <MonitorUp className="h-4 w-4" aria-hidden="true" />
                {COUNTER_LABEL}
              </button>
            ) : (
              <Link
                to={item.to}
                aria-current={section === item.value ? "page" : undefined}
                className={cn(
                  navItem,
                  "font-medium",
                  focusRing,
                  section === item.value
                    ? "bg-background text-primary"
                    : "text-primary-foreground hover:bg-white/10",
                )}
              >
                <item.icon className="h-4 w-4" aria-hidden="true" />
                {item.label}
              </Link>
            )}
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** Below 1024 px: the same items, labelled, behind a Menu button. */
function MenuButton({ items, section, onCounter }: MenuProps) {
  return (
    <nav aria-label="Main" className="ml-auto lg:hidden">
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger
          className={cn(
            navItem,
            "bg-black/20 font-medium text-primary-foreground hover:bg-white/10",
            focusRing,
          )}
        >
          <Menu className="h-5 w-5" aria-hidden="true" />
          Menu
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-56">
          {items.map((item) =>
            item === "counter" ? (
              <DropdownMenuItem
                key="counter"
                onSelect={onCounter}
                className="min-h-11 gap-3 text-base"
              >
                <MonitorUp className="h-4 w-4" aria-hidden="true" />
                {COUNTER_LABEL}
              </DropdownMenuItem>
            ) : (
              <DropdownMenuItem
                key={item.value}
                asChild
                className={cn(
                  "min-h-11 gap-3 text-base",
                  section === item.value && "bg-secondary font-medium text-primary",
                )}
              >
                <Link to={item.to} aria-current={section === item.value ? "page" : undefined}>
                  <item.icon className="h-4 w-4" aria-hidden="true" />
                  {item.label}
                </Link>
              </DropdownMenuItem>
            ),
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </nav>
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
  const hydrated = useHydrated();
  const role = useRole();
  // The session and clinic line the server read (spec 12 B3): the header renders whole at once.
  const shell = useShell();
  const signedIn = hydrated || Boolean(shell.session);
  const counter = useCounterSupported();
  useCounterClinic();
  const { letterhead } = useClinicProfile();
  const name = letterhead.name || shell.clinic?.name || "";
  const shortName = letterhead.shortName || shell.clinic?.shortName || name;
  const city = letterhead.city || shell.clinic?.city || "";
  const items = menuFor(role, counter);
  const [openCounter, counterNotice] = useOpenCounter();

  // head() runs at SSR without the clinic's records; the name replaces "Phoenix" once loaded.
  // React rewrites <title> only when the route's own title string changes.
  useEffect(() => {
    if (title && name) document.title = `${title} · ${name}`;
  }, [title, name]);

  return (
    <div className="min-h-screen bg-background">
      <header className="bg-primary text-primary-foreground">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2 sm:px-6">
          <div className="flex min-w-0 flex-col gap-x-4 sm:flex-row sm:flex-wrap sm:items-center">
            <Link
              to="/"
              activeOptions={{ exact: true, includeSearch: false }}
              className={cn("flex min-h-11 w-fit items-center gap-2.5 rounded-md", focusRing)}
            >
              <KolamMark className="h-[34px] w-[34px] shrink-0" />
              <span className="font-display text-2xl leading-none">Phoenix</span>
            </Link>
            <span className="min-h-5 text-sm text-[#F3E3CF]">
              {name && (
                <>
                  <span className="hidden sm:inline">{name}</span>
                  <span className="sm:hidden">{shortName}</span>
                  {city && <> · {city}</>}
                </>
              )}
            </span>
          </div>
          <MenuButton items={items} section={section} onCounter={openCounter} />

          <div className="ml-auto flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
            <CounterConnected />
            {signedIn && <ShowMe />}
            {signedIn && <DemoClock />}
            {signedIn && <SignedIn />}
          </div>
          <MenuBar items={items} section={section} onCounter={openCounter} />
        </div>
      </header>
      {counterNotice}
      <KolamStrip />
      {children}
    </div>
  );
}
