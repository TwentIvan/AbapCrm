import { describe, it, expect } from "vitest";
import {
  allocationWeight,
  computeResourcePlanner,
  countWorkingDays,
  dayCapacity,
  dealProbability,
  easterSunday,
  findEarliestStart,
  generatePlanningPeriods,
  italianNationalHolidays,
  rangesOverlap,
  spreadHours,
  taskRemainingHours,
  unplannedReason,
  validateAllocation,
  validateHoliday,
  validateTimeOff,
  type PlanningAllocation,
  type PlanningInput,
  type PlanningResource,
  type PlanningTask,
} from "./resource-planning";

const ORG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const R1 = "11111111-1111-4111-8111-111111111111";
const R2 = "22222222-2222-4222-8222-222222222222";
const U1 = "33333333-3333-4333-8333-333333333333";
const U2 = "44444444-4444-4444-8444-444444444444";
const P1 = "55555555-5555-4555-8555-555555555555";
const D1 = "66666666-6666-4666-8666-666666666666";

const resource = (over: Partial<PlanningResource> = {}): PlanningResource => ({
  id: R1,
  name: "Anna",
  role: "developer",
  organizationId: ORG,
  linkedUserId: U1,
  startDate: null,
  endDate: null,
  ...over,
});

const task = (over: Partial<PlanningTask> = {}): PlanningTask => ({
  id: "t1",
  title: "Task",
  projectId: P1,
  assignedTo: U1,
  status: "todo",
  priority: "medium",
  startDate: "2026-12-07",
  dueDate: "2026-12-11",
  remainingHours: 20,
  ...over,
});

const allocation = (over: Partial<PlanningAllocation> = {}): PlanningAllocation => ({
  id: "a1",
  humanResourceId: R1,
  role: null,
  organizationId: ORG,
  projectId: P1,
  projectName: "Progetto",
  dealId: null,
  startDate: "2026-12-07",
  endDate: "2026-12-11",
  hours: 10,
  status: "confirmed",
  ...over,
});

const input = (over: Partial<PlanningInput> = {}): PlanningInput => ({
  resources: [resource()],
  availability: [],
  timeOff: [],
  holidays: [],
  tasks: [],
  allocations: [],
  ...over,
});

// Lunedì 7 dicembre 2026 → settimane del 7 e del 14.
const twoWeeks = { start: "2026-12-07", end: "2026-12-21", granularity: "week" as const, scenario: "weighted" as const };

describe("calendario", () => {
  it("periodi settimanali e mensili in UTC con le etichette di prima", () => {
    expect(generatePlanningPeriods("2026-12-07", "2026-12-21", "week")).toEqual([
      { start: "2026-12-07", end: "2026-12-14", label: "7 Dic" },
      { start: "2026-12-14", end: "2026-12-21", label: "14 Dic" },
    ]);
    expect(generatePlanningPeriods("2026-11-15", "2027-01-10", "month").map((p) => [p.start, p.end, p.label])).toEqual([
      ["2026-11-15", "2026-12-01", "Nov 2026"],
      ["2026-12-01", "2027-01-01", "Dic 2026"],
      ["2027-01-01", "2027-01-10", "Gen 2027"],
    ]);
  });

  it("i giorni lavorativi escludono fine settimana e festività, anche ricorrenti", () => {
    const holidays = [
      { organizationId: ORG, date: "2026-12-08", name: "Immacolata", recurring: false },
      { organizationId: ORG, date: "2025-12-25", name: "Natale", recurring: true },
    ];
    expect(countWorkingDays("2026-12-07", "2026-12-13")).toBe(5);
    expect(countWorkingDays("2026-12-07", "2026-12-13", holidays)).toBe(4);
    expect(countWorkingDays("2026-12-21", "2026-12-27", holidays)).toBe(4); // Natale 2026 è venerdì
    const future = [{ organizationId: ORG, date: "2027-12-25", name: "Natale", recurring: true }];
    expect(countWorkingDays("2026-12-21", "2026-12-27", future)).toBe(4); // ricorrente registrata su un anno successivo
  });

  it("capacità del giorno: disponibilità più recente, festività, assenze intere o parziali, collaborazione", () => {
    const cal = {
      resource: resource({ endDate: "2026-12-31" }),
      availability: [
        { humanResourceId: R1, weeklyHours: 40, effectiveFrom: "2026-01-01", effectiveTo: null },
        { humanResourceId: R1, weeklyHours: 20, effectiveFrom: "2026-12-01", effectiveTo: null },
      ],
      timeOff: [
        { id: "o1", humanResourceId: R1, startDate: "2026-12-09", endDate: "2026-12-09", type: "vacation" as const, hoursPerDay: null },
        { id: "o2", humanResourceId: R1, startDate: "2026-12-10", endDate: "2026-12-10", type: "leave" as const, hoursPerDay: 1 },
      ],
      holidays: [{ organizationId: ORG, date: "2026-12-08", name: "Immacolata", recurring: false }],
    };
    expect(dayCapacity("2026-12-07", cal)).toEqual({ base: 4, holiday: 0, timeOff: 0, capacity: 4 });
    expect(dayCapacity("2026-12-08", cal)).toEqual({ base: 4, holiday: 4, timeOff: 0, capacity: 0 });
    expect(dayCapacity("2026-12-09", cal)).toEqual({ base: 4, holiday: 0, timeOff: 4, capacity: 0 });
    expect(dayCapacity("2026-12-10", cal)).toEqual({ base: 4, holiday: 0, timeOff: 1, capacity: 3 });
    expect(dayCapacity("2026-12-12", cal).capacity).toBe(0); // sabato
    expect(dayCapacity("2027-01-04", cal).capacity).toBe(0); // fine collaborazione
  });

  it("distribuisce le ore sui giorni disponibili, poi sui lavorativi, poi sul primo giorno", () => {
    const working = (d: string) => !["2026-12-12", "2026-12-13"].includes(d);
    expect([...spreadHours(10, "2026-12-07", "2026-12-11", (d) => d !== "2026-12-09", working).entries()]).toEqual([
      ["2026-12-07", 2.5],
      ["2026-12-08", 2.5],
      ["2026-12-10", 2.5],
      ["2026-12-11", 2.5],
    ]);
    expect(spreadHours(6, "2026-12-07", "2026-12-08", () => false, working).get("2026-12-07")).toBe(3);
    expect([...spreadHours(6, "2026-12-12", "2026-12-13", () => false, working).entries()]).toEqual([["2026-12-12", 6]]);
  });
});

