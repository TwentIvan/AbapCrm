// Voce 416: dipendenze tra task e baseline del piano. Logica pura, senza database.
// - Dipendenze fine-inizio con ritardo in giorni di calendario (negativo = anticipo), controllo dei cicli.
// - Sequenza: passata in avanti sui task in ordine topologico; un task non parte prima della fine prevista dei suoi
//   predecessori più il ritardo, la sua durata (inizio → scadenza) resta la stessa. Task bloccati = con almeno un
//   predecessore non completato.
// - Baseline: fotografia di date e stime di milestone e task; scostamento di date (in giorni) e ore rispetto al piano
//   corrente, con la fine prevista dalla sequenza.
// Date di calendario YYYY-MM-DD in UTC.

import type { ProjectBaselineItem } from "@shared/schema";

export type DayKey = string;

export const DEPENDENCY_TYPES = ["finish_to_start"] as const;
export type DependencyType = (typeof DEPENDENCY_TYPES)[number];
export const MAX_LAG_DAYS = 365;

export interface PlanTask {
  id: string;
  title: string;
  status: string;
  milestoneId: string | null;
  startDate: DayKey | null;
  dueDate: DayKey | null;
  estimatedHours: number | null;
}

export interface PlanMilestone {
  id: string;
  name: string;
  status: string;
  startDate: DayKey | null;
  endDate: DayKey | null;
}

export interface PlanDependency {
  id: string;
  predecessorTaskId: string;
  successorTaskId: string;
  type: DependencyType;
  lagDays: number;
}

export interface DependencyValue {
  predecessorTaskId: string;
  successorTaskId: string;
  type: DependencyType;
  lagDays: number;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID.test(v);

/** Data di calendario da Date, stringa ISO o YYYY-MM-DD; null se mancante o non valida. */
export function toDayKey(value: unknown): DayKey | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "string" && DAY.test(value)) return value;
  const d = value instanceof Date ? value : new Date(String(value));
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 10);
}

export function dayNumber(day: DayKey): number {
  const [y, m, d] = day.split("-").map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / 86_400_000);
}

export function fromDayNumber(n: number): DayKey {
  return new Date(n * 86_400_000).toISOString().slice(0, 10);
}

export const addDays = (day: DayKey, days: number): DayKey => fromDayNumber(dayNumber(day) + days);
export const diffDays = (a: DayKey, b: DayKey): number => dayNumber(a) - dayNumber(b);

const isDone = (status: string) => status === "completed";

// ---------------------------------------------------------------------------------------------------------------
// Validazione e cicli

export type ValidationResult<T> = { ok: true; value: T } | { ok: false; error: string; field?: string };

export function validateDependency(body: any): ValidationResult<DependencyValue> {
  if (!body || typeof body !== "object") return { ok: false, error: "Corpo della richiesta non valido" };
  if (!isUuid(body.predecessorTaskId)) return { ok: false, error: "Task predecessore non valido", field: "predecessorTaskId" };
  if (!isUuid(body.successorTaskId)) return { ok: false, error: "Task successore non valido", field: "successorTaskId" };
  if (body.predecessorTaskId.toLowerCase() === body.successorTaskId.toLowerCase()) {
    return { ok: false, error: "Un task non può dipendere da se stesso", field: "successorTaskId" };
  }
  const type = body.type ?? "finish_to_start";
  if (!DEPENDENCY_TYPES.includes(type)) return { ok: false, error: "Tipo di dipendenza non supportato (solo fine-inizio)", field: "type" };
  const lag = validateLag(body.lagDays);
  if (!lag.ok) return lag;
  return {
    ok: true,
    value: { predecessorTaskId: body.predecessorTaskId, successorTaskId: body.successorTaskId, type, lagDays: lag.value },
  };
}

export function validateLag(raw: unknown): ValidationResult<number> {
  if (raw === undefined || raw === null || raw === "") return { ok: true, value: 0 };
  const n = typeof raw === "string" ? Number(raw) : raw;
  if (typeof n !== "number" || !Number.isInteger(n) || Math.abs(n) > MAX_LAG_DAYS) {
    return { ok: false, error: `Ritardo in giorni interi tra -${MAX_LAG_DAYS} e ${MAX_LAG_DAYS}`, field: "lagDays" };
  }
  return { ok: true, value: n };
}

/**
 * Ciclo che si formerebbe aggiungendo il legame predecessore → successore: percorso di task dal predecessore
 * al predecessore passando per il successore (es. [A, B, C, A]); null se il legame è ammesso.
 */
