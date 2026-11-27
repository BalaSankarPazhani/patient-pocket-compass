/**
 * React Query options and mutations for visits. One query per clinic day (["visits", "day",
 * date]) holds that day's Appointments, Encounters and Patients from a single request; the
 * queue, the appointments page and the patient page's visit bar all read it.
 *
 * Status changes are optimistic: the cached day is updated at once (so tiles and rows move
 * instantly), rolled back if the server refuses, replaced with the server's copies on success,
 * and then the day is refetched once.
 */
import {
  queryOptions,
  useMutation,
  useMutationState,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { useMemo } from "react";
import { toast } from "sonner";

import type { FhirObservation, FhirResource } from "./clinical";
import {
  clinicDate,
  clinicDayBounds,
  clinicNow,
  toClinicIso,
  type OpeningHours,
} from "./clinic-time";
import { reencodeImage } from "./images";
import {
  buildClinicUrl,
  buildFollowUpsToBookUrl,
  buildInvoicesUrl,
  buildPatientsByIdUrl,
  createResource,
  getDayVisits,
  getSlip,
  signPrescription,
  isVersionConflict,
  postTransaction,
  searchBundleResources,
  updateResource,
  type DayVisitsResult,
} from "./fhir-client";
import {
  bookFollowUp,
  buildAppointmentsTransaction,
  buildCheckoutTransaction,
  buildInvoice,
  collectedTotal,
  recordCall,
  supersede,
  type CallOutcome,
  type Payment,
} from "./checkout";
import {
  LETTERHEAD_BANNER_URL,
  PAYMENT_QR_URL,
  readClinicImage,
  buildClinicImageTransaction,
  buildClinicSaveTransaction,
  buildRemoveClinicImageTransaction,
  buildRemoveSignatureTransaction,
  buildSignatureTransaction,
  type ClinicImageExtension,
  readClinicSettings,
  readHours,
  readLetterhead,
  sameResource,
  withClinicSettings,
  withDoctorDetails,
  withHours,
  withLetterhead,
  type ClinicProfile,
  type ClinicSettings,
  type FhirLocation,
  type FhirOrganization,
  type FhirPractitioner,
  type Letterhead,
} from "./clinic-settings";
import { buildFinishVisitTransaction, type FinishVisitValues } from "./finish-visit";
import type { VisitRecord } from "./visit-record";
import { latestHeightQuery, patientDetailKey, visitNoteQuery, vitalsKey } from "./patient-queries";
import {
  buildVitalsCorrection,
  buildVitalsTransaction,
  type RecordedVitals,
  type VitalsValues,
} from "./vitals-entry";
import type { FhirPatient } from "./patient";
import { patientDisplayName } from "./patient";
import {
  ID_SYSTEM,
  TOKEN_SYSTEM,
  appointmentPatientRef,
  buildAppointment,
  buildCheckInEncounter,
  nextToken,
  pollsPatientPage,
  sendOutEncounter,
  tokenValue,
  transitionAppointment,
  transitionEncounter,
  type ClinicRefs,
  type SendOut,
  type FhirAppointment,
  type FhirEncounter,
  type Reference,
  type Visit,
  type VisitType,
} from "./visits";

const REFRESH_MS = 15_000;
const FOLLOW_UPS_KEY = ["visits", "follow-ups"] as const;
const VISIT_MUTATION = ["visits", "mutation"] as const;

export const dayVisitsKey = (date: string) => ["visits", "day", date] as const;

/** A clinic day's visits. `live` refetches every 15 s while the tab is visible. */
export function dayVisitsQuery(date: string, queryClient?: QueryClient, live = false) {
  const { start, end } = clinicDayBounds(date);
  return queryOptions({
    queryKey: dayVisitsKey(date),
    queryFn: () => getDayVisits(start, end),
    // Hold the timer while a status change is in flight, so a refetch can't briefly undo it.
    refetchInterval:
      live && queryClient
        ? () => (queryClient.isMutating({ mutationKey: VISIT_MUTATION }) > 0 ? false : REFRESH_MS)
        : false,
  });
}

/**
 * Today's visits as the patient page reads them (spec 12 B1): the queue's query and cache, but
 * refreshed every 15 s only while this patient's visit is in a stage the other role will move
 * (`pollsPatientPage`), and when the tab regains focus. Never in the background.
 */
export function patientDayVisitsQuery(
  date: string,
  queryClient: QueryClient,
  pick: (data: DayVisitsResult) => Visit | null,
) {
  return queryOptions({
    ...dayVisitsQuery(date),
    refetchOnWindowFocus: true,
    refetchInterval: (query) => {
      if (queryClient.isMutating({ mutationKey: VISIT_MUTATION }) > 0) return false;
      const data = query.state.data as DayVisitsResult | undefined;
      return data && pollsPatientPage(pick(data)) ? REFRESH_MS : false;
    },
  });
}

export const clinicProfileKey = ["clinic", "profile"] as const;

/**
 * The clinic's own resources in ONE request (spec 07 D): Dr. Anu's and the front desk's
 * PractitionerRoles with their Practitioners, the OPD Location (opening hours) and the
 * Organization (name, letterhead, settings). Read by the shell (the clinic's name), booking (hours),
 * checkout and Settings; saving Settings updates this cache at once.
 */
export const clinicProfileQuery = queryOptions({
  queryKey: clinicProfileKey,
  staleTime: 10 * 60_000,
  queryFn: async (): Promise<ClinicProfile & { frontDesk: FhirPractitioner | null }> => {
    const resources = (await searchBundleResources(
      buildClinicUrl(ID_SYSTEM, ["anu-darshini-doctor", "sheikh-rahman-frontdesk"]),
    )) as {
      resourceType?: string;
      id?: string;
      identifier?: { system?: string; value?: string }[];
    }[];
    const practitioner = (value: string) =>
      (resources.find(
        (r) =>
          r.resourceType === "Practitioner" &&
          r.identifier?.some((i) => i.system === ID_SYSTEM && i.value === value),
      ) as FhirPractitioner | undefined) ?? null;
    const organization = resources.find((r) => r.resourceType === "Organization") as
      FhirOrganization | undefined;
    if (!organization?.id) {
      throw new Error(
        "The clinic's records aren't on the FHIR server yet. Ask the operator to run seed-clinic.",
      );
    }
    return {
      organization,
      doctor: practitioner("anu-darshini"),
      frontDesk: practitioner("sheikh-rahman"),
      location:
        (resources.find((r) => r.resourceType === "Location") as FhirLocation | undefined) ?? null,
    };
  },
});

/** The clinic's doctor, OPD and organization as references, from the clinic profile. */
export const clinicQuery = queryOptions({
  queryKey: ["clinic"],
  staleTime: Infinity,
  gcTime: Infinity,
  queryFn: async ({ client }): Promise<ClinicRefs> => {
    const { organization, doctor, frontDesk, location } =
      await client.fetchQuery(clinicProfileQuery);
    if (!doctor?.id || !frontDesk?.id || !location?.id || !organization.id) {
      throw new Error(
        "The clinic's records aren't on the FHIR server yet. Ask the operator to run seed-clinic.",
      );
    }
    const orgName = (organization["name"] as string | undefined) ?? "Clinic";
    return {
      doctor: { reference: `Practitioner/${doctor.id}`, display: "Dr. Anu Darshini" },
      frontDesk: { reference: `Practitioner/${frontDesk.id}`, display: "Mr. Sheikh Rahman" },
      location: { reference: `Location/${location.id}`, display: location.name ?? orgName },
      organization: { reference: `Organization/${organization.id}`, display: orgName },
    };
  },
});

// ---------------------------------------------------------------------------------------------
// Cache helpers

function upsert<T extends { id?: string }>(list: T[], item: T, matchId = item.id): T[] {
  const i = list.findIndex((x) => x.id === matchId);
  if (i < 0) return [...list, item];
  const next = [...list];
  next[i] = item;
  return next;
}

/** Writes Appointments/Encounters/Patients into a cached day (no-op when it isn't cached). */
function patchDay(
  queryClient: QueryClient,
  date: string,
  changes: {
    appointment?: FhirAppointment;
    encounter?: FhirEncounter;
    /** id of the cached (optimistic) Encounter the saved one replaces. */
    replaceEncounterId?: string | undefined;
    patient?: FhirPatient | null;
    observations?: FhirObservation[];
    /** ids of cached (optimistic) Observations to drop. */
    removeObservationIds?: string[];
    /** A follow-up requested or booked on one of the day's visits. */
    followUp?: FhirAppointment;
  },
) {
  queryClient.setQueryData<DayVisitsResult>(dayVisitsKey(date), (day) => {
    if (!day) return day;
    let { appointments, encounters, patients } = day;
    let observations = day.observations ?? [];
    if (changes.removeObservationIds?.length) {
      const drop = new Set(changes.removeObservationIds);
      observations = observations.filter((o) => !o.id || !drop.has(o.id));
    }
    if (changes.observations?.length) observations = [...observations, ...changes.observations];
    if (changes.appointment) appointments = upsert(appointments, changes.appointment);
    let followUps = day.followUps ?? [];
    if (changes.followUp) {
      followUps = upsert(followUps, changes.followUp);
      // A follow-up booked on this same day is also one of its appointments.
      if (appointments.some((a) => a.id === changes.followUp!.id)) {
        appointments = upsert(appointments, changes.followUp);
      }
    }
    if (changes.encounter) {
      encounters = upsert(
        encounters,
        changes.encounter,
        changes.replaceEncounterId ?? changes.encounter.id,
      );
    }
    if (changes.patient?.id && !patients.some((p) => p.id === changes.patient!.id)) {
      patients = [...patients, changes.patient];
    }
    return { ...day, appointments, encounters, patients, observations, followUps };
  });
}

const visitDate = (visit: Visit) => clinicDate(visit.start ?? clinicNow());

// ---------------------------------------------------------------------------------------------
// Status changes

/**
 * Status changes from a queue row (and the doctor's bar: Send out, spec 06 E; Call in brings a
 * sent-out patient back and drops the recall). Finishing a visit is not one of them: it always goes through
 * the patient page's Finish visit panel (notes, diagnoses, follow-up), and checkout through the
 * checkout panel.
 */
export type VisitAction =
  "check-in" | "send-to-doctor" | "call-in" | "send-out" | "no-show" | "cancel";

const ACTION_DONE: Record<VisitAction, string> = {
  "check-in": "Checked in",
  "send-to-doctor": "Sent to the doctor",
  "call-in": "Called in",
  "send-out": "Sent out",
  "no-show": "Marked no-show",
  cancel: "Appointment cancelled",
};

interface Planned {
  appointment?: FhirAppointment;
  encounter?: FhirEncounter;
}

/** The appointment with a token identifier added (a booked follow-up gets one at check-in). */
function withToken(appointment: FhirAppointment, token: string | undefined): FhirAppointment {
  if (!token) return appointment;
  return {
    ...appointment,
    identifier: [...(appointment.identifier ?? []), { system: TOKEN_SYSTEM, value: token }],
  };
}

/**
 * The new Appointment/Encounter an action produces. Throws on an illegal transition. `token` is
 * the day token to give an appointment that has none yet (a follow-up booked at checkout).
 */
function plan(
  action: VisitAction,
  visit: Visit,
  now: Date,
  clinic: ClinicRefs | null,
  token?: string,
  sendOut?: SendOut,
): Planned {
  const { appointment, encounter } = visit;
  switch (action) {
    case "send-out":
      if (!encounter) throw new Error("Check the patient in first.");
      if (!sendOut) throw new Error("Choose why and when to recall.");
      return { encounter: sendOutEncounter(encounter, sendOut, now) };
    case "check-in": {
      if (!clinic) throw new Error("The clinic's records aren't loaded.");
      return {
        ...(appointment.status === "arrived"
          ? token
            ? { appointment: withToken(appointment, token) }
            : {}
          : { appointment: withToken(transitionAppointment(appointment, "arrived"), token) }),
        encounter: buildCheckInEncounter(appointment, clinic, now),
      };
    }
    case "send-to-doctor":
    case "call-in":
      if (!encounter) throw new Error("Check the patient in first.");
      return {
        encounter: transitionEncounter(
          encounter,
          action === "call-in" ? "in-progress" : "triaged",
          now,
        ),
      };
    case "no-show":
      return { appointment: transitionAppointment(appointment, "noshow") };
    case "cancel":
      return {
        appointment: transitionAppointment(appointment, "cancelled"),
        ...(encounter ? { encounter: transitionEncounter(encounter, "cancelled", now) } : {}),
      };
  }
}

const OPTIMISTIC_PREFIX = "optimistic-";

/** Runs visit status changes. Returns `run` and the ids of visits with a change in flight. */
export function useVisitActions() {
  const queryClient = useQueryClient();

  const mutation = useMutation({
    mutationKey: VISIT_MUTATION,
    mutationFn: async ({
      action,
      visit,
      sendOut,
    }: {
      action: VisitAction;
      visit: Visit;
      sendOut?: SendOut | undefined;
    }) => {
      const now = clinicNow();
      // Only check-in writes clinic references; the lookup is cached for the session.
      const clinic = action === "check-in" ? await queryClient.fetchQuery(clinicQuery) : null;
      const date = visitDate(visit);
      // A follow-up booked at checkout has no token yet: it takes the day's next one now, read
      // from the server (not the cache, which holds this change optimistically).
      let token: string | undefined;
      if (action === "check-in" && visit.token === null) {
        const { start, end } = clinicDayBounds(date);
        const day = await getDayVisits(start, end);
        token = tokenValue(date, nextToken(date, day.appointments));
      }
      const next = plan(action, visit, now, clinic, token, sendOut);
      const saved: { appointment?: FhirAppointment; encounter?: FhirEncounter } = {};
      const saveAppointment = async () => {
        if (next.appointment) saved.appointment = await updateResource(next.appointment);
      };
      const saveEncounter = async () => {
        if (!next.encounter) return;
        saved.encounter = next.encounter.id
          ? await updateResource(next.encounter)
          : (await createResource(next.encounter)).resource;
      };
      // Check-in saves the Appointment first: its If-Match stops a double check-in from two
      // devices. Everything else saves the Encounter first, the record the queue reads.
      if (action === "check-in") {
        await saveAppointment();
        await saveEncounter();
      } else {
        await saveEncounter();
        await saveAppointment();
      }
      return { saved, date };
    },
    onMutate: async ({ action, visit, sendOut }) => {
      const date = visitDate(visit);
      const key = dayVisitsKey(date);
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<DayVisitsResult>(key);
      let optimisticEncounterId: string | undefined;
      try {
        const cachedClinic = queryClient.getQueryData(clinicQuery.queryKey) ?? null;
        const placeholderClinic: ClinicRefs = cachedClinic ?? {
          doctor: {},
          frontDesk: {},
          location: {},
          organization: {},
        };
        const previousDay = previous?.appointments ?? [];
        const token =
          action === "check-in" && visit.token === null
            ? tokenValue(date, nextToken(date, previousDay))
            : undefined;
        const next = plan(action, visit, clinicNow(), placeholderClinic, token, sendOut);
        if (next.encounter && !next.encounter.id) {
          optimisticEncounterId = `${OPTIMISTIC_PREFIX}${visit.id}`;
          next.encounter = { ...next.encounter, id: optimisticEncounterId };
        }
        patchDay(queryClient, date, next);
      } catch {
        // An illegal move: mutationFn throws the same error and onError reports it.
      }
      return { previous, date, optimisticEncounterId };
    },
    onError: (error, { visit }, context) => {
      if (context?.previous) {
        queryClient.setQueryData(dayVisitsKey(context.date), context.previous);
      }
      const who = visit.patient ? patientDisplayName(visit.patient) : "this patient";
      toast.error(
        isVersionConflict(error)
          ? `The visit for ${who} was changed on another device. The queue has been refreshed.`
          : error instanceof Error
            ? error.message
            : "The change wasn't saved.",
      );
    },
    onSuccess: ({ saved, date }, { action, visit }, context) => {
      patchDay(queryClient, date, {
        ...saved,
        replaceEncounterId: context?.optimisticEncounterId,
      });
      const who = visit.patient ? patientDisplayName(visit.patient) : "Patient";
      if (action !== "call-in") toast.success(`${ACTION_DONE[action]}: ${who}`);
    },
    onSettled: (_data, _error, { visit }) =>
      queryClient.invalidateQueries({ queryKey: dayVisitsKey(visitDate(visit)) }),
  });

  const pendingIds = useMutationState({
    filters: { mutationKey: VISIT_MUTATION, status: "pending" },
    select: (m) => (m.state.variables as { visit?: Visit } | undefined)?.visit?.id,
  }).filter((id): id is string => Boolean(id));

  return {
    run: (action: VisitAction, visit: Visit, sendOut?: SendOut) =>
      mutation.mutate({ action, visit, sendOut }),
    runAsync: (action: VisitAction, visit: Visit, sendOut?: SendOut) =>
      mutation.mutateAsync({ action, visit, sendOut }),
    pendingIds: new Set(pendingIds),
  };
}

// ---------------------------------------------------------------------------------------------
// Booking

export interface BookingInput {
  patient: FhirPatient & { id: string };
  type: VisitType;
  /** Clinic-local date of the visit (YYYY-MM-DD). */
  date: string;
  start: Date;
  reason: string;
}

const TOKEN_ATTEMPTS = 5;

/**
 * Books an appointment with the day's next token. The create is conditional on the token, so
 * if another device took that number first the server returns theirs and we try the next one.
 * Walk-ins are checked in by the same save (Appointment arrived + Encounter).
 */
export async function bookVisit(
  queryClient: QueryClient,
  input: BookingInput,
): Promise<{ appointment: FhirAppointment; encounter: FhirEncounter | null; token: number }> {
  const now = clinicNow();
  if (input.type === "routine" && input.start.getTime() <= now.getTime()) {
    throw new Error("That time has already passed. Choose a later slot.");
  }
  const [clinic, day] = await Promise.all([
    queryClient.fetchQuery(clinicQuery),
    queryClient.ensureQueryData(dayVisitsQuery(input.date)),
  ]);
  const patientRef: Reference = {
    reference: `Patient/${input.patient.id}`,
    display: patientDisplayName(input.patient),
  };

  let n = nextToken(input.date, day.appointments);
  let appointment: FhirAppointment | null = null;
  for (let attempt = 0; attempt < TOKEN_ATTEMPTS && !appointment; attempt++, n++) {
    const token = tokenValue(input.date, n);
    const draft = buildAppointment(
      {
        patient: patientRef,
        start: input.start,
        type: input.type,
        reason: input.reason,
        token,
        now,
      },
      clinic,
    );
    const result = await createResource(draft, `identifier=${TOKEN_SYSTEM}|${token}`);
    if (result.created) appointment = result.resource;
  }
  if (!appointment) throw new Error("Couldn't get a free token number. Try again.");
  const token = n - 1;

  const encounter =
    input.type === "walk-in"
      ? (await createResource(buildCheckInEncounter(appointment, clinic, now))).resource
      : null;

  patchDay(queryClient, input.date, { appointment, patient: input.patient });
  if (encounter) patchDay(queryClient, input.date, { encounter });
  void queryClient.invalidateQueries({ queryKey: dayVisitsKey(input.date) });
  return { appointment, encounter, token };
}

// ---------------------------------------------------------------------------------------------
// Vitals at the front desk (spec 03 E)

export interface RecordVitalsInput {
  visit: Visit;
  values: VitalsValues;
}

function vitalsBundle(visit: Visit, values: VitalsValues, performer: Reference, now: Date) {
  const encounter = visit.encounter;
  if (!encounter?.id) throw new Error("Check the patient in first.");
  if (!visit.patientId) throw new Error("The visit has no patient.");
  return buildVitalsTransaction({
    values,
    patient: {
      reference: `Patient/${visit.patientId}`,
      ...(visit.patient ? { display: patientDisplayName(visit.patient) } : {}),
    },
    encounter: { ...encounter, id: encounter.id },
    performer,
    now,
  });
}

/**
 * Saves a visit's vitals and moves it to "Ready for doctor" in ONE request: a FHIR transaction
 * with an Observation per vital and the Encounter update (If-Match on its version). The server
 * applies all of it or none. Optimistic: the row moves and shows its vitals at once, and rolls
 * back if the server refuses. The caller shows errors (the dialog stays open with the values).
 */
export function useRecordVitals() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: VISIT_MUTATION,
    mutationFn: async ({ visit, values }: RecordVitalsInput) => {
      const clinic = await queryClient.fetchQuery(clinicQuery);
      const bundle = vitalsBundle(visit, values, clinic.frontDesk, clinicNow());
      const response = await postTransaction(bundle);
      const saved = (response.entry ?? []).flatMap((e) => (e.resource ? [e.resource] : []));
      return {
        date: visitDate(visit),
        encounter: saved.find((r) => r.resourceType === "Encounter") as FhirEncounter | undefined,
        observations: saved.filter((r) => r.resourceType === "Observation") as FhirObservation[],
      };
    },
    onMutate: async ({ visit, values }) => {
      const date = visitDate(visit);
      const key = dayVisitsKey(date);
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<DayVisitsResult>(key);
      const optimisticIds: string[] = [];
      try {
        const performer = queryClient.getQueryData(clinicQuery.queryKey)?.frontDesk ?? {};
        const bundle = vitalsBundle(visit, values, performer, clinicNow());
        const observations = bundle.entry
          .filter((e) => e.resource.resourceType === "Observation")
          .map((e, i) => {
            const id = `${OPTIMISTIC_PREFIX}obs-${visit.id}-${i}`;
            optimisticIds.push(id);
            return { ...(e.resource as FhirObservation), id };
          });
        const encounter = bundle.entry.find((e) => e.resource.resourceType === "Encounter")
          ?.resource as FhirEncounter | undefined;
        patchDay(queryClient, date, { ...(encounter ? { encounter } : {}), observations });
      } catch {
        // mutationFn throws the same error and the caller reports it.
      }
      return { previous, date, optimisticIds };
    },
    onError: (_error, _input, context) => {
      if (context?.previous) queryClient.setQueryData(dayVisitsKey(context.date), context.previous);
    },
    onSuccess: ({ date, encounter, observations }, { visit, values }, context) => {
      patchDay(queryClient, date, {
        ...(encounter ? { encounter } : {}),
        observations,
        removeObservationIds: context?.optimisticIds ?? [],
      });
      if (visit.patientId) {
        // The details page refetches its vitals when it is next shown; nothing else is fetched.
        void queryClient.invalidateQueries({ queryKey: vitalsKey(visit.patientId) });
        if (values.height !== undefined) {
          queryClient.setQueryData(latestHeightQuery(visit.patientId).queryKey, values.height);
        }
      }
      const who = visit.patient ? patientDisplayName(visit.patient) : "Patient";
      toast.success(`Vitals recorded: ${who} is ready for the doctor`);
    },
    onSettled: (_data, _error, { visit }) =>
      queryClient.invalidateQueries({ queryKey: dayVisitsKey(visitDate(visit)) }),
  });
}