describe("task e trattative", () => {
  it("ore residue e motivo di non pianificazione", () => {
    expect(taskRemainingHours({ effectiveRemainingHours: 3, remainingEffort: 10 })).toBe(3);
    expect(taskRemainingHours({ remainingEffort: 10 })).toBe(10);
    expect(taskRemainingHours({ estimatedEffort: 20, completionPercentage: 25 })).toBe(15);
    expect(taskRemainingHours({})).toBe(0);
    expect(unplannedReason({ startDate: null, dueDate: null })).toBe("no_dates");
    expect(unplannedReason({ startDate: null, dueDate: "2026-12-10" })).toBe("missing_start");
    expect(unplannedReason({ startDate: "2026-12-10", dueDate: null })).toBe("missing_due");
    expect(unplannedReason({ startDate: "2026-12-10", dueDate: "2026-12-01" })).toBe("invalid_dates");
    expect(unplannedReason({ startDate: "2026-12-01", dueDate: "2026-12-10" })).toBeNull();
  });

  it("peso delle allocazioni per scenario e probabilità della fase", () => {
    const deal = allocation({ projectId: null, dealId: D1, dealStage: "proposal", dealProbability: 40, status: "tentative" });
    expect(dealProbability("won", 10)).toBe(100);
    expect(dealProbability("lost", 90)).toBe(0);
    expect(dealProbability("closing", 140)).toBe(100);
    expect(allocationWeight(deal, "weighted")).toBe(0.4);
    expect(allocationWeight(deal, "full")).toBe(1);
    expect(allocationWeight(deal, "confirmed")).toBe(0);
    expect(allocationWeight({ ...deal, dealStage: "lost" }, "full")).toBe(0);
    expect(allocationWeight({ ...deal, dealStage: "won", status: "confirmed" }, "confirmed")).toBe(1);
    expect(allocationWeight(allocation({ status: "tentative" }), "weighted")).toBe(1);
    expect(allocationWeight(allocation({ status: "tentative" }), "confirmed")).toBe(0);
  });
});

