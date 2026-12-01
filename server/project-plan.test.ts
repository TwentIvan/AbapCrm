import { describe, it, expect } from "vitest";
import {
  computeSchedule,
  computeVariance,
  findCycle,
  snapshotBaseline,
  toDayKey,
  validateDependency,
  validateLag,
  type PlanDependency,
  type PlanMilestone,
  type PlanTask,
} from "./project-plan";

const A = "aaaaaaaa-0000-4000-8000-000000000001";
const B = "aaaaaaaa-0000-4000-8000-000000000002";
const C = "aaaaaaaa-0000-4000-8000-000000000003";
const D = "aaaaaaaa-0000-4000-8000-000000000004";
const M1 = "bbbbbbbb-0000-4000-8000-000000000001";

const task = (id: string, start: string | null, due: string | null, extra: Partial<PlanTask> = {}): PlanTask => ({
  id,
  title: `Task ${id.slice(-1)}`,
  status: "todo",
  milestoneId: M1,
  startDate: start,
  dueDate: due,
  estimatedHours: 8,
  ...extra,
});

const dep = (pred: string, succ: string, lagDays = 0): PlanDependency => ({
  id: `${pred.slice(-1)}-${succ.slice(-1)}`,
  predecessorTaskId: pred,
  successorTaskId: succ,
  type: "finish_to_start",
  lagDays,
});

const milestone = (start: string, end: string): PlanMilestone => ({ id: M1, name: "Rilascio", status: "planned", startDate: start, endDate: end });

describe("validateDependency", () => {
  it("accetta predecessore e successore validi, tipo fine-inizio e ritardo intero", () => {
    expect(validateDependency({ predecessorTaskId: A, successorTaskId: B, lagDays: "2" })).toEqual({
      ok: true,
      value: { predecessorTaskId: A, successorTaskId: B, type: "finish_to_start", lagDays: 2 },
    });
    expect(validateDependency({ predecessorTaskId: A, successorTaskId: B })).toMatchObject({ ok: true, value: { lagDays: 0 } });
  });

  it("rifiuta id non validi, task su se stesso, tipi diversi da fine-inizio e ritardi fuori misura", () => {
    expect(validateDependency({ predecessorTaskId: "x", successorTaskId: B })).toMatchObject({ ok: false, field: "predecessorTaskId" });
    expect(validateDependency({ predecessorTaskId: A, successorTaskId: A })).toMatchObject({ ok: false, field: "successorTaskId" });
    expect(validateDependency({ predecessorTaskId: A, successorTaskId: B, type: "start_to_start" })).toMatchObject({ ok: false, field: "type" });
    expect(validateLag(1.5)).toMatchObject({ ok: false });
    expect(validateLag(366)).toMatchObject({ ok: false });
    expect(validateLag("abc")).toMatchObject({ ok: false });
    expect(validateLag(-3)).toEqual({ ok: true, value: -3 });
  });
});

describe("findCycle", () => {
  it("trova il ciclo che chiuderebbe il nuovo legame, con il percorso", () => {
    const deps = [dep(A, B), dep(B, C)];
    expect(findCycle(deps, C, A)).toEqual([C, A, B, C]);
    expect(findCycle(deps, B, A)).toEqual([B, A, B]);
  });

  it("ammette catene e rombi senza cicli", () => {
    const deps = [dep(A, B), dep(A, C), dep(B, D)];
    expect(findCycle(deps, C, D)).toBeNull();
    expect(findCycle(deps, D, C)).toBeNull();
  });
});

describe("computeSchedule", () => {
  it("sposta il successore dopo la fine del predecessore più il ritardo, mantenendo la durata", () => {
    // A 1-5 dic, B pianificato 3-4 dic dopo A con 2 giorni di ritardo → può iniziare l'8.
    const s = computeSchedule([task(A, "2026-12-01", "2026-12-05"), task(B, "2026-12-03", "2026-12-04")], [dep(A, B, 2)]);
    const b = s.tasks.find((t) => t.taskId === B)!;
    expect(b).toMatchObject({
      earliestStart: "2026-12-08",
      forecastStart: "2026-12-08",
      forecastEnd: "2026-12-09",
      shiftDays: 5,
      violatesSequence: true,
      predecessorIds: [A],
      blockedBy: [A],
      blocked: true,
    });
    expect(s.plannedEnd).toBe("2026-12-05");
    expect(s.forecastEnd).toBe("2026-12-09");
    expect(s.shiftDays).toBe(4);
    expect(s.violationCount).toBe(1);
    expect(s.blockedCount).toBe(1);
  });

  it("propaga lo spostamento lungo la catena e prende il predecessore più tardo", () => {
    const tasks = [
      task(C, "2026-12-02", "2026-12-02"),
      task(B, "2026-12-01", "2026-12-03"),
      task(A, "2026-12-01", "2026-12-10"),
    ];
    // A → B → C e A → C.
    const s = computeSchedule(tasks, [dep(B, C), dep(A, B), dep(A, C)]);
    expect(s.order).toEqual([A, B, C]);
    const b = s.tasks.find((t) => t.taskId === B)!;
    const c = s.tasks.find((t) => t.taskId === C)!;
    expect(b).toMatchObject({ forecastStart: "2026-12-11", forecastEnd: "2026-12-13" });
    expect(c).toMatchObject({ earliestStart: "2026-12-14", forecastStart: "2026-12-14", forecastEnd: "2026-12-14", shiftDays: 12 });
  });

  it("un anticipo (ritardo negativo) consente la sovrapposizione; nessuno spostamento se il piano rispetta la sequenza", () => {
    const s = computeSchedule([task(A, "2026-12-01", "2026-12-05"), task(B, "2026-12-04", "2026-12-06")], [dep(A, B, -2)]);
    expect(s.tasks.find((t) => t.taskId === B)).toMatchObject({ earliestStart: "2026-12-04", shiftDays: 0, violatesSequence: false });
  });

  it("predecessore completato: il successore non è bloccato; i task completati non si spostano", () => {
    const s = computeSchedule(
      [task(A, "2026-12-01", "2026-12-05", { status: "completed" }), task(B, "2026-12-02", "2026-12-03", { status: "completed" })],
      [dep(A, B)],
    );
    expect(s.tasks.find((t) => t.taskId === B)).toMatchObject({ blocked: false, shiftDays: 0, violatesSequence: false, forecastStart: "2026-12-02" });
  });

  it("task senza date: non pianificati ma bloccati; i loro successori non vengono spinti", () => {
    const s = computeSchedule([task(A, null, null), task(B, "2026-12-01", "2026-12-02")], [dep(A, B)]);
    expect(s.tasks.find((t) => t.taskId === A)).toMatchObject({ unscheduled: true, forecastEnd: null });
    expect(s.tasks.find((t) => t.taskId === B)).toMatchObject({ blocked: true, earliestStart: null, shiftDays: 0 });
  });

  it("ignora legami verso task assenti e mette in coda i task di un ciclo", () => {
    const s = computeSchedule([task(A, "2026-12-01", "2026-12-01"), task(B, "2026-12-01", "2026-12-01")], [dep(A, B), dep(B, A), dep(C, A)]);
    expect(s.cyclicTaskIds.sort()).toEqual([A, B].sort());
    expect(s.order).toHaveLength(2);
  });
});