// ---------------------------------------------------------------------------------------------
// Correcting vitals before the doctor calls in (spec 04 F)

export interface CorrectVitalsInput {
  visit: Visit;
  values: VitalsValues;
  recorded: RecordedVitals;
}

/**
 * Saves corrections to a visit's vitals in ONE transaction (changed Observations amended, new ones
 * added, cleared ones entered-in-error), guarded by the Encounter's version: if the doctor has
 * called the patient in meanwhile, nothing is saved. Resolves false when nothing had changed.
 */
export function useCorrectVitals() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: VISIT_MUTATION,
    mutationFn: async ({ visit, values, recorded }: CorrectVitalsInput) => {
      const encounter = visit.encounter;
      if (!encounter?.id || !visit.patientId) throw new Error("Check the patient in first.");
      if (visit.stage !== "ready") {
        throw new Error("The doctor has already called this patient in.");
      }
      const clinic = await queryClient.fetchQuery(clinicQuery);
      const bundle = buildVitalsCorrection({
        values,
        recorded,
        patient: {
          reference: `Patient/${visit.patientId}`,
          ...(visit.patient ? { display: patientDisplayName(visit.patient) } : {}),
        },
        encounter: { ...encounter, id: encounter.id },
        performer: clinic.frontDesk,
        now: clinicNow(),
      });
      if (!bundle) return null;
      const response = await postTransaction(bundle);
      const saved = (response.entry ?? []).flatMap((e) => (e.resource ? [e.resource] : []));
      return saved.filter((r) => r.resourceType === "Observation") as FhirObservation[];
    },
    onSuccess: (observations, { visit }) => {
      if (!observations) return;
      patchDay(queryClient, visitDate(visit), {
        removeObservationIds: observations.flatMap((o) => (o.id ? [o.id] : [])),
        observations,
      });
      if (visit.patientId)
        void queryClient.invalidateQueries({ queryKey: vitalsKey(visit.patientId) });
      const who = visit.patient ? patientDisplayName(visit.patient) : "Patient";
      toast.success(`Vitals corrected: ${who}`);
    },
    onSettled: (_data, _error, { visit }) =>
      queryClient.invalidateQueries({ queryKey: dayVisitsKey(visitDate(visit)) }),
  });
}

