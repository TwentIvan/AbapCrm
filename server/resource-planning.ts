// Voce 415: capacità e domanda del resource planner con assenze, festività e allocazioni previsionali.
// Logica pura, senza database: date di calendario YYYY-MM-DD in UTC, estremi di assenze e allocazioni inclusi,
// fine dei periodi del planner esclusa (come prima).
//
// Capacità del giorno = ore settimanali / 5 nei giorni feriali, zero nelle festività dell'organizzazione della
// risorsa e fuori dalla collaborazione, meno le assenze (giornata intera o ore al giorno).
// Domanda = ore residue dei task assegnati all'utente collegato + allocazioni sulla risorsa, distribuite sui
// giorni lavorativi in cui la risorsa c'è; le allocazioni da trattativa pesano con la probabilità della fase.
// I task senza date (o con date incomplete o incoerenti) finiscono nel contenitore «non pianificato».

export type DayKey = string;
export type Granularity = "day" | "week" | "month";
export type Scenario = "weighted" | "confirmed" | "full";
export type TimeOffType = "vacation" | "leave" | "sick" | "training" | "other";
export type AllocationStatus = "tentative" | "confirmed";
export type UnplannedReason = "no_dates" | "missing_start" | "missing_due" | "invalid_dates";

export const TIME_OFF_TYPES: readonly TimeOffType[] = ["vacation", "leave", "sick", "training", "other"];
export const ALLOCATION_STATUSES: readonly AllocationStatus[] = ["tentative", "confirmed"];
export const SCENARIOS: readonly Scenario[] = ["weighted", "confirmed", "full"];
const DEFAULT_WEEKLY_HOURS = 40;

export interface PlanningResource {
  id: string;
  name: string;
  role: string;
  skillLevel?: string | null;
  department?: string | null;
  organizationId: string;
  linkedUserId: string | null;
  startDate: DayKey | null;
  endDate: DayKey | null;
  skills?: Array<{ id: string; name: string; level: number; isPrimary: boolean }>;
}

export interface PlanningAvailability {
  humanResourceId: string;
  weeklyHours: number;
  effectiveFrom: DayKey;
  effectiveTo: DayKey | null;
}

export interface PlanningTimeOff {
  id: string;
  humanResourceId: string;
  startDate: DayKey;
  endDate: DayKey;
  type: TimeOffType;
  hoursPerDay: number | null;
}

export interface PlanningHoliday {
  organizationId: string;
  date: DayKey;
  name: string;
  recurring: boolean;
}

export interface PlanningTask {
  id: string;
  title: string;
  projectId: string | null;
  assignedTo: string | null;
  status: string;
  priority: string;
  startDate: DayKey | null;
  dueDate: DayKey | null;
  remainingHours: number;
}

export interface PlanningAllocation {
  id: string;
  humanResourceId: string | null;
  role: string | null;
  organizationId: string;
  projectId: string | null;
  projectName?: string | null;
  dealId: string | null;
  dealTitle?: string | null;
  dealStage?: string | null;
  dealProbability?: number | null;
  startDate: DayKey;
  endDate: DayKey;
  hours: number;
  status: AllocationStatus;
}

export interface PlanningInput {
  resources: PlanningResource[];
  availability: PlanningAvailability[];
  timeOff: PlanningTimeOff[];
  holidays: PlanningHoliday[];
  tasks: PlanningTask[];
  allocations: PlanningAllocation[];
}

// ---------------------------------------------------------------------------------------------------------------
// Date di calendario

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