describe("baseline e scostamento", () => {
  it("fotografa milestone (ore = somma dei task) e task con date e stime", () => {
    const items = snapshotBaseline([milestone("2026-12-01", "2026-12-10")], [task(A, "2026-12-01T00:00:00.000Z", "2026-12-05"), task(B, null, null, { estimatedHours: null })]);
    expect(items).toEqual([
      { kind: "milestone", id: M1, name: "Rilascio", milestoneId: null, startDate: "2026-12-01", endDate: "2026-12-10", estimatedHours: 8 },
      { kind: "task", id: A, name: "Task 1", milestoneId: M1, startDate: "2026-12-01", endDate: "2026-12-05", estimatedHours: 8 },
      { kind: "task", id: B, name: "Task 2", milestoneId: M1, startDate: null, endDate: null, estimatedHours: null },
    ]);
  });

  it("scostamento di date dalla fine prevista dalla sequenza e di ore dalle stime", () => {
    const m = milestone("2026-12-01", "2026-12-10");
    const baseline = snapshotBaseline([m], [task(A, "2026-12-01", "2026-12-05"), task(B, "2026-12-06", "2026-12-08"), task(C, "2026-12-01", "2026-12-02")]);
    // Oggi: A slitta di 4 giorni e cresce a 12 ore, C è stato tolto, D è nuovo.
    const tasks = [task(A, "2026-12-01", "2026-12-09", { estimatedHours: 12 }), task(B, "2026-12-06", "2026-12-08"), task(D, "2026-12-03", "2026-12-04", { estimatedHours: 4 })];
    const schedule = computeSchedule(tasks, [dep(A, B)]);
    const v = computeVariance(baseline, [m], tasks, schedule);

    const item = (kind: string, id: string) => v.items.find((i) => i.kind === kind && i.id === id)!;
    expect(item("task", A)).toMatchObject({ status: "changed", endDeltaDays: 4, startDeltaDays: 0, hoursDelta: 4, late: true });
    // B: piano invariato ma la sequenza lo porta dal 10 al 12.
    expect(item("task", B)).toMatchObject({ status: "changed", forecastEnd: "2026-12-12", endDeltaDays: 4, startDeltaDays: 0, late: true });
    expect(item("task", C)).toMatchObject({ status: "removed", forecastEnd: null, late: false });
    expect(item("task", D)).toMatchObject({ status: "added", currentHours: 4 });
    // Milestone: fine 10 in baseline, spinta al 12 dai suoi task; ore 24 → 24 (12+8+4).
    expect(item("milestone", M1)).toMatchObject({ forecastEnd: "2026-12-12", endDeltaDays: 2, baselineHours: 24, currentHours: 24, hoursDelta: 0 });

    expect(v).toMatchObject({
      baselineEnd: "2026-12-10",
      forecastEnd: "2026-12-12",
      endDeltaDays: 2,
      baselineHours: 24,
      currentHours: 24,
      hoursDelta: 0,
      lateCount: 3,
      addedCount: 1,
      removedCount: 1,
    });
  });

  it("piano identico alla baseline: nessuno scostamento", () => {
    const tasks = [task(A, "2026-12-01", "2026-12-05")];
    const m = milestone("2026-12-01", "2026-12-05");
    const v = computeVariance(snapshotBaseline([m], tasks), [m], tasks, computeSchedule(tasks, []));
    expect(v.items.every((i) => i.status === "unchanged")).toBe(true);
    expect(v).toMatchObject({ endDeltaDays: 0, hoursDelta: 0, lateCount: 0 });
  });

  it("toDayKey accetta date, ISO e YYYY-MM-DD", () => {
    expect(toDayKey(new Date("2026-12-03T10:00:00Z"))).toBe("2026-12-03");
    expect(toDayKey("2026-12-03")).toBe("2026-12-03");
    expect(toDayKey(null)).toBeNull();
    expect(toDayKey("nope")).toBeNull();
  });
});