// ---------------------------------------------------------------------------------------------
// Finishing a visit (spec 04 E)

export interface FinishVisitInput {
  visit: Visit;
  values: FinishVisitValues;
}

/**
 * Finishes a visit in ONE transaction: the outpatient note, today's diagnoses and medicines, the
 * follow-up request and the Encounter finished (If-Match). The visit then waits for checkout.
 * All or nothing; the caller keeps the panel open with everything typed if it fails.
 */
export function useFinishVisit() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: VISIT_MUTATION,
    mutationFn: async ({ visit, values }: FinishVisitInput) => {
      const { encounter } = visit;
      if (!encounter?.id || !visit.patientId) throw new Error("Check the patient in first.");
      if (encounter.status !== "in-progress") {
        throw new Error("Call the patient in before finishing the visit.");
      }
      const clinic = await queryClient.fetchQuery(clinicQuery);
      const bundle = buildFinishVisitTransaction({
        values,
        patient: {
          reference: `Patient/${visit.patientId}`,
          ...(visit.patient ? { display: patientDisplayName(visit.patient) } : {}),
        },
        encounter: { ...encounter, id: encounter.id },
        doctor: clinic.doctor,
        now: clinicNow(),
      });
      const response = await postTransaction(bundle);
      const saved = (response.entry ?? []).flatMap((e) => (e.resource ? [e.resource] : []));
      return {
        encounter: saved.find((r) => r.resourceType === "Encounter") as FhirEncounter | undefined,
        followUp: saved.find((r) => r.resourceType === "Appointment") as
          FhirAppointment | undefined,
        note: saved.filter((r) => r.resourceType === "DocumentReference") as FhirResource[],
      };
    },
    onSuccess: ({ encounter, followUp, note }, { visit }) => {
      patchDay(queryClient, visitDate(visit), {
        ...(encounter ? { encounter } : {}),
        ...(followUp ? { followUp } : {}),
      });
      if (followUp) void queryClient.invalidateQueries({ queryKey: FOLLOW_UPS_KEY });
      const patientId = visit.patientId!;
      if (visit.encounter?.id) {
        queryClient.setQueryData(visitNoteQuery(patientId, visit.encounter.id).queryKey, note);
      }
      // New diagnoses, medicines and the finished visit show when the patient is next opened.
      for (const part of ["conditions", "medications", "encounters"]) {
        void queryClient.invalidateQueries({
          queryKey: [...patientDetailKey(patientId), part],
          refetchType: "none",
        });
      }
      const who = visit.patient ? patientDisplayName(visit.patient) : "Patient";
      toast.success(`Visit finished: ${who}`);
      if (visit.encounter?.id) signAfterFinish(queryClient, visit.encounter.id);
    },
    onSettled: (_data, _error, { visit }) =>
      queryClient.invalidateQueries({ queryKey: dayVisitsKey(visitDate(visit)) }),
  });
}

