import { describe, it, expect } from "vitest";
import express from "express";
import request from "supertest";
import { registerProjectPlanRoutes, type BaselineRow, type DependencyRow, type PlanData, type ProjectPlanStore } from "./project-plan-routes";
import type { PlanTask } from "./project-plan";

const ORG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER_ORG = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const USER = "22222222-2222-4222-8222-222222222222";
const P1 = "33333333-3333-4333-8333-333333333333";
const P2 = "44444444-4444-4444-8444-444444444444";
const P_OTHER = "55555555-5555-4555-8555-555555555555";
const M1 = "66666666-6666-4666-8666-666666666666";
const T1 = "77777777-0000-4000-8000-000000000001";
const T2 = "77777777-0000-4000-8000-000000000002";
const T3 = "77777777-0000-4000-8000-000000000003";
const T_P2 = "77777777-0000-4000-8000-000000000004";
const T_OTHER = "77777777-0000-4000-8000-000000000005";
const SO = "88888888-8888-4888-8888-888888888888";
const SO_OTHER = "99999999-9999-4999-8999-999999999999";
const MISSING = "12345678-1234-4234-8234-123456789012";
const NOW = new Date("2026-12-01T10:00:00Z");

const task = (id: string, start: string, due: string, extra: Partial<PlanTask> = {}): PlanTask => ({
  id,
  title: `Task ${id.slice(-1)}`,
  status: "todo",
  milestoneId: M1,
  startDate: start,
  dueDate: due,
  estimatedHours: 8,
  ...extra,
});

