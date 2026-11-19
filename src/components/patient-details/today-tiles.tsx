import { useQuery } from "@tanstack/react-query";

import { sourceAnchor } from "@/components/patient-details/reveal";
import { SectionError } from "@/components/patient-details/section-state";
import { Skeleton } from "@/components/ui/skeleton";
import { useTempUnit } from "@/hooks/use-temp-unit";
import { clinicDate } from "@/lib/clinic-time";
import {
  extractVitalSeries,
  formatFhirDate,
  vitalFlag,
  vitalTiles,
  type TileKey,
  type TileReading,
  type VitalFlag,
} from "@/lib/clinical";
import { vitalsQuery } from "@/lib/patient-queries";
import { celsiusToFahrenheit, type TempUnit } from "@/lib/vitals-entry";
import { cn } from "@/lib/utils";

const TILE_LABELS: Record<TileKey, { label: string; unit: string; decimals: number }> = {
  bloodPressure: { label: "BP", unit: "mmHg", decimals: 0 },
  heartRate: { label: "Heart rate", unit: "/min", decimals: 0 },
  temperature: { label: "Temp", unit: "°C", decimals: 1 },
  respiratoryRate: { label: "Resp. rate", unit: "/min", decimals: 0 },
  oxygenSaturation: { label: "SpO₂", unit: "%", decimals: 0 },
  weight: { label: "Weight", unit: "kg", decimals: 1 },
  bmi: { label: "BMI", unit: "kg/m²", decimals: 1 },
  height: { label: "Height", unit: "cm", decimals: 0 },
};

/** Values as shown on this device: temperature in its unit, everything else as stored. */
function shown(key: TileKey, reading: TileReading, tempUnit: TempUnit): number[] {
  if (key === "temperature" && tempUnit === "F") return reading.values.map(celsiusToFahrenheit);
  return reading.values;
}

function fmt(value: number, decimals: number): string {
  const f = 10 ** decimals;
  const r = Math.round(value * f) / f;
  return decimals ? r.toFixed(decimals).replace(/\.0$/, "") : String(r);
}

function flagOf(key: TileKey, reading: TileReading): VitalFlag | null {
  if (key === "bloodPressure") {
    return vitalFlag("systolic", reading.values[0]) ?? vitalFlag("diastolic", reading.values[1]);
  }
  return vitalFlag(key, reading.values[0]);
}

/** "21 Aug", with the year when it isn't this year. */
function shortDate(date: string, today: string): string {
  const full = formatFhirDate(date);
  return date.slice(0, 4) === today.slice(0, 4) ? full.replace(/ \d{4}$/, "") : full;
}

function Delta({ today, last, decimals }: { today: number[]; last: number[]; decimals: number }) {
  const parts = today.map((t, i) => t - (last[i] ?? t));
  if (parts.every((d) => Math.abs(d) < 10 ** -decimals / 2)) {
    return <span className="block text-muted-foreground">no change</span>;
  }
  return (
    <span className="block whitespace-nowrap text-foreground">
      {parts.map((d, i) => {
        const zero = Math.abs(d) < 10 ** -decimals / 2;
        return (
          <span key={i}>
            {i > 0 && " / "}
            <span aria-hidden="true">{zero ? "=" : d > 0 ? "▲" : "▼"}</span>
            <span className="sr-only">{zero ? "same" : d > 0 ? "up" : "down"} </span>
            {!zero && fmt(Math.abs(d), decimals)}
          </span>
        );
      })}
    </span>
  );
}

/**
 * Eight compact tiles under the visit header: today's value (large, flagged against the Stage 3
 * ranges) and the last visit's beneath it, with the change.
 */
export function TodayTiles({ patientId, now }: { patientId: string; now: Date }) {
  const [tempUnit] = useTempUnit();
  const query = useQuery(vitalsQuery(patientId));
  const today = clinicDate(now);

  if (query.error) {
    return (
      <SectionError
        title="Couldn't load vital signs"
        error={query.error}
        onRetry={() => void query.refetch()}
      />
    );
  }

  const tiles = query.data
    ? vitalTiles(extractVitalSeries(query.data.resources), today, (t) => clinicDate(new Date(t)))
    : null;

  return (
    <section aria-labelledby="today-vs-last">
      <h2 id="today-vs-last" className="sr-only">
        Today's vitals against the last visit
      </h2>
      <ul className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        {(tiles ?? Array.from({ length: 8 }, () => null)).map((tile, i) => {
          if (!tile) {
            return (
              <li key={i} className="rounded-lg border border-border bg-card p-3 shadow-card">
                <Skeleton className="h-3.5 w-16" />
                <Skeleton className="mt-2 h-7 w-20" />
                <Skeleton className="mt-2 h-3.5 w-24" />
              </li>
            );
          }
          const meta = TILE_LABELS[tile.key];
          const unit = tile.key === "temperature" ? `°${tempUnit}` : meta.unit;
          const flag = tile.today ? flagOf(tile.key, tile.today) : null;
          const todayValues = tile.today ? shown(tile.key, tile.today, tempUnit) : null;
          const lastValues = tile.last ? shown(tile.key, tile.last, tempUnit) : null;
          return (
            <li
              key={tile.key}
              id={sourceAnchor("vital", tile.key)}
              className={cn(
                "scroll-mt-24 rounded-lg border bg-card p-3 shadow-card",
                flag ? "border-primary/40" : "border-border",
              )}
            >
              <p className="text-sm font-medium text-muted-foreground">{meta.label}</p>
              {todayValues ? (
                <p className="mt-0.5 whitespace-nowrap font-display text-2xl leading-tight text-foreground">
                  <span className={cn(flag && "text-primary")}>
                    {todayValues.map((v) => fmt(v, meta.decimals)).join("/")}
                    {flag && (
                      <span className="ml-0.5 text-base">
                        <span aria-hidden="true">{flag === "H" ? "▲" : "▼"}</span>
                        <span className="sr-only"> ({flag === "H" ? "high" : "low"})</span>
                      </span>
                    )}
                  </span>
                  <span className="ml-1 font-sans text-sm text-muted-foreground">{unit}</span>
                </p>
              ) : (
                <p className="mt-1.5 text-base text-muted-foreground">Not taken today</p>
              )}
              <p className="mt-0.5 text-sm text-muted-foreground">
                {lastValues && tile.last ? (
                  <>
                    last {lastValues.map((v) => fmt(v, meta.decimals)).join("/")} ·{" "}
                    {shortDate(tile.last.date, today)}
                    {todayValues && (
                      <Delta today={todayValues} last={lastValues} decimals={meta.decimals} />
                    )}
                  </>
                ) : (
                  "No earlier reading"
                )}
              </p>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