// ---------------------------------------------------------------------------------------------
// One finished visit (checkout panel, prescription slip, counter): one request to the slip
// endpoint, which runs the visit-record batch with the server's token (spec 08 D)

export const visitRecordKey = (encounterId: string) => ["visit-record", encounterId] as const;

export function visitRecordQuery(encounterId: string) {
  return queryOptions({
    queryKey: visitRecordKey(encounterId),
    queryFn: () => getSlip(encounterId),
  });
}

/**
 * The slip opened for printing (the print page): the server records the opening (an AuditEvent)
 * and labels every opening after the first as a reprint (spec 08 D4). Never cached: each opening
 * of the page is one opening.
 */
export function printSlipQuery(encounterId: string) {
  return queryOptions({
    queryKey: [...visitRecordKey(encounterId), "print"] as const,
    queryFn: () => getSlip(encounterId, { print: true }),
    staleTime: Infinity,
    gcTime: 0,
  });
}

/**
 * Signs a visit's prescription (spec 08 E) and refreshes the slip's signature block in place
 * (without recording another print opening).
 */
export function useSignPrescription() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (encounterId: string) => signPrescription(encounterId),
    onSuccess: async (_signed, encounterId) => {
      const fresh = await queryClient.fetchQuery({
        ...visitRecordQuery(encounterId),
        staleTime: 0,
      });
      queryClient.setQueryData<VisitRecord | null>(
        [...visitRecordKey(encounterId), "print"],
        (prev) => (prev && fresh ? { ...prev, signature: fresh.signature } : prev),
      );
    },
  });
}

