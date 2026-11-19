import { useState } from "react";

import {
  patientDisplayName,
  patientInitials,
  patientPhotoSrc,
  type FhirPatient,
} from "@/lib/patient";
import { cn } from "@/lib/utils";

const SIZES = {
  sm: { px: 40, className: "h-10 w-10 text-sm" },
  lg: { px: 64, className: "h-16 w-16 text-lg" },
} as const;

/**
 * A patient's round photo (lazy-loaded, fixed size so rows never shift), or their initials when
 * there is no photo or it fails to load. Used on the queue, appointments, patients list (40 px)
 * and the patient header (64 px).
 */
export function PatientAvatar({
  patient,
  size = "sm",
  className,
}: {
  patient: FhirPatient | null;
  size?: keyof typeof SIZES;
  className?: string;
}) {
  const src = patient ? patientPhotoSrc(patient) : null;
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const { px, className: sizeClass } = SIZES[size];
  const base = cn("shrink-0 rounded-full", sizeClass, className);

  if (src && failedSrc !== src) {
    return (
      <img
        src={src}
        alt={patient ? patientDisplayName(patient) : ""}
        width={px}
        height={px}
        loading="lazy"
        decoding="async"
        onError={() => setFailedSrc(src)}
        className={cn(base, "bg-accent object-cover")}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className={cn(
        base,
        "flex items-center justify-center bg-accent font-mono font-medium text-accent-foreground",
      )}
    >
      {patient ? patientInitials(patient) : "?"}
    </span>
  );
}