describe("computeResourcePlanner", () => {
  it("toglie festività e assenze dalla capacità e distribuisce i task sui giorni in cui la risorsa c'è", () => {
    const out = computeResourcePlanner(
      input({
        holidays: [{ organizationId: ORG, date: "2026-12-08", name: "Immacolata", recurring: false }],
        timeOff: [{ id: "o1", humanResourceId: R1, startDate: "2026-12-09", endDate: "2026-12-09", type: "vacation", hoursPerDay: null }],
        tasks: [task({ remainingHours: 24 })],
      }),
      twoWeeks,
    );
    const [w1, w2] = out.resources[0].periods;
    expect(w1).toMatchObject({ baseCapacity: 40, holidayHours: 8, timeOffHours: 8, capacity: 24, taskDemand: 24, demand: 24, utilization: 100, status: "balanced" });
    expect(w1.tasks).toEqual([expect.objectContaining({ id: "t1", hours: 24, remaining: 24 })]);
    expect(w1.timeOff).toEqual([expect.objectContaining({ id: "o1", type: "vacation" })]);
    expect(w2).toMatchObject({ capacity: 40, demand: 0, status: "under" });
  });

  it("i task senza date (o con date incomplete) vanno in «non pianificato» e non pesano sui periodi", () => {
    const out = computeResourcePlanner(
      input({
        tasks: [
          task({ id: "t1", startDate: null, dueDate: null, remainingHours: 8 }),
          task({ id: "t2", startDate: "2026-12-07", dueDate: null, remainingHours: 4 }),
          task({ id: "t3", status: "completed", startDate: null, dueDate: null }),
          task({ id: "t4", assignedTo: U2, startDate: null, dueDate: null }),
        ],
      }),
      twoWeeks,
    );
    const r = out.resources[0];
    expect(r.periods.every((p) => p.demand === 0)).toBe(true);
    expect(r.unplanned.hours).toBe(12);
    expect(r.unplanned.tasks.map((t) => [t.id, t.reason])).toEqual([["t1", "no_dates"], ["t2", "missing_due"]]);
    expect(out.unplanned).toEqual({ hours: 12, taskCount: 2 });
  });

  it("somma le allocazioni alla domanda, quelle da trattativa pesate con la probabilità", () => {
    const allocations = [
      allocation({ id: "a1", hours: 10, status: "confirmed" }),
      allocation({ id: "a2", projectId: null, dealId: D1, dealTitle: "Rollout", dealStage: "negotiation", dealProbability: 50, hours: 20, status: "tentative" }),
    ];
    const weighted = computeResourcePlanner(input({ allocations }), twoWeeks).resources[0].periods[0];
    expect(weighted).toMatchObject({ allocationDemand: 20, tentativeDemand: 10, demand: 20, free: 20 });
    expect(weighted.allocations).toEqual([
      expect.objectContaining({ id: "a1", hours: 10, weight: 1, tentative: false }),
      expect.objectContaining({ id: "a2", label: "Trattativa: Rollout", hours: 10, weight: 0.5, tentative: true }),
    ]);
    const full = computeResourcePlanner(input({ allocations }), { ...twoWeeks, scenario: "full" }).resources[0].periods[0];
    expect(full.demand).toBe(30);
    const confirmed = computeResourcePlanner(input({ allocations }), { ...twoWeeks, scenario: "confirmed" }).resources[0].periods[0];
    expect(confirmed.demand).toBe(10);
  });

  it("segnala il sovraccarico anche quando la capacità è zero", () => {
    const out = computeResourcePlanner(
      input({
        timeOff: [{ id: "o1", humanResourceId: R1, startDate: "2026-12-07", endDate: "2026-12-11", type: "sick", hoursPerDay: null }],
        allocations: [allocation({ hours: 8 })],
      }),
      twoWeeks,
    );
    expect(out.resources[0].periods[0]).toMatchObject({ capacity: 0, demand: 8, status: "over" });
    expect(out.summary[0].overloadedCount).toBe(1);
  });

  it("le allocazioni per ruolo si confrontano con la capacità delle risorse di quel ruolo", () => {
    const out = computeResourcePlanner(
      input({
        resources: [resource(), resource({ id: R2, name: "Bruno", linkedUserId: U2, role: "Developer" })],
        allocations: [
          allocation({ id: "a1", hours: 20 }),
          allocation({ id: "a2", humanResourceId: null, role: "developer", hours: 50, status: "tentative" }),
        ],
      }),
      twoWeeks,
    );
    expect(out.roles).toHaveLength(1);
    expect(out.roles[0]).toMatchObject({ role: "developer", resourceCount: 2 });
    expect(out.roles[0].periods[0]).toMatchObject({ capacity: 80, resourceDemand: 20, roleDemand: 50, demand: 70, free: 10, status: "balanced" });
    expect(out.summary[0]).toMatchObject({ totalCapacity: 80, totalDemand: 70, roleDemand: 50, resourceCount: 2 });
  });
});