/**
 * Right after Finish visit (spec 08 E5): sign the prescription. A failure never undoes the
 * finished visit; the doctor sees "Not signed — tap to retry".
 */
function signAfterFinish(queryClient: QueryClient, encounterId: string): void {
  const attempt = () =>
    signPrescription(encounterId)
      .then(() => queryClient.invalidateQueries({ queryKey: visitRecordKey(encounterId) }))
      .catch(() => {
        toast.error("Not signed — tap to retry", {
          duration: Infinity,
          action: { label: "Retry", onClick: () => attempt() },
        });
      });
  void attempt();
}

// ---------------------------------------------------------------------------------------------
// Clinic settings (spec 05 E) and identity (spec 07 D), on the clinic profile

/**
 * The clinic's settings; payments read as Off until the Organization says otherwise. `enabled`
 * false skips the request (e.g. the doctor's queue, which shows nothing about payments).
 */
export function useClinicSettings(enabled = true): {
  settings: ClinicSettings;
  isPending: boolean;
} {
  const query = useQuery({ ...clinicProfileQuery, enabled });
  return { settings: readClinicSettings(query.data?.organization), isPending: query.isPending };
}

/**
 * The clinic's name, letterhead and opening hours (null hours: the fallback sessions apply).
 * Cached for the session; the shell loads it, so booking adds no request.
 */