export function findCycle(
  dependencies: Array<Pick<PlanDependency, "predecessorTaskId" | "successorTaskId">>,
  predecessorTaskId: string,
  successorTaskId: string,
): string[] | null {
  if (predecessorTaskId === successorTaskId) return [predecessorTaskId, predecessorTaskId];
  const next = new Map<string, string[]>();
  for (const d of dependencies) {
    const list = next.get(d.predecessorTaskId) ?? [];
    list.push(d.successorTaskId);
    next.set(d.predecessorTaskId, list);
  }
  // Visita in ampiezza dal successore: se si raggiunge il predecessore, il nuovo legame chiude un ciclo.
  const parent = new Map<string, string | null>([[successorTaskId, null]]);
  const queue = [successorTaskId];
  while (queue.length) {
    const current = queue.shift()!;
    if (current === predecessorTaskId) {
      const path: string[] = [];
      for (let n: string | null = current; n !== null; n = parent.get(n) ?? null) path.unshift(n);
      return [predecessorTaskId, ...path];
    }
    for (const n of next.get(current) ?? []) {
      if (!parent.has(n)) {
        parent.set(n, current);
        queue.push(n);
      }
    }
  }
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// Sequenza dei task

export interface ScheduledTask {
  taskId: string;
  title: string;
  status: string;
  milestoneId: string | null;
  plannedStart: DayKey | null;
  plannedEnd: DayKey | null;
  /** Primo giorno consentito dai predecessori (fine prevista + ritardo + 1); null senza predecessori datati. */
  earliestStart: DayKey | null;
  /** Inizio e fine previsti rispettando la sequenza (uguali al piano se nessun predecessore lo spinge). */
  forecastStart: DayKey | null;
  forecastEnd: DayKey | null;
  /** Giorni di cui la sequenza sposta in avanti il task rispetto al piano (0 se non spostato). */
  shiftDays: number;
  /** Il piano fa iniziare il task prima di quanto la sequenza consenta. */
  violatesSequence: boolean;
  predecessorIds: string[];
  successorIds: string[];
  /** Predecessori non ancora completati. */
  blockedBy: string[];
  blocked: boolean;
  unscheduled: boolean;
}

export interface PlanSchedule {
  tasks: ScheduledTask[];
  /** Ordine topologico degli id (i task dei cicli, che non dovrebbero esistere, in coda). */
  order: string[];
  plannedEnd: DayKey | null;
  forecastEnd: DayKey | null;
  shiftDays: number;
  blockedCount: number;
  violationCount: number;
  /** Task che si trovano in un ciclo (dati incoerenti, non creabili dalle route). */
  cyclicTaskIds: string[];
}

export function computeSchedule(tasks: PlanTask[], dependencies: PlanDependency[]): PlanSchedule {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const deps = dependencies.filter((d) => byId.has(d.predecessorTaskId) && byId.has(d.successorTaskId));
  const incoming = new Map<string, PlanDependency[]>();
  const outgoing = new Map<string, PlanDependency[]>();
  for (const t of tasks) {
    incoming.set(t.id, []);
    outgoing.set(t.id, []);
  }
  for (const d of deps) {
    incoming.get(d.successorTaskId)!.push(d);
    outgoing.get(d.predecessorTaskId)!.push(d);
  }

  // Kahn, a parità nell'ordine di ingresso.
  const indegree = new Map(tasks.map((t) => [t.id, incoming.get(t.id)!.length]));
  const queue = tasks.filter((t) => indegree.get(t.id) === 0).map((t) => t.id);
  const order: string[] = [];
  while (queue.length) {
    const id = queue.shift()!;
    order.push(id);
    for (const d of outgoing.get(id)!) {
      const left = indegree.get(d.successorTaskId)! - 1;
      indegree.set(d.successorTaskId, left);
      if (left === 0) queue.push(d.successorTaskId);
    }
  }
  const placed = new Set(order);
  const cyclicTaskIds = tasks.filter((t) => !placed.has(t.id)).map((t) => t.id);
  order.push(...cyclicTaskIds);

  const result = new Map<string, ScheduledTask>();
  for (const id of order) {
    const t = byId.get(id)!;
    const plannedStart = toDayKey(t.startDate);
    const plannedEnd = toDayKey(t.dueDate);
    const dated = !!plannedStart && !!plannedEnd && dayNumber(plannedEnd) >= dayNumber(plannedStart);
    const done = isDone(t.status);

    let earliest: number | null = null;
    for (const d of incoming.get(id)!) {
      const pred = result.get(d.predecessorTaskId);
      const predEnd = pred?.forecastEnd ?? pred?.plannedEnd ?? null;
      if (!predEnd) continue;
      const allowed = dayNumber(predEnd) + d.lagDays + 1;
      if (earliest === null || allowed > earliest) earliest = allowed;
    }

    let forecastStart = dated ? plannedStart : null;
    let forecastEnd = dated ? plannedEnd : null;
    let shiftDays = 0;
    let violatesSequence = false;
    if (dated && earliest !== null) {
      const start = dayNumber(plannedStart!);
      if (start < earliest) {
        violatesSequence = !done;
        // I task completati restano dove sono: la loro data è un fatto, non una previsione.
        if (!done) {
          shiftDays = earliest - start;
          forecastStart = fromDayNumber(earliest);
          forecastEnd = fromDayNumber(dayNumber(plannedEnd!) + shiftDays);
        }
      }
    }

    const blockedBy = done
      ? []
      : incoming.get(id)!.map((d) => d.predecessorTaskId).filter((p) => !isDone(byId.get(p)!.status));

    result.set(id, {
      taskId: id,
      title: t.title,
      status: t.status,
      milestoneId: t.milestoneId,
      plannedStart: dated ? plannedStart : null,
      plannedEnd: dated ? plannedEnd : null,
      earliestStart: earliest === null ? null : fromDayNumber(earliest),
      forecastStart,
      forecastEnd,
      shiftDays,
      violatesSequence,
      predecessorIds: incoming.get(id)!.map((d) => d.predecessorTaskId),
      successorIds: outgoing.get(id)!.map((d) => d.successorTaskId),
      blockedBy,
      blocked: blockedBy.length > 0,
      unscheduled: !dated,
    });
  }

  const scheduled = tasks.map((t) => result.get(t.id)!);
  const maxDay = (days: Array<DayKey | null>) => {
    const ns = days.filter((d): d is DayKey => !!d).map(dayNumber);
    return ns.length ? fromDayNumber(Math.max(...ns)) : null;
  };
  const plannedEnd = maxDay(scheduled.map((s) => s.plannedEnd));
  const forecastEnd = maxDay(scheduled.map((s) => s.forecastEnd));
  return {
    tasks: scheduled,
    order,
    plannedEnd,
    forecastEnd,
    shiftDays: plannedEnd && forecastEnd ? diffDays(forecastEnd, plannedEnd) : 0,
    blockedCount: scheduled.filter((s) => s.blocked).length,
    violationCount: scheduled.filter((s) => s.violatesSequence).length,
    cyclicTaskIds,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Baseline e scostamento

export function snapshotBaseline(milestones: PlanMilestone[], tasks: PlanTask[]): ProjectBaselineItem[] {
  return [
    ...milestones.map((m) => ({
      kind: "milestone" as const,
      id: m.id,
      name: m.name,
      milestoneId: null,
      startDate: toDayKey(m.startDate),
      endDate: toDayKey(m.endDate),
      estimatedHours: sumHours(tasks.filter((t) => t.milestoneId === m.id)),
    })),
    ...tasks.map((t) => ({
      kind: "task" as const,
      id: t.id,
      name: t.title,
      milestoneId: t.milestoneId,
      startDate: toDayKey(t.startDate),
      endDate: toDayKey(t.dueDate),
      estimatedHours: t.estimatedHours ?? null,
    })),
  ];
}

function sumHours(tasks: PlanTask[]): number | null {
  const withHours = tasks.filter((t) => t.estimatedHours !== null && t.estimatedHours !== undefined);
  return withHours.length ? round2(withHours.reduce((s, t) => s + (t.estimatedHours ?? 0), 0)) : null;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export type VarianceStatus = "unchanged" | "changed" | "added" | "removed";

export interface VarianceItem {
  kind: "milestone" | "task";
  id: string;
  name: string;
  milestoneId: string | null;
  status: VarianceStatus;
  baselineStart: DayKey | null;
  baselineEnd: DayKey | null;
  currentStart: DayKey | null;
  currentEnd: DayKey | null;
  /** Fine prevista dalla sequenza (task) o fine della milestone spinta dai suoi task, se più tarda. */
  forecastEnd: DayKey | null;
  startDeltaDays: number | null;
  /** Fine prevista meno fine in baseline (positivo = in ritardo). */
  endDeltaDays: number | null;
  baselineHours: number | null;
  currentHours: number | null;
  hoursDelta: number | null;
  late: boolean;
}

export interface PlanVariance {
  baselineEnd: DayKey | null;
  forecastEnd: DayKey | null;
  endDeltaDays: number | null;
  baselineHours: number;
  currentHours: number;
  hoursDelta: number;
  lateCount: number;
  addedCount: number;
  removedCount: number;
  items: VarianceItem[];
}

export function computeVariance(
  baseline: ProjectBaselineItem[],
  milestones: PlanMilestone[],
  tasks: PlanTask[],
  schedule: PlanSchedule,
): PlanVariance {
  const current = snapshotBaseline(milestones, tasks);
  const forecastByTask = new Map(schedule.tasks.map((s) => [s.taskId, s.forecastEnd]));
  const forecastOf = (item: ProjectBaselineItem): DayKey | null => {
    if (item.kind === "task") return forecastByTask.get(item.id) ?? item.endDate;
    // Milestone: la sua fine o, se più tarda, la fine prevista dei suoi task.
    const ends = [item.endDate, ...schedule.tasks.filter((s) => s.milestoneId === item.id).map((s) => s.forecastEnd)];
    const ns = ends.filter((d): d is DayKey => !!d).map(dayNumber);
    return ns.length ? fromDayNumber(Math.max(...ns)) : null;
  };
  const key = (i: { kind: string; id: string }) => `${i.kind}:${i.id}`;
  const base = new Map(baseline.map((i) => [key(i), i]));
  const now = new Map(current.map((i) => [key(i), i]));

  const delta = (a: DayKey | null, b: DayKey | null) => (a && b ? diffDays(a, b) : null);
  const items: VarianceItem[] = [];
  for (const b of baseline) {
    const c = now.get(key(b));
    const forecastEnd = c ? forecastOf(c) : null;
    const endDeltaDays = c ? delta(forecastEnd, b.endDate) : null;
    const startDeltaDays = c ? delta(c.startDate, b.startDate) : null;
    const hoursDelta = c && c.estimatedHours !== null && b.estimatedHours !== null ? round2(c.estimatedHours - b.estimatedHours) : null;
    const changed =
      !!c &&
      (startDeltaDays !== 0 || endDeltaDays !== 0 || (hoursDelta !== null && hoursDelta !== 0) ||
        (c.estimatedHours === null) !== (b.estimatedHours === null) ||
        (c.startDate === null) !== (b.startDate === null) || (c.endDate === null) !== (b.endDate === null));
    items.push({
      kind: b.kind,
      id: b.id,
      name: c?.name ?? b.name,
      milestoneId: c?.milestoneId ?? b.milestoneId,
      status: !c ? "removed" : changed ? "changed" : "unchanged",
      baselineStart: b.startDate,
      baselineEnd: b.endDate,
      currentStart: c?.startDate ?? null,
      currentEnd: c?.endDate ?? null,
      forecastEnd,
      startDeltaDays,
      endDeltaDays,
      baselineHours: b.estimatedHours,
      currentHours: c?.estimatedHours ?? null,
      hoursDelta,
      late: endDeltaDays !== null && endDeltaDays > 0,
    });
  }
  for (const c of current) {
    if (base.has(key(c))) continue;
    items.push({
      kind: c.kind,
      id: c.id,
      name: c.name,
      milestoneId: c.milestoneId,
      status: "added",
      baselineStart: null,
      baselineEnd: null,
      currentStart: c.startDate,
      currentEnd: c.endDate,
      forecastEnd: forecastOf(c),
      startDeltaDays: null,
      endDeltaDays: null,
      baselineHours: null,
      currentHours: c.estimatedHours,
      hoursDelta: null,
      late: false,
    });
  }

  const ends = (list: Array<DayKey | null>) => {
    const ns = list.filter((d): d is DayKey => !!d).map(dayNumber);
    return ns.length ? fromDayNumber(Math.max(...ns)) : null;
  };
  // Fine del piano: la più tarda tra milestone e task (in baseline e prevista oggi).
  const baselineEnd = ends(baseline.map((b) => b.endDate));
  const forecastEnd = ends(current.map((c) => forecastOf(c)));
  // Ore: somma delle stime dei task (le milestone le ripeterebbero).
  const hoursOf = (list: ProjectBaselineItem[]) =>
    round2(list.filter((i) => i.kind === "task").reduce((s, i) => s + (i.estimatedHours ?? 0), 0));
  const baselineHours = hoursOf(baseline);
  const currentHours = hoursOf(current);
  return {
    baselineEnd,
    forecastEnd,
    endDeltaDays: delta(forecastEnd, baselineEnd),
    baselineHours,
    currentHours,
    hoursDelta: round2(currentHours - baselineHours),
    lateCount: items.filter((i) => i.late).length,
    addedCount: items.filter((i) => i.status === "added").length,
    removedCount: items.filter((i) => i.status === "removed").length,
    items,
  };
}
