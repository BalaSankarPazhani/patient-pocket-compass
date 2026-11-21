import { useEffect, useId, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useRouter } from "@tanstack/react-router";
import { AlertCircle, Loader2, LogIn } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import {
  SESSION_KEY,
  SessionError,
  loginInfoQuery,
  safeNext,
  signIn,
  type SessionInfo,
} from "@/lib/login";
import { ROLE_PEOPLE, SESSION_TTL_SECONDS, type SessionRole } from "@/lib/session";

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
 * Sign in (spec 08 A1): one card per person. Nothing but the clinic's name and letterhead line is
 * shown before signing in; with DEMO_SHOW_PASSWORDS=true each card shows its password, so judges
 * can try both roles.
 */
function LoginPage() {
  const { next } = Route.useSearch();
  const info = useQuery(loginInfoQuery);
  const clinic = info.data?.clinic ?? null;

  useEffect(() => {
    document.title = clinic ? `Sign in · ${clinic.name}` : "Sign in · Phoenix";
  }, [clinic]);

  return (
    <div className="min-h-screen bg-background">
      <header className="bg-primary text-primary-foreground">
        <div className="mx-auto max-w-4xl px-4 py-6 sm:px-6 sm:py-8">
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

      <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6 sm:py-10">
        {info.error ? (
          <Notice>Couldn't reach the server. Check your connection and reload.</Notice>
        ) : info.isPending ? (
          <div className="grid gap-5 sm:grid-cols-2" aria-busy="true">
            <Skeleton className="h-64 w-full" />
            <Skeleton className="h-64 w-full" />
          </div>
        ) : !info.data.configured ? (
          <Notice>Sign-in is not configured on this server — ask the administrator.</Notice>
        ) : (
          <>
            {info.data.demoPasswords && (
              <p
                role="note"
                className="mb-6 rounded-xl border border-signal bg-secondary px-4 py-3 text-base text-secondary-foreground"
              >
                Demo clinic — passwords are shown so judges can try both roles. A real clinic sets
                its own.
              </p>
            )}
            <div className="grid gap-5 sm:grid-cols-2">
              {(["doctor", "frontdesk"] as const).map((role) => (
                <SignInCard
                  key={role}
                  role={role}
                  next={next}
                  demoPassword={info.data.demoPasswords?.[role] ?? null}
                />
              ))}
            </div>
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

function SignInCard({
  role,
  next,
  demoPassword,
}: {
  role: SessionRole;
  next: string | undefined;
  demoPassword: string | null;
}) {
  const person = ROLE_PEOPLE[role];
  const id = useId();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const signed = await signIn(role, password);
      const session: SessionInfo = {
        ...signed,
        exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS,
      };
      // A fresh start: nothing cached from before signing in, and the session known at once.
      queryClient.clear();
      queryClient.setQueryData(SESSION_KEY, session);
      router.history.push(safeNext(next));
    } catch (err) {
      setError(
        err instanceof SessionError && err.status === 401
          ? "Wrong password."
          : err instanceof Error
            ? err.message
            : "Couldn't sign in. Try again.",
      );
      setBusy(false);
    }
  };

  return (
    <form
      onSubmit={(e) => void submit(e)}
      aria-labelledby={`${id}-name`}
      className="flex flex-col rounded-xl border border-border bg-card p-6 shadow-card sm:p-7"
    >
      <h2 id={`${id}-name`} className="font-display text-2xl leading-tight text-foreground">
        {person.name}
      </h2>
      <p className="text-base text-muted-foreground">{person.title}</p>
      <div className="mt-5 space-y-2">
        <Label htmlFor={`${id}-password`} className="text-base">
          Password
        </Label>
        <Input
          id={`${id}-password`}
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          className="h-12 text-base"
        />
        {demoPassword && (
          <p className="text-sm text-muted-foreground">
            Demo password: <span className="font-mono text-foreground">{demoPassword}</span>
          </p>
        )}
        {error && (
          <p id={`${id}-error`} role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </div>
      <Button type="submit" className="mt-6 h-12 text-base" disabled={busy || !password}>
        {busy ? <Loader2 className="animate-spin" /> : <LogIn />}
        Sign in
      </Button>
    </form>
  );
}