describe("findEarliestStart", () => {
  it("trova la prima settimana con abbastanza capacità libera, per ruolo, ignorando chi non basta", () => {
    const res = findEarliestStart(
      input({
        resources: [resource(), resource({ id: R2, name: "Bruno", linkedUserId: U2, role: "analyst" })],
        // Anna piena le prime due settimane, ferie la terza
        allocations: [allocation({ startDate: "2026-12-07", endDate: "2026-12-18", hours: 80 })],
        timeOff: [{ id: "o1", humanResourceId: R1, startDate: "2026-12-21", endDate: "2026-12-25", type: "vacation", hoursPerDay: null }],
      }),
      { from: "2026-12-09", hoursPerWeek: 20, weeks: 2, scenario: "weighted", role: "developer" },
    );
    expect(res.candidates).toHaveLength(1);
    expect(res.best).toMatchObject({ resourceId: R1, startDate: "2026-12-28", endDate: "2027-01-10", minFreeHoursPerWeek: 40 });
  });

  it("senza capacità sufficiente nell'orizzonte non propone date", () => {
    const res = findEarliestStart(input(), { from: "2026-12-07", hoursPerWeek: 50, weeks: 1, scenario: "weighted", horizonWeeks: 4 });
    expect(res.best).toBeNull();
    expect(res.candidates[0]).toMatchObject({ resourceId: R1, startDate: null });
  });

  it("parte dalla data indicata se è libera e sceglie la risorsa con più ore libere a parità di data", () => {
    const res = findEarliestStart(
      input({
        resources: [resource(), resource({ id: R2, name: "Bruno", linkedUserId: U2 })],
        allocations: [allocation({ hours: 30 })],
      }),
      { from: "2026-12-07", hoursPerWeek: 8, weeks: 1, scenario: "weighted" },
    );
    expect(res.best).toMatchObject({ resourceId: R2, startDate: "2026-12-07", minFreeHoursPerWeek: 40 });
    expect(res.candidates.map((c) => c.resourceId)).toEqual([R2, R1]);
  });
});

describe("validazione", () => {
  it("assenze", () => {
    expect(validateTimeOff({ humanResourceId: R1, startDate: "2026-12-07", endDate: "2026-12-08" })).toEqual({
      ok: true,
      value: { humanResourceId: R1, startDate: "2026-12-07", endDate: "2026-12-08", type: "vacation", hoursPerDay: null, notes: null },
    });
    expect(validateTimeOff({ humanResourceId: R1, startDate: "2026-12-08", endDate: "2026-12-07" }).ok).toBe(false);
    expect(validateTimeOff({ humanResourceId: R1, startDate: "2026-02-30", endDate: "2026-03-01" }).ok).toBe(false);
    expect(validateTimeOff({ humanResourceId: R1, startDate: "2026-12-07", endDate: "2026-12-07", type: "boh" }).ok).toBe(false);
    expect(validateTimeOff({ humanResourceId: R1, startDate: "2026-12-07", endDate: "2026-12-07", hoursPerDay: 30 }).ok).toBe(false);
  });

  it("festività", () => {
    expect(validateHoliday({ date: "2026-12-08", name: " Immacolata " })).toEqual({ ok: true, value: { date: "2026-12-08", name: "Immacolata", recurring: false } });
    expect(validateHoliday({ date: "2026-12-08", name: "" }).ok).toBe(false);
    expect(validateHoliday({ date: "8/12", name: "x" }).ok).toBe(false);
  });

  it("allocazioni: risorsa xor ruolo, progetto xor trattativa, periodo e ore", () => {
    const base = { humanResourceId: R1, projectId: P1, startDate: "2026-12-07", endDate: "2026-12-11", hours: 10 };
    expect(validateAllocation(base)).toMatchObject({ ok: true, value: { status: "tentative", role: null, dealId: null } });
    expect(validateAllocation({ ...base, humanResourceId: null, role: "developer" })).toMatchObject({ ok: true, value: { role: "developer" } });
    expect(validateAllocation({ ...base, role: "developer" }).ok).toBe(false);
    expect(validateAllocation({ ...base, humanResourceId: null }).ok).toBe(false);
    expect(validateAllocation({ ...base, dealId: D1 }).ok).toBe(false);
    expect(validateAllocation({ ...base, projectId: null }).ok).toBe(false);
    expect(validateAllocation({ ...base, hours: 0 }).ok).toBe(false);
    expect(validateAllocation({ ...base, status: "maybe" }).ok).toBe(false);
    expect(validateAllocation({ ...base, endDate: "2026-12-01" }).ok).toBe(false);
  });

  it("sovrapposizione di intervalli", () => {
    expect(rangesOverlap({ startDate: "2026-12-07", endDate: "2026-12-09" }, { startDate: "2026-12-09", endDate: "2026-12-10" })).toBe(true);
    expect(rangesOverlap({ startDate: "2026-12-07", endDate: "2026-12-08" }, { startDate: "2026-12-09", endDate: "2026-12-10" })).toBe(false);
  });
});

describe("festività nazionali italiane", () => {
  it("Pasqua e Lunedì dell'Angelo", () => {
    expect(easterSunday(2026)).toBe("2026-04-05");
    expect(easterSunday(2027)).toBe("2027-03-28");
    const list = italianNationalHolidays(2027);
    expect(list).toHaveLength(11);
    expect(list).toContainEqual({ date: "2027-03-29", name: "Lunedì dell'Angelo", recurring: false });
    expect(list).toContainEqual({ date: "2027-12-25", name: "Natale", recurring: true });
  });
});