export function useClinicProfile(enabled = true) {
  const query = useQuery({ ...clinicProfileQuery, enabled });
  const letterhead = useMemo(() => readLetterhead(query.data), [query.data]);
  const hours = useMemo(() => readHours(query.data?.location), [query.data]);
  const paymentQr = useMemo(
    () => readClinicImage(query.data?.organization, PAYMENT_QR_URL),
    [query.data],
  );
  const banner = useMemo(
    () => readClinicImage(query.data?.organization, LETTERHEAD_BANNER_URL),
    [query.data],
  );
  return {
    profile: query.data ?? null,
    letterhead,
    hours,
    paymentQr,
    banner,
    alsoClosed: query.data?.location?.availabilityExceptions ?? "",
    isPending: query.isPending,
    query,
  };
}

/** The clinic's name for headings and titles; null until loaded. */
export function useClinicName(): { name: string | null; shortName: string | null } {
  const { letterhead } = useClinicProfile();
  return {
    name: letterhead.name || null,
    shortName: letterhead.shortName || letterhead.name || null,
  };
}

/** Puts each saved resource from a transaction response back into the cached profile. */
function patchProfile(queryClient: QueryClient, saved: { resourceType?: string; id?: string }[]) {
  queryClient.setQueryData<ClinicProfile>(clinicProfileKey, (p) => {
    if (!p) return p;
    const next = { ...p };
    for (const r of saved) {
      if (r.resourceType === "Organization") next.organization = r as FhirOrganization;
      else if (r.resourceType === "Location") next.location = r as FhirLocation;
      else if (r.resourceType === "Practitioner" && r.id === p.doctor?.id) {
        next.doctor = r as FhirPractitioner;
      }
    }
    return next;
  });
}

/**
 * Saves the settings onto the Organization as it was loaded (with its version as If-Match), so a
 * change made on another device meanwhile is refused (409) instead of overwritten.
 */
export function useSaveClinicSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (settings: ClinicSettings) => {
      const { organization } =
        queryClient.getQueryData<ClinicProfile>(clinicProfileKey) ??
        (await queryClient.fetchQuery(clinicProfileQuery));
      return updateResource({
        ...withClinicSettings(organization, settings),
        id: organization.id!,
      });
    },
    onSuccess: (saved) => {
      patchProfile(queryClient, [saved]);
      toast.success("Settings saved");
    },
    onError: (error) => {
      if (isVersionConflict(error)) {
        void queryClient.invalidateQueries({ queryKey: clinicProfileKey });
      }
    },
  });
}

export interface ClinicIdentity {
  letterhead: Letterhead;
  hours: OpeningHours;
  alsoClosed: string;
}

/**
 * Saves the letterhead and opening hours: the changed resources among Organization, the doctor's
 * Practitioner and the OPD Location, in ONE transaction with ifMatch on each (spec 07 D1). A
 * version conflict fails the whole save; the profile is then reloaded.
 */
export function useSaveClinicIdentity() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ letterhead, hours, alsoClosed }: ClinicIdentity) => {
      const p =
        queryClient.getQueryData<ClinicProfile>(clinicProfileKey) ??
        (await queryClient.fetchQuery(clinicProfileQuery));
      const candidates = [
        [p.organization, withLetterhead(p.organization, letterhead)],
        ...(p.doctor ? [[p.doctor, withDoctorDetails(p.doctor, letterhead)]] : []),
        ...(p.location ? [[p.location, withHours(p.location, hours, alsoClosed)]] : []),
      ] as [VersionedRecord, VersionedRecord][];
      const changed = candidates
        .filter(([before, after]) => !sameResource(before, after))
        .map(([, after]) => after);
      if (changed.length === 0) return [];
      const response = await postTransaction(buildClinicSaveTransaction(changed));
      return (response.entry ?? []).flatMap((e) => (e.resource ? [e.resource] : []));
    },
    onSuccess: (saved) => {
      patchProfile(queryClient, saved);
      // The references' display names come from the profile.
      void queryClient.invalidateQueries({ queryKey: clinicQuery.queryKey, exact: true });
      toast.success(saved.length ? "Clinic details saved" : "Nothing changed");
    },
    onError: (error) => {
      if (isVersionConflict(error)) {
        void queryClient.invalidateQueries({ queryKey: clinicProfileKey });
      }
    },
  });
}

