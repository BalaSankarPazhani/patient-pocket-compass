import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, LineChart as LineChartIcon, Table2 } from "lucide-react";

import { SectionError, TruncatedNote } from "@/components/patient-details/section-state";
import {
  VitalCard,
  type VitalPoint,
  type VitalsView,
} from "@/components/patient-details/vital-card";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useIsMobile } from "@/hooks/use-mobile";
import { BP_PANEL_LOINCS, SINGLE_VITALS, extractVitalSeries, hasAnyReading } from "@/lib/clinical";
import { vitalsQuery } from "@/lib/patient-queries";

interface Props {
  patientId: string;
  view: VitalsView;
  onViewChange: (view: VitalsView) => void;
}

/**
 * The full vital-sign charts (or tables). Collapsed by default at phone width. A chart shows only
 * once it has a reading, and the whole section only once any has (spec 12 C1): a new patient's
 * page has no wall of empty charts.
 */
export function VitalsSection({ patientId, view, onViewChange }: Props) {
  const query = useQuery(vitalsQuery(patientId));
  const series = query.data ? extractVitalSeries(query.data.resources) : null;
  const isMobile = useIsMobile();
  const [expanded, setExpanded] = useState<boolean | null>(null);
  const open = expanded ?? !isMobile;
  if (series && !hasAnyReading(series)) return null;

  return (
    <section>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="font-display text-2xl text-foreground">Vital-sign trends</h2>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            className="h-10 gap-1.5 px-3"
            aria-expanded={open}
            aria-controls="vital-charts"
            onClick={() => setExpanded(!open)}
          >
            <ChevronDown className={`h-4 w-4 transition-transform ${open ? "rotate-180" : ""}`} />
            {open ? "Hide charts" : "Show charts"}
          </Button>
          {open && (
            <ToggleGroup
              type="single"
              value={view}
              onValueChange={(v) => v && onViewChange(v as VitalsView)}
              variant="outline"
              aria-label="Vitals view"
              className="justify-start"
            >
              <ToggleGroupItem value="chart" aria-label="Chart view" className="gap-1.5 px-3">
                <LineChartIcon className="h-4 w-4" /> Chart
              </ToggleGroupItem>
              <ToggleGroupItem value="table" aria-label="Table view" className="gap-1.5 px-3">
                <Table2 className="h-4 w-4" /> Table
              </ToggleGroupItem>
            </ToggleGroup>
          )}
        </div>
      </div>

      {open && (
        <div id="vital-charts" className="mt-5">
          {query.error ? (
            <SectionError
              title="Couldn't load vital signs"
              error={query.error}
              onRetry={() => void query.refetch()}
            />
          ) : !series ? (
            <div className="grid gap-5 md:grid-cols-2">
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="rounded-xl border border-border bg-card p-5 shadow-card">
                  <Skeleton className="h-5 w-32" />
                  <Skeleton className="mt-2 h-3 w-20" />
                  <Skeleton className="mt-5 h-48 w-full" />
                </div>
              ))}
            </div>
          ) : (
            <div className="grid gap-5 md:grid-cols-2">
              {series.bloodPressure.length > 0 && (
                <VitalCard
                  title="Blood pressure"
                  loinc={`${BP_PANEL_LOINCS.join(" / ")} · 8480-6, 8462-4`}
                  unit={series.bloodPressure[0]?.unit ?? "mm[Hg]"}
                  view={view}
                  points={series.bloodPressure.map<VitalPoint>((r) => ({
                    date: r.date,
                    time: r.time,
                    systolic: r.systolic,
                    diastolic: r.diastolic,
                  }))}
                  series={[
                    {
                      key: "systolic",
                      label: "Systolic",
                      color: "var(--chart-1)",
                      rangeKey: "systolic",
                    },
                    {
                      key: "diastolic",
                      label: "Diastolic",
                      color: "var(--chart-2)",
                      rangeKey: "diastolic",
                    },
                  ]}
                />
              )}
              {SINGLE_VITALS.map((def) => {
                const readings = series.single[def.key];
                if (readings.length === 0) return null;
                return (
                  <VitalCard
                    key={def.key}
                    title={def.label}
                    loinc={def.loinc}
                    unit={readings[0]?.unit ?? def.defaultUnit}
                    view={view}
                    points={readings.map<VitalPoint>((r) => ({
                      date: r.date,
                      time: r.time,
                      value: r.value,
                    }))}
                    series={[
                      {
                        key: "value",
                        label: def.label,
                        color: "var(--chart-1)",
                        rangeKey: def.key,
                      },
                    ]}
                    {...(def.key === "bmi"
                      ? {
                          note: "Band: Asian cut-offs — 18.5–22.9 normal, ≥ 23 overweight, ≥ 25 obese.",
                        }
                      : {})}
                  />
                );
              })}
            </div>
          )}
          {query.data?.truncated && <TruncatedNote />}
        </div>
      )}
    </section>
  );
}
