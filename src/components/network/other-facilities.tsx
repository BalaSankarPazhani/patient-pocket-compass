import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, Loader2, Search, ShieldCheck, ShieldOff, X } from "lucide-react";
import { toast } from "sonner";

import { ShowToPatientButton } from "@/components/counter/show-to-patient";
import { ConsentStep, type ConsentOutcome } from "@/components/network/consent-step";
import { SectionError } from "@/components/patient-details/section-state";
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
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { clearCounter, pingCounter, sendToCounter, useCounterConnected } from "@/hooks/use-counter";
import type { Role } from "@/hooks/use-role";
import { patientAbha } from "@/lib/abha";
import { clinicNow } from "@/lib/clinic-time";
import {
  formatConsentDate,
  hasOtherFacilities,
  identityDifferences,
  linkedNetworkRef,
  type DetailChange,
  type Difference,
} from "@/lib/consent";
import { counterClinic, type OtpPayload } from "@/lib/counter";
import {
  FhirRequestError,
  discoverRecords,
  reportNotThisPerson,
  startOtp,
  verifyOtp,
  withdrawSharing,
} from "@/lib/fhir-client";
import type { SharedResponse } from "@/lib/consent-server";
import type { NetworkProfile } from "@/lib/network";
import type { FhirPatient } from "@/lib/patient";
import {
  patientDetailKey,
  patientQuery,
  sharedRecordsQuery,
  sharingStatusQuery,
} from "@/lib/patient-queries";
import { useClinicProfile } from "@/lib/visit-queries";
import { cn } from "@/lib/utils";

const FACILITY = "Synthea General Hospital";
const SEX: Record<string, string> = { male: "male", female: "female", other: "other" };

/**
 * Records from other facilities (spec 10 D–G), on the patient page, for both roles. Unlinked with
 * an ABHA: look for records → confirm → demo OTP → the patient's consent. Linked: the doctor sees
 * the shared records (a separate panel, never merged), the desk sees whether sharing is in force;
 * both can withdraw it, and ask again once it has ended.
 */
export function OtherFacilities({ patientId, role }: { patientId: string; role: Role }) {
  const { data: patient } = useQuery(patientQuery(patientId));
  if (!patient || !hasOtherFacilities(patient)) return null;
  const linked = Boolean(linkedNetworkRef(patient));
  return (
    <section
      aria-labelledby="other-facilities-title"
      className="overflow-hidden rounded-xl border border-border bg-card shadow-card"
    >
      <header className="flex items-center gap-2 border-b border-border px-4 py-4 sm:px-6">
        <Building2 className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
        <h2 id="other-facilities-title" className="font-display text-xl text-foreground">
          From other facilities
        </h2>
      </header>
      <div className="px-4 py-4 sm:px-6">
        {!linked ? (
          <LinkFlow patientId={patientId} abha={patientAbha(patient) ?? ""} />
        ) : role === "doctor" ? (
          <SharedPanel patientId={patientId} />
        ) : (
          <SharingStatus patientId={patientId} />
        )}
      </div>
    </section>
  );
}

/**
 * After a consent is recorded: the Patient (now linked) and the sharing queries only — never the
 * clinical sections, which haven't changed.
 */
function refreshSharing(queryClient: ReturnType<typeof useQueryClient>, patientId: string) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: patientDetailKey(patientId), exact: true }),
    // A copied name shows everywhere at once: avatar initials, the register, the token's initials.
    queryClient.invalidateQueries({
      predicate: (q) => q.queryKey[0] === "patients" && q.queryKey[1] !== "detail",
    }),
    queryClient.invalidateQueries({ queryKey: ["visits", "day"] }),
    queryClient.invalidateQueries({ queryKey: sharingStatusQuery(patientId).queryKey }),
    queryClient.invalidateQueries({ queryKey: sharedRecordsQuery(patientId).queryKey }),
  ]);
}

// ---------------------------------------------------------------------------------------------
// Linking: discover → confirm → demo OTP → consent (spec 10 D2, D3, E)

type LinkState =
  | { step: "idle" }
  | { step: "searching" }
  | { step: "not-found" }
  | { step: "found"; profile: NetworkProfile }
  | { step: "otp"; profile: NetworkProfile }
  | { step: "consent"; proof: string; changes: DetailChange[] }
  | { step: "stopped" }
  | { step: "done"; outcome: ConsentOutcome };