type VersionedRecord = { resourceType: string; id?: string; meta?: { versionId?: string } };

/**
 * Upload, replace or remove a clinic image — the payment QR or the letterhead banner (spec 07 C,
 * D). The file is re-encoded in the browser first (images.ts: never SVG, EXIF stripped, ≤ 300 KB),
 * then ONE transaction: POST Binary + PUT Organization (ifMatch) + DELETE the replaced Binary.
 */
export function useSaveClinicImage(extUrl: ClinicImageExtension) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (action: { file: Blob; title: string } | { remove: true }) => {
      const { organization } =
        queryClient.getQueryData<ClinicProfile>(clinicProfileKey) ??
        (await queryClient.fetchQuery(clinicProfileQuery));
      let bundle;
      if ("remove" in action) {
        bundle = buildRemoveClinicImageTransaction(organization, extUrl);
      } else {
        const image = await reencodeImage(action.file, extUrl === PAYMENT_QR_URL ? "qr" : "banner");
        bundle = buildClinicImageTransaction(
          organization,
          extUrl,
          { contentType: image.contentType, base64: image.base64, title: action.title },
          toClinicIso(new Date()),
          crypto.randomUUID(),
        );
      }
      const response = await postTransaction(bundle);
      return (response.entry ?? []).flatMap((e) =>
        e.resource?.resourceType === "Organization" ? [e.resource] : [],
      );
    },
    onSuccess: (saved, action) => {
      patchProfile(queryClient, saved);
      toast.success("remove" in action ? "Image removed" : "Image saved");
    },
    onError: (error) => {
      if (isVersionConflict(error)) {
        void queryClient.invalidateQueries({ queryKey: clinicProfileKey });
      }
    },
  });
}

/**
 * Upload, replace or remove the doctor's signature image (spec 08 F): re-encoded in the browser as
 * a transparent PNG (≤ 600 × 200, ≤ 100 KB), then ONE transaction — POST the restricted Binary +
 * PUT the doctor's Practitioner (ifMatch) + DELETE the replaced Binary.
 */
export function useSaveSignature() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (action: { file: Blob } | { remove: true }) => {
      const { doctor } =
        queryClient.getQueryData<ClinicProfile>(clinicProfileKey) ??
        (await queryClient.fetchQuery(clinicProfileQuery));
      if (!doctor?.id) throw new Error("The doctor's record isn't on the FHIR server yet.");
      const bundle =
        "remove" in action
          ? buildRemoveSignatureTransaction(doctor)
          : buildSignatureTransaction(
              doctor,
              await reencodeImage(action.file, "signature"),
              toClinicIso(new Date()),
              crypto.randomUUID(),
            );
      const response = await postTransaction(bundle);
      return (response.entry ?? []).flatMap((e) =>
        e.resource?.resourceType === "Practitioner" ? [e.resource] : [],
      );
    },
    onSuccess: (saved, action) => {
      patchProfile(queryClient, saved);
      toast.success("remove" in action ? "Signature removed" : "Signature saved");
    },
    onError: (error) => {
      if (isVersionConflict(error)) {
        void queryClient.invalidateQueries({ queryKey: clinicProfileKey });
      }
    },
  });
}

/** Sum of the day's balanced Invoices (amounts mode, front desk only). */
export function collectedTodayQuery(date: string) {
  const { start, end } = clinicDayBounds(date);
  return queryOptions({
    queryKey: ["visits", "invoices", date],
    queryFn: async () =>
      collectedTotal(
        (await searchBundleResources(buildInvoicesUrl(start, end))) as {
          status?: string;
          totalGross?: { value?: number; currency?: string };
        }[],
      ),
  });
}

// ---------------------------------------------------------------------------------------------
// Follow-ups to book (Appointments page) and checkout (spec 05 C)

export interface FollowUpsToBook {
  appointments: (FhirAppointment & { id: string })[];
  patients: FhirPatient[];
}

export const followUpsToBookQuery = queryOptions({
  queryKey: [...FOLLOW_UPS_KEY, "to-book"],
  queryFn: async (): Promise<FollowUpsToBook> => {
    const resources = await searchBundleResources(buildFollowUpsToBookUrl());
    const appointments = resources.filter(
      (r): r is FhirAppointment & { id: string } =>
        r.resourceType === "Appointment" && Boolean((r as FhirAppointment).id),
    );
    const patients = resources.filter((r) => r.resourceType === "Patient") as FhirPatient[];
    // HAPI drops includes that don't fit the page (see buildFollowUpsToBookUrl): fetch the rest.
    const have = new Set(patients.map((p) => p.id));
    const missing = [
      ...new Set(
        appointments.flatMap((a) => {
          const id = appointmentPatientRef(a)?.reference?.split("/").pop();
          return id && !have.has(id) ? [id] : [];
        }),
      ),
    ];
    if (missing.length) {
      const more = await searchBundleResources(buildPatientsByIdUrl(missing));
      patients.push(...(more.filter((r) => r.resourceType === "Patient") as FhirPatient[]));
    }
    return { appointments, patients };
  },
});

type Proposal = FhirAppointment & { id: string };

/** Saves several Appointments in one transaction; returns them as saved. */
async function saveAppointments(appointments: Proposal[]): Promise<Proposal[]> {
  const response = await postTransaction(buildAppointmentsTransaction(appointments));
  return (response.entry ?? []).flatMap((e) =>
    e.resource?.resourceType === "Appointment" ? [e.resource as Proposal] : [],
  );
}

/**
 * Books a proposed follow-up (from the "To book" list): one PUT with If-Match. With `supersede`
 * (the patient's older open follow-ups, spec 10a), one transaction that also closes those.
 */
