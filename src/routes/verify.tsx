import { useEffect, useId, useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Loader2, ShieldCheck } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { loginInfoQuery } from "@/lib/login";
import { parseRxCode, verifySentence, type VerifyAnswer } from "@/lib/rx-signature";
import { cn } from "@/lib/utils";

interface VerifySearch {
  code?: string | undefined;
}

export const Route = createFileRoute("/verify")({
  validateSearch: (search: Record<string, unknown>): VerifySearch =>
    typeof search["code"] === "string" ? { code: search["code"].slice(0, 64) } : {},
  head: () => ({
    meta: [
      { title: "Check a prescription · Phoenix" },
      { name: "description", content: "Check that a printed prescription is genuine." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: VerifyPage,
});

async function verify(code: string): Promise<VerifyAnswer> {
  const response = await fetch(`/api/verify?code=${encodeURIComponent(code)}`, {
    headers: { accept: "application/json" },
  });
  if (!response.ok) throw new Error("Couldn't check the code. Try again.");
  return (await response.json()) as VerifyAnswer;
}

/**
 * The public check of a printed prescription (spec 08 G): a pharmacist types the code from the
 * slip and compares the answer — issue date, doctor, initials, number of medicines — with the
 * paper. Nothing clinical is shown, and nobody needs to sign in.
 */
function VerifyPage() {
  const { code } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const id = useId();
  const [text, setText] = useState(code ?? "");
  const [hint, setHint] = useState<string | null>(null);
  const clinic = useQuery(loginInfoQuery).data?.clinic ?? null;
  const parsed = code ? parseRxCode(code) : null;
  const answer = useQuery({
    queryKey: ["verify", parsed],
    queryFn: () => verify(parsed!),
    enabled: Boolean(parsed),
    staleTime: 0,
    gcTime: 0,
  });

  useEffect(() => {
    if (code && !parsed) setHint("Enter the code as printed on the slip, e.g. RX-7K2M9-QXD5A.");
  }, [code, parsed]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const next = parseRxCode(text);
    setHint(next ? null : "Enter the code as printed on the slip, e.g. RX-7K2M9-QXD5A.");
    void navigate({ search: { code: text.trim() }, replace: true });
  };

  const result = answer.data;
  return (
    <div className="min-h-screen bg-background">
      <header className="bg-primary text-primary-foreground">
        <div className="mx-auto max-w-2xl px-4 py-6 sm:px-6 sm:py-8">
          <p className="text-sm uppercase tracking-wider text-[#F3E3CF]">
            {clinic?.name ?? "Phoenix"}
          </p>
          <h1 className="font-display text-3xl leading-tight sm:text-4xl">Check a prescription</h1>
        </div>
      </header>
      <main className="mx-auto max-w-2xl px-4 py-8 sm:px-6 sm:py-10">
        <form
          onSubmit={submit}
          className="rounded-xl border border-border bg-card p-5 shadow-card sm:p-7"
        >
          <Label htmlFor={`${id}-code`} className="text-base">
            Verification code
          </Label>
          <p className="mt-1 text-sm text-muted-foreground">
            Printed at the foot of the slip, after “Verify:”.
          </p>
          <div className="mt-3 flex flex-col gap-3 sm:flex-row">
            <Input
              id={`${id}-code`}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="RX-…"
              autoCapitalize="characters"
              autoComplete="off"
              spellCheck={false}
              aria-describedby={hint ? `${id}-hint` : undefined}
              className="h-12 font-mono text-base uppercase"
            />
            <Button type="submit" className="h-12 px-6 text-base" disabled={!text.trim()}>
              {answer.isFetching ? <Loader2 className="animate-spin" /> : <ShieldCheck />}
              Check
            </Button>
          </div>
          {hint && (
            <p id={`${id}-hint`} role="alert" className="mt-2 text-sm text-destructive">
              {hint}
            </p>
          )}
        </form>

        <div aria-live="polite" className="mt-6">
          {answer.error ? (
            <p role="alert" className="text-base text-destructive">
              {answer.error.message}
            </p>
          ) : result ? (
            <p
              data-result={result.result}
              className={cn(
                "rounded-xl border p-5 text-lg shadow-card",
                result.result === "valid" && "border-[#2f6b3a]/40 bg-[#eef6ee] text-[#1f4d28]",
                result.result === "changed" &&
                  "border-destructive/40 bg-[#fbeceb] text-destructive",
                result.result === "unknown" && "border-border bg-card text-foreground",
              )}
            >
              {verifySentence(result)}
            </p>
          ) : null}
        </div>
        <p className="mt-8 text-sm text-muted-foreground">
          The check confirms that the clinic's doctor issued this prescription and that it hasn't
          been changed since. Compare the issue date, the doctor and the number of medicines with
          the slip in your hand. A photocopy of a genuine slip also checks as valid.
        </p>
      </main>
    </div>
  );
}