export function isDayKey(value: unknown): value is DayKey {
  if (typeof value !== "string" || !DAY_RE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/** Giorno di calendario UTC di una data (o di una stringa ISO); null se assente o non valida. */
export function toDayKey(value: Date | string | null | undefined): DayKey | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "string" && isDayKey(value)) return value;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

export function addDays(day: DayKey, n: number): DayKey {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
}

function weekday(day: DayKey): number {
  return new Date(`${day}T00:00:00Z`).getUTCDay();
}

export function isWeekend(day: DayKey): boolean {
  const w = weekday(day);
  return w === 0 || w === 6;
}

/** Giorni da `from` a `to` inclusi. */
export function daysBetween(from: DayKey, to: DayKey): DayKey[] {
  const out: DayKey[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

export interface PlanningPeriod {
  start: DayKey; // incluso
  end: DayKey; // escluso
  label: string;
}

const MONTHS = ["Gen", "Feb", "Mar", "Apr", "Mag", "Giu", "Lug", "Ago", "Set", "Ott", "Nov", "Dic"];

/** Periodi del planner da `start` (incluso) a `end` (escluso), etichette come prima della voce 415. */
export function generatePlanningPeriods(start: DayKey, end: DayKey, granularity: Granularity): PlanningPeriod[] {
  const periods: PlanningPeriod[] = [];
  let current = start;
  while (current < end && periods.length < 1000) {
    const d = new Date(`${current}T00:00:00Z`);
    let next: DayKey;
    let label: string;
    if (granularity === "day") {
      next = addDays(current, 1);
      label = `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
    } else if (granularity === "week") {
      next = addDays(current, 7);
      label = `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
    } else {
      next = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)).toISOString().slice(0, 10);
      label = `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
    }
    if (next > end) next = end;
    periods.push({ start: current, end: next, label });
    current = next;
  }
  return periods;
}

// ---------------------------------------------------------------------------------------------------------------
// Calendario: festività, assenze, capacità del giorno

export function holidayOn(day: DayKey, holidays: readonly PlanningHoliday[]): PlanningHoliday | undefined {
  const md = day.slice(5);
  // Le ricorrenti valgono ogni anno, prima e dopo quello della data registrata.
  return holidays.find((h) => h.date === day || (h.recurring && h.date.slice(5) === md));
}

/** Giorno lavorativo dell'organizzazione: feriale e non festivo. */
export function isWorkingDay(day: DayKey, holidays: readonly PlanningHoliday[]): boolean {
  return !isWeekend(day) && !holidayOn(day, holidays);
}

/** Giorni lavorativi da `from` a `to` inclusi, festività comprese nel conto. */
export function countWorkingDays(from: DayKey, to: DayKey, holidays: readonly PlanningHoliday[] = []): number {
  let n = 0;
  for (let d = from; d <= to; d = addDays(d, 1)) if (isWorkingDay(d, holidays)) n++;
  return n;
}

/** Ore giornaliere dalla disponibilità valida nel giorno (la più recente), 40/5 se non ce n'è. */
export function dailyHoursOn(day: DayKey, availability: readonly PlanningAvailability[]): number {
  let best: PlanningAvailability | undefined;
  for (const a of availability) {
    if (a.effectiveFrom > day) continue;
    if (a.effectiveTo && a.effectiveTo < day) continue;
    if (!best || a.effectiveFrom > best.effectiveFrom) best = a;
  }
  const weekly = best ? best.weeklyHours : DEFAULT_WEEKLY_HOURS;
  return Math.max(0, weekly) / 5;
}

export interface DayCapacity {
  /** Ore contrattuali del giorno feriale (zero nel fine settimana e fuori dalla collaborazione). */
  base: number;
  /** Ore perse per festività. */
  holiday: number;
  /** Ore perse per assenze. */
  timeOff: number;
  capacity: number;
}

export interface ResourceCalendar {
  resource: PlanningResource;
  availability: PlanningAvailability[];
  timeOff: PlanningTimeOff[];
  holidays: PlanningHoliday[];
}

export function dayCapacity(day: DayKey, cal: ResourceCalendar): DayCapacity {
  const zero = { base: 0, holiday: 0, timeOff: 0, capacity: 0 };
  if (isWeekend(day)) return zero;
  const r = cal.resource;
  if ((r.startDate && day < r.startDate) || (r.endDate && day > r.endDate)) return zero;
  const base = dailyHoursOn(day, cal.availability);
  if (holidayOn(day, cal.holidays)) return { base, holiday: base, timeOff: 0, capacity: 0 };
  let off = 0;
  for (const t of cal.timeOff) {
    if (t.startDate <= day && t.endDate >= day) off += t.hoursPerDay == null ? base : t.hoursPerDay;
  }
  off = Math.min(base, off);
  return { base, holiday: 0, timeOff: off, capacity: base - off };
}

/**
 * Distribuisce `hours` sui giorni da `from` a `to` inclusi: sui giorni con capacità della risorsa se ce ne sono,
 * altrimenti sui giorni lavorativi dell'organizzazione, altrimenti tutto sul primo giorno.
 */
export function spreadHours(
  hours: number,
  from: DayKey,
  to: DayKey,
  isAvailable: (day: DayKey) => boolean,
  isWorking: (day: DayKey) => boolean,
): Map<DayKey, number> {
  const out = new Map<DayKey, number>();
  if (!(hours > 0) || to < from) return out;
  const days = daysBetween(from, to);
  let chosen = days.filter(isAvailable);
  if (chosen.length === 0) chosen = days.filter(isWorking);
  if (chosen.length === 0) chosen = [from];
  const per = hours / chosen.length;
  for (const d of chosen) out.set(d, per);
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Task e allocazioni

/** Ore residue di un task: override manuale, residuo, oppure stima × (1 − completamento). */
export function taskRemainingHours(t: {
  effectiveRemainingHours?: number | null;
  remainingEffort?: number | null;
  estimatedEffort?: number | null;
  completionPercentage?: number | null;
}): number {
  const value =
    t.effectiveRemainingHours ??
    t.remainingEffort ??
    (t.estimatedEffort || 0) * (1 - (t.completionPercentage || 0) / 100);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

/** Perché un task non si può pianificare; null se ha inizio e scadenza coerenti. */
export function unplannedReason(t: Pick<PlanningTask, "startDate" | "dueDate">): UnplannedReason | null {
  if (!t.startDate && !t.dueDate) return "no_dates";
  if (!t.startDate) return "missing_start";
  if (!t.dueDate) return "missing_due";
  if (t.dueDate < t.startDate) return "invalid_dates";
  return null;
}

/** Probabilità (0-100) della trattativa: vinta 100, persa 0, altrimenti quella della fase. */
export function dealProbability(stage: string | null | undefined, probability: number | null | undefined): number {
  if (stage === "won") return 100;
  if (stage === "lost") return 0;
  const p = Number(probability ?? 0);
  return Number.isFinite(p) ? Math.min(100, Math.max(0, p)) : 0;
}

/**
 * Peso dell'allocazione nello scenario:
 * - weighted: confermate e tentative su progetto per intero, da trattativa × probabilità della fase;
 * - confirmed: solo le confermate, e da trattativa solo se vinta;
 * - full («se vinco tutto»): tutte per intero, tranne le trattative perse.
 */
export function allocationWeight(a: PlanningAllocation, scenario: Scenario): number {
  const fromDeal = !!a.dealId;
  const probability = fromDeal ? dealProbability(a.dealStage, a.dealProbability) / 100 : 1;
  if (fromDeal && a.dealStage === "lost") return 0;
  if (scenario === "full") return 1;
  if (scenario === "confirmed") {
    if (a.status !== "confirmed") return 0;
    return fromDeal && a.dealStage !== "won" ? 0 : 1;
  }
  return probability;
}

/** Un'allocazione è previsionale (incerta) se è tentativa o su una trattativa non ancora vinta. */
export function isTentative(a: PlanningAllocation): boolean {
  return a.status === "tentative" || (!!a.dealId && a.dealStage !== "won");
}

function allocationLabel(a: PlanningAllocation): string {
  if (a.dealId) return a.dealTitle ? `Trattativa: ${a.dealTitle}` : "Trattativa";
  return a.projectName ?? "Progetto";
}

const sameRole = (a: string | null | undefined, b: string | null | undefined) =>
  !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();

// ---------------------------------------------------------------------------------------------------------------
// Carico giornaliero delle risorse

interface LoadItem {
  kind: "task" | "allocation";
  id: string;
  tentative: boolean;
  days: Map<DayKey, number>;
}

export interface ResourceLoad {
  calendar: ResourceCalendar;
  capacityOn(day: DayKey): DayCapacity;
  items: LoadItem[];
  tasks: PlanningTask[];
  unplanned: Array<PlanningTask & { reason: UnplannedReason }>;
}

function groupBy<T>(rows: readonly T[], key: (row: T) => string | null | undefined): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const row of rows) {
    const k = key(row);
    if (!k) continue;
    const list = out.get(k);
    if (list) list.push(row);
    else out.set(k, [row]);
  }
  return out;
}

export function buildResourceLoads(input: PlanningInput, scenario: Scenario): ResourceLoad[] {
  const availability = groupBy(input.availability, (a) => a.humanResourceId);
  const timeOff = groupBy(input.timeOff, (t) => t.humanResourceId);
  const holidays = groupBy(input.holidays, (h) => h.organizationId);
  const tasksByUser = groupBy(
    input.tasks.filter((t) => t.status !== "completed" && t.remainingHours > 0),
    (t) => t.assignedTo,
  );
  const allocations = groupBy(input.allocations, (a) => a.humanResourceId);

  return input.resources.map((resource) => {
    const calendar: ResourceCalendar = {
      resource,
      availability: availability.get(resource.id) ?? [],
      timeOff: timeOff.get(resource.id) ?? [],
      holidays: holidays.get(resource.organizationId) ?? [],
    };
    const cache = new Map<DayKey, DayCapacity>();
    const capacityOn = (day: DayKey) => {
      let c = cache.get(day);
      if (!c) {
        c = dayCapacity(day, calendar);
        cache.set(day, c);
      }
      return c;
    };
    const isAvailable = (day: DayKey) => capacityOn(day).capacity > 0;
    const isWorking = (day: DayKey) => isWorkingDay(day, calendar.holidays);

    const items: LoadItem[] = [];
    const tasks: PlanningTask[] = [];
    const unplanned: ResourceLoad["unplanned"] = [];
    for (const t of resource.linkedUserId ? tasksByUser.get(resource.linkedUserId) ?? [] : []) {
      const reason = unplannedReason(t);
      if (reason) {
        unplanned.push({ ...t, reason });
        continue;
      }
      tasks.push(t);
      items.push({ kind: "task", id: t.id, tentative: false, days: spreadHours(t.remainingHours, t.startDate!, t.dueDate!, isAvailable, isWorking) });
    }
    for (const a of allocations.get(resource.id) ?? []) {
      const weight = allocationWeight(a, scenario);
      if (weight <= 0) continue;
      items.push({ kind: "allocation", id: a.id, tentative: isTentative(a), days: spreadHours(a.hours * weight, a.startDate, a.endDate, isAvailable, isWorking) });
    }
    return { calendar, capacityOn, items, tasks, unplanned };
  });
}

function sumInRange(days: Map<DayKey, number>, start: DayKey, end: DayKey): number {
  let total = 0;
  days.forEach((h, d) => {
    if (d >= start && d < end) total += h;
  });
  return total;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

export type LoadStatus = "unavailable" | "under" | "balanced" | "over";

export function loadStatus(capacity: number, demand: number): { utilization: number; status: LoadStatus } {
  if (capacity <= 0) return { utilization: demand > 0 ? 999 : 0, status: demand > 0 ? "over" : "unavailable" };
  const utilization = (demand / capacity) * 100;
  return { utilization, status: utilization > 100 ? "over" : utilization >= 70 ? "balanced" : "under" };
}

// ---------------------------------------------------------------------------------------------------------------
// Planner

export interface PlannerOptions {
  start: DayKey;
  end: DayKey; // escluso
  granularity: Granularity;
  scenario: Scenario;
}

export function computeResourcePlanner(input: PlanningInput, opts: PlannerOptions) {
  const periods = generatePlanningPeriods(opts.start, opts.end, opts.granularity);
  const loads = buildResourceLoads(input, opts.scenario);
  const allocationsById = new Map(input.allocations.map((a) => [a.id, a]));
  const tasksById = new Map(input.tasks.map((t) => [t.id, t]));

  const resources = loads.map((load) => {
    const r = load.calendar.resource;
    const periodsData = periods.map((p) => {
      let base = 0;
      let holiday = 0;
      let timeOff = 0;
      let capacity = 0;
      for (let d = p.start; d < p.end; d = addDays(d, 1)) {
        const c = load.capacityOn(d);
        base += c.base;
        holiday += c.holiday;
        timeOff += c.timeOff;
        capacity += c.capacity;
      }
      let taskDemand = 0;
      let allocationDemand = 0;
      let tentativeDemand = 0;
      const periodTasks: Array<Record<string, unknown>> = [];
      const periodAllocations: Array<Record<string, unknown>> = [];
      for (const item of load.items) {
        const hours = sumInRange(item.days, p.start, p.end);
        if (hours <= 0) continue;
        if (item.tentative) tentativeDemand += hours;
        if (item.kind === "task") {
          taskDemand += hours;
          const t = tasksById.get(item.id)!;
          periodTasks.push({
            id: t.id,
            title: t.title,
            projectId: t.projectId,
            remaining: round1(t.remainingHours),
            hours: round1(hours),
            status: t.status,
            priority: t.priority,
          });
        } else {
          allocationDemand += hours;
          const a = allocationsById.get(item.id)!;
          periodAllocations.push({
            id: a.id,
            label: allocationLabel(a),
            projectId: a.projectId,
            dealId: a.dealId,
            status: a.status,
            tentative: item.tentative,
            weight: allocationWeight(a, opts.scenario),
            hours: round1(hours),
          });
        }
      }
      const periodTimeOff = load.calendar.timeOff
        .filter((t) => t.startDate < p.end && t.endDate >= p.start)
        .map((t) => ({ id: t.id, type: t.type, startDate: t.startDate, endDate: t.endDate, hoursPerDay: t.hoursPerDay }));
      const demand = taskDemand + allocationDemand;
      const { utilization, status } = loadStatus(capacity, demand);
      return {
        start: p.start,
        end: p.end,
        label: p.label,
        baseCapacity: round1(base),
        holidayHours: round1(holiday),
        timeOffHours: round1(timeOff),
        capacity: round1(capacity),
        taskDemand: round1(taskDemand),
        allocationDemand: round1(allocationDemand),
        tentativeDemand: round1(tentativeDemand),
        demand: round1(demand),
        free: round1(Math.max(0, capacity - demand)),
        utilization: Math.round(utilization),
        status,
        tasks: periodTasks,
        allocations: periodAllocations,
        timeOff: periodTimeOff,
      };
    });
    const unplannedHours = load.unplanned.reduce((s, t) => s + t.remainingHours, 0);
    return {
      id: r.id,
      name: r.name,
      role: r.role,
      skillLevel: r.skillLevel ?? null,
      department: r.department ?? null,
      organizationId: r.organizationId,
      skills: r.skills ?? [],
      periods: periodsData,
      unplanned: {
        hours: round1(unplannedHours),
        tasks: load.unplanned.map((t) => ({
          id: t.id,
          title: t.title,
          projectId: t.projectId,
          remaining: round1(t.remainingHours),
          status: t.status,
          priority: t.priority,
          reason: t.reason,
        })),
      },
    };
  });

  // Domanda per ruolo: allocazioni senza risorsa, confrontate con la capacità libera delle risorse di quel ruolo.
  const roleAllocations = input.allocations.filter((a) => !a.humanResourceId && a.role);
  const roleNames = new Map<string, string>();
  for (const a of roleAllocations) {
    const key = a.role!.trim().toLowerCase();
    if (!roleNames.has(key)) roleNames.set(key, a.role!.trim());
  }
  const roles = Array.from(roleNames.entries()).map(([key, role]) => {
    const own = roleAllocations.filter((a) => a.role!.trim().toLowerCase() === key);
    const members = resources.filter((r) => sameRole(r.role, role));
    const ownDays = own.map((a) => {
      const holidays = input.holidays.filter((h) => h.organizationId === a.organizationId);
      const isWorking = (d: DayKey) => isWorkingDay(d, holidays);
      return {
        allocation: a,
        days: spreadHours(a.hours * allocationWeight(a, opts.scenario), a.startDate, a.endDate, isWorking, isWorking),
      };
    });
    return {
      role,
      resourceCount: members.length,
      periods: periods.map((p, idx) => {
        const capacity = members.reduce((s, r) => s + r.periods[idx].capacity, 0);
        const resourceDemand = members.reduce((s, r) => s + r.periods[idx].demand, 0);
        const roleDemand = ownDays.reduce((s, o) => s + sumInRange(o.days, p.start, p.end), 0);
        const demand = resourceDemand + roleDemand;
        const { utilization, status } = loadStatus(capacity, demand);
        return {
          label: p.label,
          start: p.start,
          end: p.end,
          capacity: round1(capacity),
          resourceDemand: round1(resourceDemand),
          roleDemand: round1(roleDemand),
          demand: round1(demand),
          free: round1(Math.max(0, capacity - demand)),
          utilization: Math.round(utilization),
          status,
        };
      }),
      allocations: own.map((a) => ({
        id: a.id,
        label: allocationLabel(a),
        startDate: a.startDate,
        endDate: a.endDate,
        hours: a.hours,
        status: a.status,
        weight: allocationWeight(a, opts.scenario),
      })),
    };
  });

  const summary = periods.map((p, idx) => {
    const totalCapacity = resources.reduce((s, r) => s + r.periods[idx].capacity, 0);
    const roleDemand = roles.reduce((s, r) => s + r.periods[idx].roleDemand, 0);
    const totalDemand = resources.reduce((s, r) => s + r.periods[idx].demand, 0) + roleDemand;
    return {
      label: p.label,
      start: p.start,
      end: p.end,
      totalCapacity: round1(totalCapacity),
      totalDemand: round1(totalDemand),
      totalTimeOff: round1(resources.reduce((s, r) => s + r.periods[idx].timeOffHours, 0)),
      tentativeDemand: round1(resources.reduce((s, r) => s + r.periods[idx].tentativeDemand, 0)),
      roleDemand: round1(roleDemand),
      avgUtilization: totalCapacity > 0 ? Math.round((totalDemand / totalCapacity) * 100) : 0,
      overloadedCount: resources.filter((r) => r.periods[idx].status === "over").length,
      resourceCount: resources.length,
    };
  });

  return {
    scenario: opts.scenario,
    periods: periods.map((p) => p.label),
    resources,
    roles,
    summary,
    unplanned: {
      hours: round1(resources.reduce((s, r) => s + r.unplanned.hours, 0)),
      taskCount: resources.reduce((s, r) => s + r.unplanned.tasks.length, 0),
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// «Quando posso iniziare un nuovo progetto»

export interface EarliestStartOptions {
  from: DayKey;
  hoursPerWeek: number;
  weeks: number;
  scenario: Scenario;
  role?: string | null;
  resourceIds?: string[] | null;
  horizonWeeks?: number;
}

/**
 * Prima data, per ogni risorsa candidata, da cui per `weeks` settimane consecutive la capacità libera
 * (capacità − domanda della settimana) basta per `hoursPerWeek`. Si prova `from` e poi ogni lunedì successivo
 * fino all'orizzonte (52 settimane). La migliore è la più vicina; a parità, quella con più ore libere.
 */
export function findEarliestStart(input: PlanningInput, opts: EarliestStartOptions) {
  const horizon = opts.horizonWeeks ?? 52;
  const candidates = input.resources.filter((r) => {
    if (opts.resourceIds && opts.resourceIds.length > 0) return opts.resourceIds.includes(r.id);
    if (opts.role) return sameRole(r.role, opts.role);
    return true;
  });
  const loads = buildResourceLoads({ ...input, resources: candidates }, opts.scenario);

  const starts: DayKey[] = [opts.from];
  const dow = weekday(opts.from);
  let monday = addDays(opts.from, (8 - dow) % 7 || 7);
  while (starts.length <= horizon) {
    starts.push(monday);
    monday = addDays(monday, 7);
  }

  const results = loads.map((load) => {
    const r = load.calendar.resource;
    const weekFree = new Map<DayKey, number>();
    const freeOfWeek = (weekStart: DayKey) => {
      let free = weekFree.get(weekStart);
      if (free === undefined) {
        const weekEnd = addDays(weekStart, 7);
        let capacity = 0;
        for (let d = weekStart; d < weekEnd; d = addDays(d, 1)) capacity += load.capacityOn(d).capacity;
        const demand = load.items.reduce((s, item) => s + sumInRange(item.days, weekStart, weekEnd), 0);
        free = Math.max(0, capacity - demand);
        weekFree.set(weekStart, free);
      }
      return free;
    };
    for (const start of starts) {
      const weeks = Array.from({ length: opts.weeks }, (_, i) => freeOfWeek(addDays(start, i * 7)));
      if (weeks.every((f) => f + 1e-9 >= opts.hoursPerWeek)) {
        return {
          resourceId: r.id,
          name: r.name,
          role: r.role,
          startDate: start,
          endDate: addDays(start, opts.weeks * 7 - 1),
          minFreeHoursPerWeek: round1(Math.min(...weeks)),
        };
      }
    }
    return { resourceId: r.id, name: r.name, role: r.role, startDate: null, endDate: null, minFreeHoursPerWeek: null };
  });

  const found = results.filter((r) => r.startDate);
  found.sort((a, b) =>
    a.startDate! < b.startDate! ? -1 : a.startDate! > b.startDate! ? 1 : (b.minFreeHoursPerWeek ?? 0) - (a.minFreeHoursPerWeek ?? 0),
  );
  return {
    from: opts.from,
    hoursPerWeek: opts.hoursPerWeek,
    weeks: opts.weeks,
    scenario: opts.scenario,
    horizonWeeks: horizon,
    best: found[0] ?? null,
    candidates: [...found, ...results.filter((r) => !r.startDate)],
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Validazione degli input delle route

export type Validation<T> = { ok: true; value: T } | { ok: false; error: string };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID_RE.test(v);

const optionalText = (v: unknown): string | null | undefined => {
  if (v === undefined) return undefined;
  if (v === null) return null;
  if (typeof v !== "string") return undefined;
  const t = v.trim();
  return t ? t.slice(0, 2000) : null;
};

export interface TimeOffValue {
  humanResourceId: string;
  startDate: DayKey;
  endDate: DayKey;
  type: TimeOffType;
  hoursPerDay: number | null;
  notes: string | null;
}

export function validateTimeOff(body: any): Validation<TimeOffValue> {
  if (!body || typeof body !== "object") return { ok: false, error: "Corpo della richiesta non valido" };
  if (!isUuid(body.humanResourceId)) return { ok: false, error: "Risorsa (humanResourceId) obbligatoria" };
  if (!isDayKey(body.startDate) || !isDayKey(body.endDate)) return { ok: false, error: "Date dal/al obbligatorie (YYYY-MM-DD)" };
  if (body.endDate < body.startDate) return { ok: false, error: "La data di fine precede quella di inizio" };
  const type = body.type ?? "vacation";
  if (!TIME_OFF_TYPES.includes(type)) return { ok: false, error: `Tipo di assenza non valido (${TIME_OFF_TYPES.join(", ")})` };
  let hoursPerDay: number | null = null;
  if (body.hoursPerDay !== undefined && body.hoursPerDay !== null && body.hoursPerDay !== "") {
    hoursPerDay = Number(body.hoursPerDay);
    if (!Number.isFinite(hoursPerDay) || hoursPerDay <= 0 || hoursPerDay > 24) {
      return { ok: false, error: "Ore al giorno tra 0 e 24 (vuoto = giornata intera)" };
    }
  }
  return {
    ok: true,
    value: { humanResourceId: body.humanResourceId, startDate: body.startDate, endDate: body.endDate, type, hoursPerDay, notes: optionalText(body.notes) ?? null },
  };
}

export interface HolidayValue {
  date: DayKey;
  name: string;
  recurring: boolean;
}

export function validateHoliday(body: any): Validation<HolidayValue> {
  if (!body || typeof body !== "object") return { ok: false, error: "Corpo della richiesta non valido" };
  if (!isDayKey(body.date)) return { ok: false, error: "Data obbligatoria (YYYY-MM-DD)" };
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name) return { ok: false, error: "Nome della festività obbligatorio" };
  if (body.recurring !== undefined && typeof body.recurring !== "boolean") return { ok: false, error: "recurring deve essere true o false" };
  return { ok: true, value: { date: body.date, name: name.slice(0, 200), recurring: body.recurring ?? false } };
}

export interface AllocationValue {
  humanResourceId: string | null;
  role: string | null;
  projectId: string | null;
  dealId: string | null;
  startDate: DayKey;
  endDate: DayKey;
  hours: number;
  status: AllocationStatus;
  notes: string | null;
}

export function validateAllocation(body: any): Validation<AllocationValue> {
  if (!body || typeof body !== "object") return { ok: false, error: "Corpo della richiesta non valido" };
  const humanResourceId = body.humanResourceId ?? null;
  const role = typeof body.role === "string" && body.role.trim() ? body.role.trim().slice(0, 100) : null;
  if (humanResourceId !== null && !isUuid(humanResourceId)) return { ok: false, error: "Risorsa (humanResourceId) non valida" };
  if ((humanResourceId === null) === (role === null)) return { ok: false, error: "Indicare una risorsa oppure un ruolo (non entrambi)" };
  const projectId = body.projectId ?? null;
  const dealId = body.dealId ?? null;
  if (projectId !== null && !isUuid(projectId)) return { ok: false, error: "Progetto (projectId) non valido" };
  if (dealId !== null && !isUuid(dealId)) return { ok: false, error: "Trattativa (dealId) non valida" };
  if ((projectId === null) === (dealId === null)) return { ok: false, error: "Indicare un progetto oppure una trattativa (non entrambi)" };
  if (!isDayKey(body.startDate) || !isDayKey(body.endDate)) return { ok: false, error: "Periodo obbligatorio (startDate e endDate, YYYY-MM-DD)" };
  if (body.endDate < body.startDate) return { ok: false, error: "La data di fine precede quella di inizio" };
  const hours = Number(body.hours);
  if (!Number.isFinite(hours) || hours <= 0 || hours > 100000) return { ok: false, error: "Ore positive obbligatorie" };
  const status = body.status ?? "tentative";
  if (!ALLOCATION_STATUSES.includes(status)) return { ok: false, error: "Stato non valido (tentative o confirmed)" };
  return {
    ok: true,
    value: {
      humanResourceId,
      role: humanResourceId ? null : role,
      projectId,
      dealId,
      startDate: body.startDate,
      endDate: body.endDate,
      hours: Math.round(hours * 100) / 100,
      status,
      notes: optionalText(body.notes) ?? null,
    },
  };
}

/** Due intervalli di giorni (estremi inclusi) si sovrappongono. */
export function rangesOverlap(a: { startDate: DayKey; endDate: DayKey }, b: { startDate: DayKey; endDate: DayKey }): boolean {
  return a.startDate <= b.endDate && b.startDate <= a.endDate;
}

// ---------------------------------------------------------------------------------------------------------------
// Festività nazionali italiane

/** Domenica di Pasqua (algoritmo di Meeus/Jones/Butcher). */
export function easterSunday(year: number): DayKey {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** Festività nazionali italiane dell'anno: a data fissa (ricorrenti) e Lunedì dell'Angelo (solo quell'anno). */
export function italianNationalHolidays(year: number): HolidayValue[] {
  const fixed: Array<[string, string]> = [
    ["01-01", "Capodanno"],
    ["01-06", "Epifania"],
    ["04-25", "Festa della Liberazione"],
    ["05-01", "Festa del Lavoro"],
    ["06-02", "Festa della Repubblica"],
    ["08-15", "Ferragosto"],
    ["11-01", "Ognissanti"],
    ["12-08", "Immacolata Concezione"],
    ["12-25", "Natale"],
    ["12-26", "Santo Stefano"],
  ];
  const y = String(year).padStart(4, "0");
  return [
    ...fixed.map(([md, name]) => ({ date: `${y}-${md}`, name, recurring: true })),
    { date: addDays(easterSunday(year), 1), name: "Lunedì dell'Angelo", recurring: false },
  ].sort((a, b) => (a.date < b.date ? -1 : 1));
}