export function useBookFollowUp() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      proposed: Proposal;
      supersede?: Proposal[];
      date: string;
      time: string;
    }) => {
      const clinic = await queryClient.fetchQuery(clinicQuery);
      const booked = {
        ...bookFollowUp(input.proposed, input.date, input.time, clinic),
        id: input.proposed.id,
      };
      if (input.supersede?.length) {
        await saveAppointments([booked, ...input.supersede.map(supersede)]);
        return { date: input.date };
      }
      return { saved: await updateResource(booked), date: input.date };
    },
    onSuccess: ({ date }) => {
      void queryClient.invalidateQueries({ queryKey: FOLLOW_UPS_KEY });
      void queryClient.invalidateQueries({ queryKey: dayVisitsKey(date) });
      void queryClient.invalidateQueries({ queryKey: ["visits", "day"], refetchType: "none" });
    },
  });
}

/**
 * The desk's call about a patient's proposed follow-up (spec 09c B): one PUT with If-Match, or
 * with `older` (the patient's other open follow-ups, spec 10a) one transaction recording it on
 * all of them. The saved Appointments replace the old ones in the list (declined ones leave it),
 * so nothing is refetched.
 */
export function useRecordFollowUpCall() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { proposed: Proposal; older?: Proposal[]; outcome: CallOutcome }) => {
      const now = clinicNow();
      const all = [input.proposed, ...(input.older ?? [])].map((a) => ({
        ...recordCall(a, input.outcome, now),
        id: a.id,
      }));
      if (all.length > 1) return saveAppointments(all);
      return [(await updateResource(all[0]!)) as Proposal];
    },
    onSuccess: (saved) => {
      const byId = new Map(saved.map((s) => [s.id, s]));
      queryClient.setQueryData<FollowUpsToBook>(followUpsToBookQuery.queryKey, (old) =>
        old
          ? {
              ...old,
              appointments: old.appointments.flatMap((a) => {
                const s = byId.get(a.id);
                return !s ? [a] : s.status === "proposed" ? [s] : [];
              }),
            }
          : old,
      );
    },
    // Changed on another device (or gone): show the list as it is now.
    onError: () => void queryClient.invalidateQueries({ queryKey: FOLLOW_UPS_KEY }),
  });
}

export interface CheckoutInput {
  visit: Visit;
  /** The slot chosen for the doctor's follow-up; null for "Not now". */
  slot: { date: string; time: string } | null;
  /** What the desk recorded (null when nothing is recorded). */
  payment: Payment | null;
}

/**
 * "Complete checkout" in ONE transaction: the Appointment fulfilled, the follow-up booked (when a
 * slot was chosen) and the Invoice (when payment was recorded). Optimistic: the row shows Done
 * at once and rolls back if the server refuses. The caller shows errors.
 */
export function useCheckout() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: VISIT_MUTATION,
    mutationFn: async ({ visit, slot, payment }: CheckoutInput) => {
      const encounterId = visit.encounter?.id;
      if (!encounterId || visit.stage !== "checkout") {
        throw new Error("The doctor hasn't finished this visit yet.");
      }
      const clinic = await queryClient.fetchQuery(clinicQuery);
      const proposed = visit.followUp;
      const followUp =
        slot && proposed?.id && proposed.status === "proposed"
          ? { ...bookFollowUp(proposed, slot.date, slot.time, clinic), id: proposed.id }
          : null;
      const patient =
        appointmentPatientRef(visit.appointment) ??
        (visit.patientId ? { reference: `Patient/${visit.patientId}` } : null);
      if (payment && !patient) throw new Error("The visit has no patient.");
      const invoice =
        payment && patient
          ? buildInvoice({ payment, patient, encounterId, clinic, now: clinicNow() })
          : null;
      const bundle = buildCheckoutTransaction({
        appointment: { ...visit.appointment, id: visit.id },
        followUp,
        invoice,
      });
      const response = await postTransaction(bundle);
      const saved = (response.entry ?? []).flatMap((e) => (e.resource ? [e.resource] : []));
      const appointments = saved.filter(
        (r) => r.resourceType === "Appointment",
      ) as FhirAppointment[];
      return {
        appointment: appointments.find((a) => a.id === visit.id),
        followUp: appointments.find((a) => a.id !== visit.id),
        slot,
        amount: invoice ? (payment?.amount ?? null) : null,
      };
    },
    onMutate: async ({ visit }) => {
      const date = visitDate(visit);
      const key = dayVisitsKey(date);
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<DayVisitsResult>(key);
      try {
        patchDay(queryClient, date, {
          appointment: transitionAppointment(visit.appointment, "fulfilled"),
        });
      } catch {
        // mutationFn throws the same error and the caller reports it.
      }
      return { previous, date };
    },
    onError: (_error, _input, context) => {
      if (context?.previous) queryClient.setQueryData(dayVisitsKey(context.date), context.previous);
    },
    onSuccess: ({ appointment, followUp, slot, amount }, { visit }) => {
      const date = visitDate(visit);
      patchDay(queryClient, date, {
        ...(appointment ? { appointment } : {}),
        ...(followUp ? { followUp } : {}),
      });
      if (visit.encounter?.id) {
        // Refetched when next opened (the panel is closing): no request now.
        void queryClient.invalidateQueries({
          queryKey: visitRecordKey(visit.encounter.id),
          refetchType: "none",
        });
      }
      if (followUp) void queryClient.invalidateQueries({ queryKey: FOLLOW_UPS_KEY });
      if (slot) void queryClient.invalidateQueries({ queryKey: dayVisitsKey(slot.date) });
      // "Collected today" adds this payment's amount locally: no refetch.
      if (amount !== null) {
        queryClient.setQueryData<number>(collectedTodayQuery(date).queryKey, (total) =>
          typeof total === "number" ? total + amount : total,
        );
      }
      const who = visit.patient ? patientDisplayName(visit.patient) : "Patient";
      toast.success(`Checked out: ${who}`);
    },
    onSettled: (_data, _error, { visit }) =>
      queryClient.invalidateQueries({ queryKey: dayVisitsKey(visitDate(visit)) }),
  });
}
