import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useLocation,
  useRouter,
  HeadContent,
  Scripts,
  type ErrorComponentProps,
} from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";

import appCss from "../styles.css?url";
import { reportLovableError } from "../lib/lovable-error-reporting";
import { AppShell } from "@/components/app-shell";
import { setClinicClock } from "@/lib/clinic-time";
import { SESSION_KEY, SessionError, isPublicPath, sessionQuery } from "@/lib/login";
import { ShellContext, getShell } from "@/lib/shell";
import { Toaster } from "@/components/ui/sonner";

function NotFoundComponent() {
  return (
    <AppShell>
      <main className="mx-auto flex max-w-6xl justify-center px-4 py-16 sm:px-6">
        <div className="max-w-md text-center">
          <h1 className="font-display text-7xl text-foreground">404</h1>
          <h2 className="mt-4 text-xl font-semibold text-foreground">Page not found</h2>
          <p className="mt-2 text-sm text-muted-foreground">
            The page you're looking for doesn't exist or has been moved.
          </p>
          <div className="mt-6">
            <Link
              to="/"
              className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
            >
              Go home
            </Link>
          </div>
        </div>
      </main>
    </AppShell>
  );
}

function ErrorComponent({ error, reset }: ErrorComponentProps) {
  console.error(error);
  const router = useRouter();
  useEffect(() => {
    reportLovableError(error, { boundary: "tanstack_root_error_component" });
  }, [error]);

  return (
    <AppShell>
      <main className="mx-auto flex max-w-6xl justify-center px-4 py-16 sm:px-6">
        <div className="max-w-md text-center">
          <h1 className="font-display text-3xl text-foreground">This page didn't load</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Something went wrong on our end. You can try refreshing or head back home.
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-2">
            <button
              onClick={() => {
                router.invalidate();
                reset();
              }}
              className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
            >
              Try again
            </button>
            <a
              href="/"
              className="inline-flex items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
            >
              Go home
            </a>
          </div>
        </div>
      </main>
    </AppShell>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    // Replace these placeholders with the app's name and description when first building the app.
    // Each content route, / included, must still set its own head(). Never add og:image or
    // twitter:image here: every page without its own would inherit the root's preview image.
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "Phoenix · Swasthya Clinic" },
      {
        name: "description",
        content: "Clinic EHR for Swasthya Clinic, Pondicherry — built on FHIR R4.",
      },
      { property: "og:title", content: "Phoenix · Swasthya Clinic" },
      {
        property: "og:description",
        content: "Clinic EHR for Swasthya Clinic, Pondicherry — built on FHIR R4.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [
      {
        rel: "stylesheet",
        href: appCss,
      },
      { rel: "icon", href: "/favicon.svg", type: "image/svg+xml" },
      { rel: "icon", href: "/favicon.ico", type: "image/x-icon" },
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=DM+Serif+Display&family=IBM+Plex+Mono:wght@400;500&family=Mukta+Malar:wght@400;500;600;700&display=swap",
      },
    ],
  }),
  // The session and the clinic's name, read on the server once per full page load (spec 12 B3).
  loader: () => getShell(),
  staleTime: Infinity,
  shouldReload: false,
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

/**
 * Sends anyone not signed in to /login?next=… (spec 08 A7). The page renders at once and its
 * role-free requests start alongside the session check; the proxy refuses them (401) without a
 * session anyway. /login, /tour, /counter and /verify are public.
 */
function SessionGate() {
  const pathname = useLocation({ select: (l) => l.pathname });
  const href = useLocation({ select: (l) => l.href });
  const isPublic = isPublicPath(pathname);
  const session = useQuery({ ...sessionQuery, enabled: !isPublic });
  const signedOut = !isPublic && (session.data === null || session.error instanceof SessionError);
  useEffect(() => {
    if (signedOut) window.location.replace(`/login?next=${encodeURIComponent(href)}`);
  }, [signedOut, href]);
  return null;
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  const shell = Route.useLoaderData();
  // The session the server read from the cookie seeds the session query before the first render,
  // on the server and in the browser alike: the header renders whole, and there is no
  // GET /api/session on a signed-in page load (spec 12 B3).
  useState(() => {
    if (shell.session && queryClient.getQueryData(SESSION_KEY) === undefined) {
      queryClient.setQueryData(SESSION_KEY, shell.session);
    }
  });
  // The browser's clinic clock starts after hydration, so the first render matches the server's.
  useEffect(() => {
    if (shell.session) setClinicClock(shell.session.clock);
  }, [shell.session]);

  return (
    <QueryClientProvider client={queryClient}>
      <ShellContext.Provider value={shell}>
        <SessionGate />
        {/* Required: nested routes render here. Removing <Outlet /> breaks all child routes. */}
        <Outlet />
        <Toaster position="bottom-right" />
      </ShellContext.Provider>
    </QueryClientProvider>
  );
}
