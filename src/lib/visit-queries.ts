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
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { toast } from "sonner";

import type { FhirObservation, FhirResource } from "./clinical";
import { clinicDate, clinicDayBounds } from "./clinic-time";
import {
  buildClinicUrl,
  createResource,
  getDayVisits,
  isVersionConflict,
  postTransaction,
  searchBundleResources,
  updateResource,
  type DayVisitsResult,
} from "./fhir-client";
import { buildFinishVisitTransaction, type FinishVisitValues } from "./finish-visit";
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
  buildAppointment,
  buildCheckInEncounter,
  nextToken,
  tokenValue,
  transitionAppointment,
  transitionEncounter,
  type ClinicRefs,
  type FhirAppointment,
  type FhirEncounter,
  type Reference,
  type Visit,
  type VisitType,
} from "./visits";

const REFRESH_MS = 15_000;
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

/** The clinic's doctor, OPD and organization, found once per session by identifier. */
export const clinicQuery = queryOptions({
  queryKey: ["clinic"],
  staleTime: Infinity,
  gcTime: Infinity,
  queryFn: async (): Promise<ClinicRefs> => {
    const resources = (await searchBundleResources(
      buildClinicUrl(ID_SYSTEM, ["anu-darshini-doctor", "sheikh-rahman-frontdesk"]),
    )) as {
      resourceType?: string;
      id?: string;
      identifier?: { system?: string; value?: string }[];
    }[];
    const find = (type: string) => resources.find((r) => r.resourceType === type);
    const practitioner = (value: string) =>
      resources.find(
        (r) =>
          r.resourceType === "Practitioner" &&
          r.identifier?.some((i) => i.system === ID_SYSTEM && i.value === value),
      );
    const doctor = practitioner("anu-darshini");
    const frontDesk = practitioner("sheikh-rahman");
    const location = find("Location");
    const organization = find("Organization");
    if (!doctor?.id || !frontDesk?.id || !location?.id || !organization?.id) {
      throw new Error(
        "The clinic's records aren't on the FHIR server yet. Ask the operator to run seed-clinic.",
      );
    }
    return {
      doctor: { reference: `Practitioner/${doctor.id}`, display: "Dr. Anu Darshini" },
      frontDesk: { reference: `Practitioner/${frontDesk.id}`, display: "Mr. Sheikh Rahman" },
      location: { reference: `Location/${location.id}`, display: "Swasthya Clinic OPD" },
      organization: { reference: `Organization/${organization.id}`, display: "Swasthya Clinic" },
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
    return { ...day, appointments, encounters, patients, observations };
  });
}

const visitDate = (visit: Visit) => clinicDate(visit.start ?? new Date());

// ---------------------------------------------------------------------------------------------
// Status changes

export type VisitAction =
  "check-in" | "send-to-doctor" | "call-in" | "finish" | "no-show" | "cancel";

const ACTION_DONE: Record<VisitAction, string> = {
  "check-in": "Checked in",
  "send-to-doctor": "Sent to the doctor",
  "call-in": "Called in",
  finish: "Visit finished",
  "no-show": "Marked no-show",
  cancel: "Appointment cancelled",
};

interface Planned {
  appointment?: FhirAppointment;
  encounter?: FhirEncounter;
}

/** The new Appointment/Encounter an action produces. Throws on an illegal transition. */
function plan(action: VisitAction, visit: Visit, now: Date, clinic: ClinicRefs | null): Planned {
  const { appointment, encounter } = visit;
  switch (action) {
    case "check-in": {
      if (!clinic) throw new Error("The clinic's records aren't loaded.");
      return {
        ...(appointment.status === "arrived"
          ? {}
          : { appointment: transitionAppointment(appointment, "arrived") }),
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
    case "finish":
      if (!encounter) throw new Error("Check the patient in first.");
      return {
        encounter: transitionEncounter(encounter, "finished", now),
        // Already fulfilled when an earlier finish saved only half: just finish the Encounter.
        ...(appointment.status === "fulfilled"
          ? {}
          : { appointment: transitionAppointment(appointment, "fulfilled") }),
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
    mutationFn: async ({ action, visit }: { action: VisitAction; visit: Visit }) => {
      const now = new Date();
      // Only check-in writes clinic references; the lookup is cached for the session.
      const clinic = action === "check-in" ? await queryClient.fetchQuery(clinicQuery) : null;
      const next = plan(action, visit, now, clinic);
      const date = visitDate(visit);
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
    onMutate: async ({ action, visit }) => {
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
        const next = plan(action, visit, new Date(), placeholderClinic);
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
    run: (action: VisitAction, visit: Visit) => mutation.mutate({ action, visit }),
    runAsync: (action: VisitAction, visit: Visit) => mutation.mutateAsync({ action, visit }),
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
  const now = new Date();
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
      const bundle = vitalsBundle(visit, values, clinic.frontDesk, new Date());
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
        const bundle = vitalsBundle(visit, values, performer, new Date());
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
        now: new Date(),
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
 * Encounter finished and the Appointment fulfilled (both If-Match). All or nothing; the caller
 * keeps the panel open with everything typed if it fails.
 */
export function useFinishVisit() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: VISIT_MUTATION,
    mutationFn: async ({ visit, values }: FinishVisitInput) => {
      const { encounter, appointment } = visit;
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
        appointment: { ...appointment, id: visit.id },
        doctor: clinic.doctor,
        now: new Date(),
      });
      const response = await postTransaction(bundle);
      const saved = (response.entry ?? []).flatMap((e) => (e.resource ? [e.resource] : []));
      return {
        encounter: saved.find((r) => r.resourceType === "Encounter") as FhirEncounter | undefined,
        appointment: saved.find((r) => r.resourceType === "Appointment") as
          FhirAppointment | undefined,
        note: saved.filter((r) => r.resourceType === "DocumentReference") as FhirResource[],
      };
    },
    onSuccess: ({ encounter, appointment, note }, { visit }) => {
      patchDay(queryClient, visitDate(visit), {
        ...(encounter ? { encounter } : {}),
        ...(appointment ? { appointment } : {}),
      });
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
    },
    onSettled: (_data, _error, { visit }) =>
      queryClient.invalidateQueries({ queryKey: dayVisitsKey(visitDate(visit)) }),
  });
}