function LinkFlow({ patientId, abha }: { patientId: string; abha: string }) {
  const [state, setState] = useState<LinkState>({ step: "idle" });
  const { data: local } = useQuery(patientQuery(patientId));
  const [error, setError] = useState<string | null>(null);
  const queryClient = useQueryClient();

  const look = async () => {
    setError(null);
    setState({ step: "searching" });
    try {
      const profile = await discoverRecords(abha, patientId);
      setState(profile ? { step: "found", profile } : { step: "not-found" });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't reach the health network.");
      setState({ step: "idle" });
    }
  };

  if (state.step === "otp") {
    return (
      <OtpStep
        patientId={patientId}
        onProof={(proof, changes) => setState({ step: "consent", proof, changes })}
        onCancel={() => setState({ step: "idle" })}
      />
    );
  }
  if (state.step === "consent") {
    return (
      <ConsentStep
        patientId={patientId}
        proof={state.proof}
        changes={state.changes}
        facility={FACILITY}
        onCancel={() => setState({ step: "idle" })}
        onFinished={(outcome) => {
          setState({ step: "done", outcome });
          if (outcome.kind === "agreed") {
            toast.success("Sharing recorded");
            void refreshSharing(queryClient, patientId);
          }
        }}
      />
    );
  }

  return (
    <div className="space-y-3">
      {state.step === "done" ? (
        <p className="text-base" data-network-result="declined">
          Patient declined to share.
        </p>
      ) : state.step === "not-found" ? (
        <p className="text-base" data-network-result="not-found">
          No records at other facilities for this ABHA.
        </p>
      ) : state.step === "stopped" ? (
        <p className="text-base" data-network-result="stopped">
          Not linked: the records found weren't this patient's.
        </p>
      ) : state.step === "found" ? (
        <FoundCard
          profile={state.profile}
          differences={local ? identityDifferences(local, state.profile) : []}
          onConfirm={() => setState({ step: "otp", profile: state.profile })}
          onReject={() => {
            void reportNotThisPerson(patientId).catch(() => undefined);
            setState({ step: "stopped" });
          }}
        />
      ) : (
        <p className="text-sm text-muted-foreground">
          The patient gave their ABHA. With their agreement, the doctor can see their records from
          other facilities.
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {state.step !== "found" && (
        <Button
          type="button"
          variant="outline"
          className="h-11"
          disabled={state.step === "searching"}
          onClick={() => void look()}
        >
          {state.step === "searching" ? <Loader2 className="animate-spin" /> : <Search />} Look for
          records at other facilities
        </Button>
      )}
    </div>
  );
}

function FoundCard({
  profile,
  differences,
  onConfirm,
  onReject,
}: {
  profile: NetworkProfile;
  differences: Difference[];
  onConfirm: () => void;
  onReject: () => void;
}) {
  const [checked, setChecked] = useState(false);
  const differs = differences.length > 0;
  return (
    <div
      className="space-y-3 rounded-lg border border-primary/30 bg-primary/5 p-4"
      data-network-found
    >
      <p className="font-medium text-foreground">Records found at {profile.facility}</p>
      <p>
        {profile.name}
        {profile.birthYear ? `, born ${profile.birthYear}` : ""}
        {profile.gender && SEX[profile.gender] ? `, ${SEX[profile.gender]}` : ""}.{" "}
        {profileLine(profile)}.
      </p>
      {differs && (
        <div className="space-y-2" data-network-differences>
          <p className="text-sm font-medium text-foreground">
            Not the same as registered here — check with the patient:
          </p>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-muted-foreground">
                <th className="py-1 pr-3 font-normal">
                  <span className="sr-only">Detail</span>
                </th>
                <th className="py-1 pr-3 font-normal">Registered here</th>
                <th className="py-1 font-normal">In the record</th>
              </tr>
            </thead>
            <tbody>
              {differences.map((d) => (
                <tr key={d.key} className="align-top">
                  <th scope="row" className="py-1 pr-3 text-left font-medium">
                    {d.label}
                  </th>
                  <td className="py-1 pr-3">
                    <mark className="rounded bg-amber-100 px-1 text-foreground">{d.here}</mark>
                  </td>
                  <td className="py-1">
                    <mark className="rounded bg-amber-100 px-1 text-foreground">{d.record}</mark>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={checked}
              onChange={(e) => setChecked(e.target.checked)}
              className="h-4 w-4 accent-primary"
            />
            I've checked it's the same person
          </label>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="button" className="h-11" onClick={onConfirm} disabled={differs && !checked}>
          Confirm it's the patient
        </Button>
        <Button type="button" variant="outline" className="h-11" onClick={onReject}>
          <X /> Not this person
        </Button>
      </div>
    </div>
  );
}

function profileLine(p: NetworkProfile): string {
  const c = p.counts;
  const part = (n: number, one: string, many: string) =>
    n ? `${n} ${n === 1 ? one : many}` : null;
  const items = [
    part(c.visits, "visit", "visits"),
    part(c.conditions, "condition", "conditions"),
    part(c.medicines, "medicine", "medicines"),
    part(c.labs, "lab result", "lab results"),
    part(c.immunizations, "immunization", "immunizations"),
    part(c.allergies, "allergy", "allergies"),
  ].filter(Boolean);
  const range = p.from && p.to ? (p.from === p.to ? p.from : `${p.from}–${p.to}`) : null;
  return [...items, ...(range ? [range] : [])].join(", ") || "No records";
}

/**
 * The demo OTP (spec 10 D3): the code goes to the patient view only (the counter window, or the
 * same-screen view on request) and is never rendered on this screen.
 */
function OtpStep({
  patientId,
  onProof,
  onCancel,
}: {
  patientId: string;
  onProof: (proof: string, changes: DetailChange[]) => void;
  onCancel: () => void;
}) {
  const [challenge, setChallenge] = useState<{ token: string; otp: OtpPayload } | null>(null);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mustRestart, setMustRestart] = useState(false);
  const connected = useCounterConnected();
  const { letterhead } = useClinicProfile();
  const clinic = counterClinic(letterhead);

  const send = async () => {
    setBusy(true);
    setError(null);
    setMustRestart(false);
    setTyped("");
    try {
      const started = await startOtp(patientId);
      const otp: OtpPayload = { mode: "otp", clinic, code: started.code };
      setChallenge({ token: started.challenge, otp });
      if (await pingCounter()) sendToCounter(otp);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't send the code.");
    } finally {
      setBusy(false);
    }
  };

  const check = async () => {
    if (!challenge) return;
    setBusy(true);
    setError(null);
    try {
      const { proof, changes } = await verifyOtp(challenge.token, typed);
      clearCounter(clinic);
      onProof(proof, changes ?? []);
    } catch (e) {
      const status = e instanceof FhirRequestError ? e.status : 0;
      setError(e instanceof Error ? e.message : "Couldn't check the code.");
      if (
        status === 410 ||
        status === 429 ||
        (status === 400 && !/tr(y|ies) left/.test(String((e as Error).message)))
      ) {
        setMustRestart(true);
        clearCounter(clinic);
      }
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3" data-otp-step>
      <p className="font-medium text-foreground">The patient confirms the ABHA is theirs</p>
      <p className="text-sm text-muted-foreground">
        A 6-digit code goes to the patient's phone — in this demo it appears on the patient view
        ("Patient's phone (demo — no SMS is sent)"). The patient reads it out.
      </p>
      {!challenge || mustRestart ? (
        <Button type="button" className="h-11" disabled={busy} onClick={() => void send()}>
          {busy && <Loader2 className="animate-spin" />}
          {mustRestart ? "Start again: send a new code" : "Send the code to the patient"}
        </Button>
      ) : (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void check();
          }}
        >
          {!connected && (
            <ShowToPatientButton
              getPayload={() => challenge.otp}
              label="Show the patient's phone"
              className="h-10"
            />
          )}
          <label htmlFor="otp-code" className="block text-sm font-medium">
            Enter the code the patient received
          </label>
          <div className="flex flex-wrap gap-2">
            <Input
              id="otp-code"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={7}
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              className="w-40 text-lg tracking-widest"
            />
            <Button
              type="submit"
              className="h-10"
              disabled={busy || typed.replace(/\s/g, "").length !== 6}
            >
              {busy && <Loader2 className="animate-spin" />} Check the code
            </Button>
          </div>
        </form>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <Button
        type="button"
        variant="ghost"
        className="h-10"
        onClick={() => {
          clearCounter(clinic);
          onCancel();
        }}
      >
        Cancel
      </Button>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Linked: status, the doctor's panel, withdrawal, asking again (spec 10 F, G)

function WithdrawButton({ consentId, patientId }: { consentId: string; patientId: string }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const queryClient = useQueryClient();
  return (
    <>
      <Button type="button" variant="outline" className="h-10" onClick={() => setOpen(true)}>
        <ShieldOff /> Withdraw sharing
      </Button>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Withdraw sharing?</AlertDialogTitle>
            <AlertDialogDescription>
              The clinic stops seeing the patient's records from other facilities now. Anything
              already copied into the clinic's own notes stays. The patient can share again later.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="h-11">Keep sharing</AlertDialogCancel>
            <AlertDialogAction
              className="h-11"
              disabled={busy}
              onClick={async (e) => {
                e.preventDefault();
                setBusy(true);
                try {
                  await withdrawSharing(consentId);
                  // The panel goes at once; the next reads confirm it.
                  const ended: SharedResponse = {
                    state: "ended",
                    endedOn: formatConsentDate(clinicNow().toISOString()),
                    linked: true,
                  };
                  queryClient.setQueryData(sharedRecordsQuery(patientId).queryKey, ended as never);
                  await queryClient.invalidateQueries({
                    queryKey: sharingStatusQuery(patientId).queryKey,
                  });
                  toast.success("Sharing withdrawn");
                  setOpen(false);
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : "Couldn't withdraw. Try again.");
                } finally {
                  setBusy(false);
                }
              }}
            >
              {busy && <Loader2 className="animate-spin" />} Withdraw sharing
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

/** "Ask to share again" reopens the consent screen (the records are already linked). */
function AskAgain({ patientId, endedOn }: { patientId: string; endedOn: string | null }) {
  const [asking, setAsking] = useState(false);
  const [declined, setDeclined] = useState(false);
  const queryClient = useQueryClient();
  if (asking) {
    return (
      <ConsentStep
        patientId={patientId}
        facility={FACILITY}
        onCancel={() => setAsking(false)}
        onFinished={(outcome) => {
          setAsking(false);
          if (outcome.kind === "declined") setDeclined(true);
          else {
            toast.success("Sharing recorded");
            void refreshSharing(queryClient, patientId);
          }
        }}
      />
    );
  }
  return (
    <div className="space-y-3" data-sharing-state="ended">
      <p className="text-base">
        {declined
          ? "Patient declined to share."
          : endedOn
            ? `Sharing ended on ${endedOn} — ask the patient to share again.`
            : "Nothing is shared now — ask the patient to share again."}
      </p>
      <Button type="button" variant="outline" className="h-11" onClick={() => setAsking(true)}>
        Ask to share again
      </Button>
    </div>
  );
}

/** The front desk's view of a linked patient: is sharing in force? (no records). */
function SharingStatus({ patientId }: { patientId: string }) {
  const query = useQuery(sharingStatusQuery(patientId));
  if (query.error) {
    return (
      <SectionError
        title="Couldn't load the sharing"
        error={query.error}
        onRetry={() => void query.refetch()}
      />
    );
  }
  if (!query.data) return <Skeleton className="h-10 w-full" />;
  const c = query.data.consent;
  if (!c?.inForce || !c.id) return <AskAgain patientId={patientId} endedOn={c?.until ?? null} />;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3" data-sharing-state="active">
      <p className="flex items-center gap-2 text-base">
        <ShieldCheck className="h-4 w-4 text-primary" aria-hidden="true" />
        Shared by the patient · for treatment · until {c.until}
      </p>
      <WithdrawButton consentId={c.id} patientId={patientId} />
    </div>
  );
}

const formatDay = (d: string | null) => {
  if (!d) return "Undated";
  const [y, m, day] = d.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, day)).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
};

/** The doctor's panel (spec 10 F1, F2): separate from Swasthya's own sections, never merged. */
function SharedPanel({ patientId }: { patientId: string }) {
  const query = useQuery(sharedRecordsQuery(patientId));
  if (query.error) {
    return (
      <SectionError
        title="Couldn't load the shared records"
        error={query.error}
        onRetry={() => void query.refetch()}
      />
    );
  }
  const data = query.data;
  if (!data) {
    return (
      <div className="space-y-2" aria-busy="true">
        <Skeleton className="h-5 w-2/3" />
        <Skeleton className="h-24 w-full" />
      </div>
    );
  }
  if (data.state !== "active") {
    return (
      <AskAgain patientId={patientId} endedOn={data.state === "ended" ? data.endedOn : null} />
    );
  }
  return (
    <div className="space-y-4" data-sharing-state="active">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="flex items-center gap-2 text-base text-foreground">
            <ShieldCheck className="h-4 w-4 text-primary" aria-hidden="true" />
            Shared by the patient · for treatment · until {data.until}
          </p>
          <p className="mt-1 text-sm text-muted-foreground">
            Not part of Swasthya's record. Copy anything you rely on into your note.
          </p>
        </div>
        {data.consentId && <WithdrawButton consentId={data.consentId} patientId={patientId} />}
      </div>
      {data.detailsOnly ? (
        <p className="text-base">The patient shared their details only — no records.</p>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {data.groups.map((g) => (
            <div key={g.key} data-shared-group={g.key}>
              <h3 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
                {g.label}
              </h3>
              {g.items.length === 0 ? (
                <p className="mt-1 text-sm text-muted-foreground">
                  {data.dataFrom ? `None since ${formatDay(data.dataFrom)}` : "None"}
                </p>
              ) : (
                <ul className="mt-1 divide-y divide-border">
                  {g.items.slice(0, 8).map((item, i) => (
                    <li key={i} className="py-1.5">
                      <p className="text-sm text-foreground">
                        {item.label}
                        {item.detail && (
                          <span className="text-muted-foreground"> · {item.detail}</span>
                        )}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {data.facility} · {formatDay(item.date)}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
              {(g.items.length > 8 || g.more) && (
                <p className={cn("mt-1 text-xs text-muted-foreground")}>
                  Newest {Math.min(8, g.items.length)} of {g.items.length}
                  {g.more ? "+" : ""} shown.
                </p>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
