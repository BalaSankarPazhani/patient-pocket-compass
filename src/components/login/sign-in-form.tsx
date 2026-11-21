import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Loader2, LogIn } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SessionError, signIn, type SessionInfo } from "@/lib/login";
import type { DemoAccount } from "@/lib/session";

/**
 * The one sign-in form (spec 08b): username and password; the account decides the role. With
 * demo accounts (DEMO_SHOW_PASSWORDS=true) a small box below lists them, and "Use" fills the
 * form and focuses Sign in without submitting.
 */
export function SignInForm({
  demoAccounts,
  onSignedIn,
}: {
  demoAccounts: DemoAccount[] | null;
  onSignedIn: (session: SessionInfo) => void;
}) {
  const id = useId();
  const submitRef = useRef<HTMLButtonElement>(null);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Bumped by "Use"; focuses Sign in once the filled form (and the enabled button) has rendered.
  const [focusSubmit, setFocusSubmit] = useState(0);

  useEffect(() => {
    if (focusSubmit) submitRef.current?.focus();
  }, [focusSubmit]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      onSignedIn(await signIn(username, password));
    } catch (err) {
      setError(
        err instanceof SessionError && err.status === 401
          ? "Wrong username or password."
          : err instanceof Error
            ? err.message
            : "Couldn't sign in. Try again.",
      );
      setBusy(false);
    }
  };

  const use = (account: DemoAccount) => {
    setUsername(account.username);
    setPassword(account.password);
    setError(null);
    setFocusSubmit((n) => n + 1);
  };

  return (
    <>
      <form
        onSubmit={(e) => void submit(e)}
        aria-labelledby={`${id}-title`}
        className="rounded-xl border border-border bg-card p-6 shadow-card sm:p-7"
      >
        <h2 id={`${id}-title`} className="font-display text-2xl leading-tight text-foreground">
          Sign in
        </h2>
        <div className="mt-5 space-y-2">
          <Label htmlFor={`${id}-username`} className="text-base">
            Username
          </Label>
          <Input
            id={`${id}-username`}
            name="username"
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            aria-invalid={error ? true : undefined}
            className="h-12 text-base"
          />
        </div>
        <div className="mt-4 space-y-2">
          <Label htmlFor={`${id}-password`} className="text-base">
            Password
          </Label>
          <Input
            id={`${id}-password`}
            name="password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${id}-error` : undefined}
            className="h-12 text-base"
          />
        </div>
        {error && (
          <p id={`${id}-error`} role="alert" className="mt-3 text-sm text-destructive">
            {error}
          </p>
        )}
        <Button
          ref={submitRef}
          type="submit"
          className="mt-6 h-12 w-full text-base"
          disabled={busy || !username.trim() || !password}
        >
          {busy ? <Loader2 className="animate-spin" /> : <LogIn />}
          Sign in
        </Button>
      </form>

      {demoAccounts && demoAccounts.length > 0 && (
        <section
          aria-labelledby={`${id}-demo`}
          className="mt-5 rounded-xl border border-border bg-card/60 px-4 py-3"
        >
          <h3 id={`${id}-demo`} className="text-sm font-semibold text-foreground">
            Demo accounts
          </h3>
          <ul className="mt-1 divide-y divide-border">
            {demoAccounts.map((account) => (
              <li key={account.role} className="flex items-center gap-3 py-2">
                <div className="min-w-0 flex-1">
                  <p className="text-sm text-foreground">
                    {account.name} · <span className="text-muted-foreground">{account.title}</span>
                  </p>
                  <p className="break-all font-mono text-sm text-foreground">
                    {account.username} / {account.password}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-9 shrink-0"
                  aria-label={`Use ${account.name}'s account`}
                  onClick={() => use(account)}
                >
                  Use
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