function memoryStore() {
  const plans = new Map<string, { org: string; plan: PlanData }>([
    [P1, {
      org: ORG,
      plan: {
        project: { id: P1, name: "Portale" },
        milestones: [{ id: M1, name: "Rilascio", status: "planned", startDate: "2026-12-01", endDate: "2026-12-10" }],
        tasks: [task(T1, "2026-12-01", "2026-12-05"), task(T2, "2026-12-03", "2026-12-04"), task(T3, "2026-12-06", "2026-12-08")],
        dependencies: [],
      },
    }],
    [P2, { org: ORG, plan: { project: { id: P2, name: "Vuoto" }, milestones: [], tasks: [task(T_P2, "2026-12-01", "2026-12-02", { milestoneId: null })], dependencies: [] } }],
    [P_OTHER, { org: OTHER_ORG, plan: { project: { id: P_OTHER, name: "Altro" }, milestones: [], tasks: [task(T_OTHER, "2026-12-01", "2026-12-02")], dependencies: [] } }],
  ]);
  const deps: DependencyRow[] = [];
  const baselines: BaselineRow[] = [];
  let seq = 0;
  const newId = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`;
  const projectOfTask = (id: string) => [...plans.values()].find((p) => p.plan.tasks.some((t) => t.id === id));
  const deps0 = (org: string, projectId: string) =>
    deps.filter((d) => d.organizationId === org && d.projectId === projectId).map(({ organizationId, projectId: _p, createdAt, ...d }) => d);

  const store: ProjectPlanStore = {
    loadPlan: async (org, projectId) => {
      const p = plans.get(projectId);
      if (!p || p.org !== org) return null;
      return { ...p.plan, dependencies: deps0(org, projectId) };
    },
    findTask: async (org, id) => {
      const p = projectOfTask(id);
      return p && p.org === org ? { id, projectId: p.plan.project.id } : null;
    },
    getDependency: async (org, id) => deps.find((d) => d.id === id && d.organizationId === org) ?? null,
    createDependency: async (org, _user, value) => {
      const row: DependencyRow = { ...value, id: newId(), organizationId: org, projectId: projectOfTask(value.successorTaskId)!.plan.project.id, createdAt: NOW.toISOString() };
      deps.push(row);
      return row;
    },
    updateDependencyLag: async (org, id, lagDays) => {
      const d = deps.find((x) => x.id === id && x.organizationId === org);
      if (!d) return null;
      d.lagDays = lagDays;
      return d;
    },
    deleteDependency: async (org, id) => {
      const i = deps.findIndex((x) => x.id === id && x.organizationId === org);
      if (i < 0) return false;
      deps.splice(i, 1);
      return true;
    },
    listBaselines: async (org, projectId) =>
      baselines.filter((b) => b.organizationId === org && b.projectId === projectId).sort((a, b) => b.capturedAt.localeCompare(a.capturedAt)),
    getBaseline: async (org, projectId, id) => baselines.find((b) => b.id === id && b.organizationId === org && b.projectId === projectId) ?? null,
    createBaseline: async (org, _user, value) => {
      const row: BaselineRow = {
        ...value,
        id: newId(),
        organizationId: org,
        salesOrderNumber: value.salesOrderId ? "OV-2026-007" : null,
        capturedAt: new Date(NOW.getTime() + seq * 1000).toISOString(),
      };
      baselines.push(row);
      return row;
    },
    deleteBaseline: async (org, projectId, id) => {
      const i = baselines.findIndex((b) => b.id === id && b.organizationId === org && b.projectId === projectId);
      if (i < 0) return false;
      baselines.splice(i, 1);
      return true;
    },
    findSalesOrder: async (org, id) => (org === ORG && id === SO ? { id: SO, orderNumber: "OV-2026-007" } : null),
  };
  return { store, plans, deps, baselines };
}

function appWith(store: ProjectPlanStore, opts: { authenticated?: boolean } = {}) {
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => {
    req.isAuthenticated = () => opts.authenticated !== false;
    req.user = opts.authenticated === false ? undefined : { id: USER };
    next();
  });
  registerProjectPlanRoutes(app, store, { now: () => NOW, isOrganizationMember: async (_u, org) => org === ORG });
  return app;
}

const post = (app: express.Express, path: string, body: unknown) => request(app).post(path).set("X-Organization-Id", ORG).send(body as object);

describe("POST /api/task-dependencies", () => {
  it("crea il legame fine-inizio e il piano sposta il successore e lo segna bloccato", async () => {
    const m = memoryStore();
    const app = appWith(m.store);
    const res = await post(app, "/api/task-dependencies", { predecessorTaskId: T1, successorTaskId: T2, lagDays: 1 });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ predecessorTaskId: T1, successorTaskId: T2, type: "finish_to_start", lagDays: 1, projectId: P1 });

    const plan = await request(app).get(`/api/projects/${P1}/plan`).set("X-Organization-Id", ORG);
    expect(plan.status).toBe(200);
    expect(plan.body.dependencies).toHaveLength(1);
    const t2 = plan.body.schedule.tasks.find((t: any) => t.taskId === T2);
    expect(t2).toMatchObject({ earliestStart: "2026-12-07", forecastStart: "2026-12-07", forecastEnd: "2026-12-08", blocked: true, blockedBy: [T1], violatesSequence: true });
    expect(plan.body.schedule).toMatchObject({ blockedCount: 1, violationCount: 1, forecastEnd: "2026-12-08" });
    expect(plan.body.baseline).toBeNull();
    expect(plan.body.variance).toBeNull();
  });

  it("409 per un legame doppio o che chiude un ciclo, con il percorso", async () => {
    const m = memoryStore();
    const app = appWith(m.store);
    await post(app, "/api/task-dependencies", { predecessorTaskId: T1, successorTaskId: T2 });
    await post(app, "/api/task-dependencies", { predecessorTaskId: T2, successorTaskId: T3 });
    const dup = await post(app, "/api/task-dependencies", { predecessorTaskId: T1, successorTaskId: T2 });
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe("duplicate");
    const cycle = await post(app, "/api/task-dependencies", { predecessorTaskId: T3, successorTaskId: T1 });
    expect(cycle.status).toBe(409);
    expect(cycle.body).toMatchObject({ code: "cycle", cycle: [T3, T1, T2, T3] });
    expect(cycle.body.error).toContain("Task 3 → Task 1 → Task 2 → Task 3");
    expect(m.deps).toHaveLength(2);
  });

  it("400 per input non validi o task di progetti diversi; 404 per task di altre organizzazioni", async () => {
    const app = appWith(memoryStore().store);
    expect((await post(app, "/api/task-dependencies", { predecessorTaskId: T1, successorTaskId: T1 })).status).toBe(400);
    expect((await post(app, "/api/task-dependencies", { predecessorTaskId: T1, successorTaskId: T2, lagDays: 1000 })).status).toBe(400);
    expect((await post(app, "/api/task-dependencies", { predecessorTaskId: T1, successorTaskId: T2, type: "start_to_start" })).status).toBe(400);
    const diff = await post(app, "/api/task-dependencies", { predecessorTaskId: T1, successorTaskId: T_P2 });
    expect(diff.status).toBe(400);
    expect(diff.body.code).toBe("different_projects");
    expect((await post(app, "/api/task-dependencies", { predecessorTaskId: T1, successorTaskId: T_OTHER })).status).toBe(404);
    expect((await post(app, "/api/task-dependencies", { predecessorTaskId: MISSING, successorTaskId: T1 })).status).toBe(404);
  });

  it("409 anche se il vincolo univoco del database scatta per un inserimento concorrente", async () => {
    const m = memoryStore();
    m.store.createDependency = async () => { throw Object.assign(new Error("dup"), { code: "23505" }); };
    const res = await post(appWith(m.store), "/api/task-dependencies", { predecessorTaskId: T1, successorTaskId: T2 });
    expect(res.status).toBe(409);
  });
});

describe("PATCH e DELETE /api/task-dependencies/:id", () => {
  it("modifica il ritardo ed elimina il legame; 404 fuori organizzazione o inesistente", async () => {
    const m = memoryStore();
    const app = appWith(m.store);
    const { body: created } = await post(app, "/api/task-dependencies", { predecessorTaskId: T1, successorTaskId: T2 });

    const patched = await request(app).patch(`/api/task-dependencies/${created.id}`).set("X-Organization-Id", ORG).send({ lagDays: -2 });
    expect(patched.status).toBe(200);
    expect(patched.body.lagDays).toBe(-2);
    expect((await request(app).patch(`/api/task-dependencies/${created.id}`).set("X-Organization-Id", ORG).send({ lagDays: 2.5 })).status).toBe(400);
    expect((await request(app).patch(`/api/task-dependencies/${created.id}`).set("X-Organization-Id", ORG).send({})).status).toBe(400);
    expect((await request(app).patch(`/api/task-dependencies/${MISSING}`).set("X-Organization-Id", ORG).send({ lagDays: 1 })).status).toBe(404);
    expect((await request(app).patch(`/api/task-dependencies/${created.id}`).set("X-Organization-Id", OTHER_ORG).send({ lagDays: 1 })).status).toBe(404);

    expect((await request(app).delete(`/api/task-dependencies/${created.id}`).set("X-Organization-Id", ORG)).status).toBe(204);
    expect((await request(app).delete(`/api/task-dependencies/${created.id}`).set("X-Organization-Id", ORG)).status).toBe(404);
    expect(m.deps).toHaveLength(0);
  });
});

describe("baseline del progetto", () => {
  it("fotografa il piano all'ordine e misura lo scostamento di date e ore nel piano", async () => {
    const m = memoryStore();
    const app = appWith(m.store);
    const created = await post(app, `/api/projects/${P1}/baselines`, { salesOrderId: SO, note: "Piano firmato" });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ name: "Ordine OV-2026-007", note: "Piano firmato", salesOrderId: SO, salesOrderNumber: "OV-2026-007", itemCount: 4 });
    expect(created.body.items.map((i: any) => `${i.kind}:${i.id}`)).toEqual([`milestone:${M1}`, `task:${T1}`, `task:${T2}`, `task:${T3}`]);

    // Dopo l'ordine: T1 cresce a 12 ore e T3 viene messo in sequenza dopo T1 con 3 giorni di ritardo.
    const p1 = m.plans.get(P1)!.plan;
    p1.tasks[0] = { ...p1.tasks[0], estimatedHours: 12 };
    await post(app, "/api/task-dependencies", { predecessorTaskId: T1, successorTaskId: T3, lagDays: 3 });

    const plan = await request(app).get(`/api/projects/${P1}/plan`).set("X-Organization-Id", ORG);
    expect(plan.status).toBe(200);
    expect(plan.body.baseline).toMatchObject({ id: created.body.id, name: "Ordine OV-2026-007" });
    expect(plan.body.baselines).toHaveLength(1);
    expect(plan.body.variance).toMatchObject({ baselineEnd: "2026-12-10", forecastEnd: "2026-12-11", endDeltaDays: 1, baselineHours: 24, currentHours: 28, hoursDelta: 4 });
    const t3 = plan.body.variance.items.find((i: any) => i.id === T3);
    expect(t3).toMatchObject({ baselineEnd: "2026-12-08", forecastEnd: "2026-12-11", endDeltaDays: 3, late: true });
  });

  it("nome predefinito con la data, scelta della baseline, elenco ed eliminazione", async () => {
    const m = memoryStore();
    const app = appWith(m.store);
    const first = await post(app, `/api/projects/${P1}/baselines`, {});
    expect(first.body.name).toBe("Baseline del 01/12/2026");
    const second = await post(app, `/api/projects/${P1}/baselines`, { name: "  Ripianificazione  " });
    expect(second.body.name).toBe("Ripianificazione");

    const list = await request(app).get(`/api/projects/${P1}/baselines`).set("X-Organization-Id", ORG);
    expect(list.body.map((b: any) => b.id)).toEqual([second.body.id, first.body.id]);
    expect(list.body[0].items).toBeUndefined();

    const chosen = await request(app).get(`/api/projects/${P1}/plan?baselineId=${first.body.id}`).set("X-Organization-Id", ORG);
    expect(chosen.body.baseline.id).toBe(first.body.id);
    expect((await request(app).get(`/api/projects/${P1}/plan?baselineId=${MISSING}`).set("X-Organization-Id", ORG)).status).toBe(404);

    const one = await request(app).get(`/api/projects/${P1}/baselines/${first.body.id}`).set("X-Organization-Id", ORG);
    expect(one.status).toBe(200);
    expect(one.body.items).toHaveLength(4);
    expect((await request(app).get(`/api/projects/${P2}/baselines/${first.body.id}`).set("X-Organization-Id", ORG)).status).toBe(404);

    expect((await request(app).delete(`/api/projects/${P1}/baselines/${first.body.id}`).set("X-Organization-Id", ORG)).status).toBe(204);
    expect((await request(app).delete(`/api/projects/${P1}/baselines/${first.body.id}`).set("X-Organization-Id", ORG)).status).toBe(404);
    expect(m.baselines).toHaveLength(1);
  });

  it("404 per progetti o ordini di altre organizzazioni, 400 per input non validi, 409 senza nulla da fotografare", async () => {
    const m = memoryStore();
    const app = appWith(m.store);
    expect((await post(app, `/api/projects/${P_OTHER}/baselines`, {})).status).toBe(404);
    expect((await post(app, `/api/projects/${P1}/baselines`, { salesOrderId: SO_OTHER })).status).toBe(404);
    expect((await post(app, `/api/projects/${P1}/baselines`, { salesOrderId: "x" })).status).toBe(400);
    expect((await post(app, `/api/projects/${P1}/baselines`, { name: "x".repeat(201) })).status).toBe(400);
    expect((await post(app, `/api/projects/${P1}/baselines`, { note: 5 })).status).toBe(400);
    m.plans.get(P2)!.plan.tasks = [];
    const empty = await post(app, `/api/projects/${P2}/baselines`, {});
    expect(empty.status).toBe(409);
    expect(empty.body.code).toBe("empty_plan");
    expect(m.baselines).toHaveLength(0);
  });
});

describe("GET /api/projects/:id/plan", () => {
  it("401 senza utente, 400 senza organizzazione, 404 fuori organizzazione o id non valido", async () => {
    const m = memoryStore();
    expect((await request(appWith(m.store, { authenticated: false })).get(`/api/projects/${P1}/plan`)).status).toBe(401);
    const app = appWith(m.store);
    const noOrg = await request(app).get(`/api/projects/${P1}/plan`);
    expect(noOrg.status).toBe(400);
    expect(noOrg.body.code).toBe("organization_required");
    expect((await request(app).get(`/api/projects/${P_OTHER}/plan`).set("X-Organization-Id", ORG)).status).toBe(404);
    expect((await request(app).get(`/api/projects/${P1}/plan`).set("X-Organization-Id", OTHER_ORG)).status).toBe(404);
    expect((await request(app).get(`/api/projects/nope/plan`).set("X-Organization-Id", ORG)).status).toBe(404);
  });

  it("500 se il caricamento fallisce", async () => {
    const m = memoryStore();
    m.store.loadPlan = async () => { throw new Error("db giù"); };
    expect((await request(appWith(m.store)).get(`/api/projects/${P1}/plan`).set("X-Organization-Id", ORG)).status).toBe(500);
  });
});
