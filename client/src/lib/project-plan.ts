// Dipendenze tra task e baseline del piano (voce 416): tipi della risposta di GET /api/projects/:id/plan,
// formattazione ed etichette in italiano.

export interface PlanDependency {
  id: string;
  predecessorTaskId: string;
  successorTaskId: string;
  type: "finish_to_start";
  lagDays: number;
}

export interface ScheduledTask {
  taskId: string;
  title: string;
  status: string;
  milestoneId: string | null;
  plannedStart: string | null;
  plannedEnd: string | null;
  earliestStart: string | null;
  forecastStart: string | null;
  forecastEnd: string | null;
  shiftDays: number;
  violatesSequence: boolean;
  predecessorIds: string[];
  successorIds: string[];
  blockedBy: string[];
  blocked: boolean;
  unscheduled: boolean;
}

export interface BaselineSummary {
  id: string;
  projectId: string;
  name: string;
  note: string | null;
  salesOrderId: string | null;
  salesOrderNumber: string | null;
  capturedAt: string;
  itemCount: number;
}

export interface VarianceItem {
  kind: "milestone" | "task";
  id: string;
  name: string;
  milestoneId: string | null;
  status: "unchanged" | "changed" | "added" | "removed";
  baselineStart: string | null;
  baselineEnd: string | null;
  currentStart: string | null;
  currentEnd: string | null;
  forecastEnd: string | null;
  startDeltaDays: number | null;
  endDeltaDays: number | null;
  baselineHours: number | null;
  currentHours: number | null;
  hoursDelta: number | null;
  late: boolean;
}

export interface PlanVariance {
  baselineEnd: string | null;
  forecastEnd: string | null;
  endDeltaDays: number | null;
  baselineHours: number;
  currentHours: number;
  hoursDelta: number;
  lateCount: number;
  addedCount: number;
  removedCount: number;
  items: VarianceItem[];
}

export interface ProjectPlan {
  projectId: string;
  projectName: string;
  dependencies: PlanDependency[];
  schedule: {
    tasks: ScheduledTask[];
    order: string[];
    plannedEnd: string | null;
    forecastEnd: string | null;
    shiftDays: number;
    blockedCount: number;
    violationCount: number;
    cyclicTaskIds: string[];
  };
  baselines: BaselineSummary[];
  baseline: BaselineSummary | null;
  variance: PlanVariance | null;
}

export const planQueryKey = (projectId: string, baselineId?: string | null) =>
  baselineId ? ["/api/projects", projectId, "plan", baselineId] : ["/api/projects", projectId, "plan"];

export const planUrl = (projectId: string, baselineId?: string | null) =>
  `/api/projects/${projectId}/plan${baselineId ? `?baselineId=${encodeURIComponent(baselineId)}` : ""}`;

/** 2026-12-05 → 05/12/2026; trattino se mancante. */
export function formatDay(day: string | null | undefined): string {
  if (!day) return "—";
  const [y, m, d] = day.slice(0, 10).split("-");
  return `${d}/${m}/${y}`;
}

/** Scostamento in giorni con segno: +3 gg, −2 gg, 0. */
export function formatDayDelta(days: number | null | undefined): string {
  if (days === null || days === undefined) return "—";
  if (days === 0) return "0";
  return `${days > 0 ? "+" : "−"}${Math.abs(days)} gg`;
}

export function formatHoursDelta(hours: number | null | undefined): string {
  if (hours === null || hours === undefined) return "—";
  if (hours === 0) return "0";
  const abs = Math.abs(hours).toLocaleString("it-IT", { maximumFractionDigits: 2 });
  return `${hours > 0 ? "+" : "−"}${abs} h`;
}

export function formatLag(lagDays: number): string {
  if (lagDays === 0) return "subito dopo";
  return lagDays > 0 ? `+${lagDays} gg` : `${lagDays} gg (anticipo)`;
}

export const VARIANCE_STATUS_LABELS: Record<VarianceItem["status"], string> = {
  unchanged: "Invariato",
  changed: "Cambiato",
  added: "Nuovo",
  removed: "Tolto",
};

/** Messaggio leggibile da un errore di apiRequest ("409: {json}"). */
export function planErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  const match = raw.match(/^\d{3}: ([\s\S]*)$/);
  if (!match) return raw;
  try {
    const body = JSON.parse(match[1]);
    return typeof body?.error === "string" ? body.error : match[1];
  } catch {
    return match[1];
  }
}

/** Dati del piano per il Gantt: legami, stato dei task e date di baseline per «milestone:id» e «task:id». */
export interface GanttPlanOverlay {
  dependencies: PlanDependency[];
  tasks: Record<
    string,
    {
      blocked: boolean;
      blockedByTitles: string[];
      violatesSequence: boolean;
      earliestStart: string | null;
      forecastEnd: string | null;
    }
  >;
  baseline: Record<string, { start: string | null; end: string | null }>;
}

/** Unisce i piani di più progetti (pagina delle milestone con il Gantt di tutti i progetti). */
export function buildGanttOverlay(plans: ProjectPlan[]): GanttPlanOverlay {
  const overlay: GanttPlanOverlay = { dependencies: [], tasks: {}, baseline: {} };
  for (const plan of plans) {
    overlay.dependencies.push(...plan.dependencies);
    const titles = new Map(plan.schedule.tasks.map((t) => [t.taskId, t.title]));
    for (const t of plan.schedule.tasks) {
      overlay.tasks[t.taskId] = {
        blocked: t.blocked,
        blockedByTitles: t.blockedBy.map((id) => titles.get(id) ?? "task"),
        violatesSequence: t.violatesSequence,
        earliestStart: t.earliestStart,
        forecastEnd: t.forecastEnd,
      };
    }
    for (const item of plan.variance?.items ?? []) {
      if (item.status === "added") continue;
      overlay.baseline[`${item.kind}:${item.id}`] = { start: item.baselineStart, end: item.baselineEnd };
    }
  }
  return overlay;
}
