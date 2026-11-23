import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, createFileRoute, useRouter } from "@tanstack/react-router";
import { AlertCircle } from "lucide-react";

import { SignInForm } from "@/components/login/sign-in-form";
import { Skeleton } from "@/components/ui/skeleton";
import { SESSION_KEY, loginInfoQuery, safeNext, type SessionInfo } from "@/lib/login";
import { SESSION_TTL_SECONDS } from "@/lib/session";

interface LoginSearch {
  next?: string | undefined;
}

export const Route = createFileRoute("/login")({
  validateSearch: (search: Record<string, unknown>): LoginSearch =>
    typeof search["next"] === "string" ? { next: search["next"] } : {},
  head: () => ({
    meta: [
      { title: "Sign in · Phoenix" },
      { name: "description", content: "Sign in to the clinic's records." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: LoginPage,
});

/**
 * Sign in (spec 08b): one standard form, username and password; the account decides the role.
 * Nothing but the clinic's name and letterhead line is shown before signing in; with
 * DEMO_SHOW_PASSWORDS=true a small box lists the demo accounts, so judges can try both roles.
 */
function LoginPage() {
  const { next } = Route.useSearch();
  const router = useRouter();
  const queryClient = useQueryClient();
  const info = useQuery(loginInfoQuery);
  const clinic = info.data?.clinic ?? null;

  const onSignedIn = (signed: SessionInfo) => {
    const session: SessionInfo = {
      ...signed,
      exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS,
    };
    // A fresh start: nothing cached from before signing in, and the session known at once.
    queryClient.clear();
    queryClient.setQueryData(SESSION_KEY, session);
    router.history.push(safeNext(next));
  };

  useEffect(() => {
    document.title = clinic ? `Sign in · ${clinic.name}` : "Sign in · Phoenix";
  }, [clinic]);

  return (
    <div className="min-h-screen bg-background">
      <header className="bg-primary text-primary-foreground">
        <div className="mx-auto max-w-md px-4 py-6 sm:px-6 sm:py-8">
          {info.isPending ? (
            <Skeleton className="h-9 w-64 bg-white/20" />
          ) : (
            <>
              <h1 className="font-display text-3xl leading-tight sm:text-4xl">
                {clinic?.name ?? "Phoenix"}
              </h1>
              {clinic && (clinic.tagline || clinic.city) && (
                <p className="mt-1 text-base text-[#F3E3CF]">
                  {[clinic.tagline, clinic.city].filter(Boolean).join(" · ")}
                </p>
              )}
            </>
          )}
        </div>
      </header>

      <main className="mx-auto max-w-md px-4 py-8 sm:px-6 sm:py-10">
        {info.error ? (
          <Notice>Couldn't reach the server. Check your connection and reload.</Notice>
        ) : info.isPending ? (
          <Skeleton className="h-80 w-full" aria-busy="true" />
        ) : !info.data.configured ? (
          <Notice>Sign-in is not configured on this server — ask the administrator.</Notice>
        ) : (
          <>
            {info.data.demoAccounts && (
              <p
                role="note"
                className="mb-6 rounded-xl border border-signal bg-secondary px-4 py-3 text-base text-secondary-foreground"
              >
                Demo clinic — passwords are shown so judges can try both roles. A real clinic sets
                its own.
              </p>
            )}
            <SignInForm demoAccounts={info.data.demoAccounts} onSignedIn={onSignedIn} />
            {info.data.demoAccounts && (
              <p className="mt-4 text-base">
                <Link
                  to="/tour"
                  className="font-medium text-primary underline-offset-2 hover:underline"
                >
                  New here? Take the 10-minute tour →
                </Link>
              </p>
            )}
          </>
        )}
      </main>
    </div>
  );
}

function Notice({ children }: { children: string }) {
  return (
    <p
      role="alert"
      className="flex items-start gap-3 rounded-xl border border-border bg-card p-5 text-base text-foreground shadow-card"
    >
      <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-destructive" aria-hidden="true" />
      {children}
    </p>
  );
}
