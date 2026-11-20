import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";

import { useTempUnit } from "@/hooks/use-temp-unit";
import { clinicDate } from "@/lib/clinic-time";
import {
  extractVitalSeries,
  groupConditionRows,
  groupLabs,
  toConditionRows,
  toMedicationRows,
  toSmokingStatus,
  vitalTiles,
} from "@/lib/clinical";
import {
  conditionsQuery,
  labsQuery,
  medicationsQuery,
  patientQuery,
  smokingStatusQuery,
  vitalsQuery,
} from "@/lib/patient-queries";
import { checkDuringVisit, type Reminder } from "@/lib/reminders";

/**
 * "Check during this visit" reminders for a patient, from the queries the patient page has
 * already made (same keys). `reminders` is null until everything has loaded; `failed` names the
 * sources that didn't load. `reuse`: use what is cached without refetching when this mounts
 * (Finish visit opens minutes after the page loaded; it must not add requests).
 */
export function useReminders(patientId: string, now: Date, { reuse = false } = {}) {
  const [tempUnit] = useTempUnit();
  const opts = reuse ? { refetchOnMount: false } : {};
  const patient = useQuery({ ...patientQuery(patientId), ...opts });
  const conditions = useQuery({ ...conditionsQuery(patientId), ...opts });
  const medications = useQuery({ ...medicationsQuery(patientId), ...opts });
  const labs = useQuery({ ...labsQuery(patientId), ...opts });
  const vitals = useQuery({ ...vitalsQuery(patientId), ...opts });
  const smoking = useQuery({ ...smokingStatusQuery(patientId), ...opts });
  const today = clinicDate(now);

  const sources = [
    ["patient", patient],
    ["conditions", conditions],
    ["medications", medications],
    ["labs", labs],
    ["vitals", vitals],
    ["smoking status", smoking],
  ] as const;
  const failed = sources.filter(([, q]) => q.error).map(([name]) => name);

  const reminders = useMemo<Reminder[] | null>(() => {
    if (!patient.data || !conditions.data || !medications.data || !labs.data) return null;
    if (!vitals.data || !smoking.data) return null;
    return checkDuringVisit({
      today,
      birthDate: patient.data.birthDate,
      problems: groupConditionRows(toConditionRows(conditions.data.resources)).problems,
      medications: toMedicationRows(medications.data.resources).filter(
        (m) => m.status === "active",
      ),
      labs: groupLabs(labs.data),
      tiles: vitalTiles(extractVitalSeries(vitals.data.resources), today, (t) =>
        clinicDate(new Date(t)),
      ),
      smoking: toSmokingStatus(smoking.data),
      tempUnit,
    });
  }, [
    patient.data,
    conditions.data,
    medications.data,
    labs.data,
    vitals.data,
    smoking.data,
    today,
    tempUnit,
  ]);

  return { reminders, failed };
}
