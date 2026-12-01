// Route della voce 416: dipendenze tra task e baseline del piano, nel perimetro dell'organizzazione della richiesta
// (X-Organization-Id). Task, progetti, baseline e ordini di altre organizzazioni → 404; input non validi o task di
// progetti diversi → 400; legami doppi, cicli e progetti senza nulla da fotografare → 409.

import type { Express, Response } from "express";
import type { ProjectBaselineItem } from "@shared/schema";
import { ORGANIZATION_REQUIRED_MESSAGE, readOrganizationId } from "./organization-context";
import {
  computeSchedule,
  computeVariance,
  findCycle,
  isUuid,
  snapshotBaseline,
  validateDependency,
  validateLag,
  type DependencyValue,
  type PlanDependency,
  type PlanMilestone,
  type PlanTask,
} from "./project-plan";

export interface PlanData {
  project: { id: string; name: string };
  milestones: PlanMilestone[];
  tasks: PlanTask[];
  dependencies: PlanDependency[];
}

export type DependencyRow = PlanDependency & { organizationId: string; projectId: string | null; createdAt: string };

export interface BaselineValue {
  projectId: string;
  salesOrderId: string | null;
  name: string;
  note: string | null;
  items: ProjectBaselineItem[];
}

export type BaselineRow = BaselineValue & {
  id: string;
  organizationId: string;
  salesOrderNumber: string | null;
  capturedAt: string;
};

export interface ProjectPlanStore {
  /** Progetto dell'organizzazione con milestone, task e dipendenze tra i suoi task; null se non è dell'organizzazione. */
  loadPlan(organizationId: string, projectId: string): Promise<PlanData | null>;
  findTask(organizationId: string, taskId: string): Promise<{ id: string; projectId: string | null } | null>;
  getDependency(organizationId: string, id: string): Promise<DependencyRow | null>;
  createDependency(organizationId: string, userId: string, value: DependencyValue): Promise<DependencyRow>;
  updateDependencyLag(organizationId: string, id: string, lagDays: number): Promise<DependencyRow | null>;
  deleteDependency(organizationId: string, id: string): Promise<boolean>;
  listBaselines(organizationId: string, projectId: string): Promise<BaselineRow[]>;
  getBaseline(organizationId: string, projectId: string, id: string): Promise<BaselineRow | null>;
  createBaseline(organizationId: string, userId: string, value: BaselineValue): Promise<BaselineRow>;
  deleteBaseline(organizationId: string, projectId: string, id: string): Promise<boolean>;
  findSalesOrder(organizationId: string, id: string): Promise<{ id: string; orderNumber: string } | null>;
}

export interface ProjectPlanRouteOptions {
  now?: () => Date;
  isOrganizationMember(userId: string, organizationId: string): Promise<boolean>;
}

const MAX_NAME = 200;
const MAX_NOTE = 2000;

/** Violazione di un vincolo univoco di PostgreSQL (legame inserito in parallelo). */
const isUniqueViolation = (error: unknown) => (error as { code?: string } | null)?.code === "23505";

const baselineSummary = (b: BaselineRow) => ({
  id: b.id,
  projectId: b.projectId,
  name: b.name,
  note: b.note,
  salesOrderId: b.salesOrderId,
  salesOrderNumber: b.salesOrderNumber,
  capturedAt: b.capturedAt,
  itemCount: b.items.length,
});

export function registerProjectPlanRoutes(app: Express, store: ProjectPlanStore, opts: ProjectPlanRouteOptions): void {
  const now = () => (opts.now ? opts.now() : new Date());
  const fail500 = (res: Response, what: string, error: unknown) => {
    console.error(`[project-plan] ${what}:`, error instanceof Error ? error.message : error);
    res.status(500).json({ error: "Errore interno nel piano del progetto" });
  };

  async function organizationOf(req: any, res: Response): Promise<string | null> {
    if (!req.isAuthenticated?.() || !req.user) {
      res.sendStatus(401);
      return null;
    }
    const organizationId = readOrganizationId(req);
    if (!organizationId) {
      res.status(400).json({ error: ORGANIZATION_REQUIRED_MESSAGE, code: "organization_required" });
      return null;
    }
    let member = false;
    try {
      member = await opts.isOrganizationMember(req.user.id, organizationId);
    } catch (error) {
      fail500(res, "verifica dell'organizzazione", error);
      return null;
    }
    if (!member) {
      res.status(404).json({ error: "Organizzazione non trovata" });
      return null;
    }
    return organizationId;
  }

  // Piano del progetto: sequenza dei task, task bloccati, dipendenze, baseline e scostamento da quella scelta
  // (?baselineId) o dalla più recente.
  app.get("/api/projects/:id/plan", async (req: any, res) => {
    const organizationId = await organizationOf(req, res);
    if (!organizationId) return;
    if (!isUuid(req.params.id)) return res.status(404).json({ error: "Progetto non trovato" });
    const baselineId = typeof req.query.baselineId === "string" && req.query.baselineId ? req.query.baselineId : null;
    if (baselineId && !isUuid(baselineId)) return res.status(404).json({ error: "Baseline non trovata" });
    try {
      const plan = await store.loadPlan(organizationId, req.params.id);
      if (!plan) return res.status(404).json({ error: "Progetto non trovato" });
      const baselines = await store.listBaselines(organizationId, plan.project.id);
      const selected = baselineId ? baselines.find((b) => b.id === baselineId) : baselines[0];
      if (baselineId && !selected) return res.status(404).json({ error: "Baseline non trovata" });
      const schedule = computeSchedule(plan.tasks, plan.dependencies);
      res.json({
        projectId: plan.project.id,
        projectName: plan.project.name,
        dependencies: plan.dependencies,
        schedule,
        baselines: baselines.map(baselineSummary),
        baseline: selected ? baselineSummary(selected) : null,
        variance: selected ? computeVariance(selected.items, plan.milestones, plan.tasks, schedule) : null,
      });
    } catch (error) {
      fail500(res, "piano del progetto", error);
    }
  });

  // Nuova dipendenza fine-inizio tra due task dello stesso progetto, senza cicli.
  app.post("/api/task-dependencies", async (req: any, res) => {
    const organizationId = await organizationOf(req, res);
    if (!organizationId) return;
    const parsed = validateDependency(req.body);
    if (!parsed.ok) return res.status(400).json({ error: parsed.error, field: parsed.field });
    const value = parsed.value;
    try {
      const [pred, succ] = await Promise.all([
        store.findTask(organizationId, value.predecessorTaskId),
        store.findTask(organizationId, value.successorTaskId),
      ]);
      if (!pred) return res.status(404).json({ error: "Task predecessore non trovato", field: "predecessorTaskId" });
      if (!succ) return res.status(404).json({ error: "Task successore non trovato", field: "successorTaskId" });
      if (!pred.projectId || pred.projectId !== succ.projectId) {
        return res.status(400).json({ error: "I due task devono appartenere allo stesso progetto", code: "different_projects" });
      }
      const plan = await store.loadPlan(organizationId, pred.projectId);
      if (!plan) return res.status(404).json({ error: "Progetto non trovato" });
      if (plan.dependencies.some((d) => d.predecessorTaskId === pred.id && d.successorTaskId === succ.id)) {
        return res.status(409).json({ error: "Il legame tra i due task esiste già", code: "duplicate" });
      }
      const cycle = findCycle(plan.dependencies, pred.id, succ.id);
      if (cycle) {
        const titles = new Map(plan.tasks.map((t) => [t.id, t.title]));
        return res.status(409).json({
          error: `Il legame creerebbe un ciclo: ${cycle.map((id) => titles.get(id) ?? id).join(" → ")}`,
          code: "cycle",
          cycle,
        });
      }
      const created = await store.createDependency(organizationId, req.user.id, { ...value, predecessorTaskId: pred.id, successorTaskId: succ.id });
      res.status(201).json(created);
    } catch (error) {
      if (isUniqueViolation(error)) return res.status(409).json({ error: "Il legame tra i due task esiste già", code: "duplicate" });
      fail500(res, "creazione della dipendenza", error);
    }
  });

  // Modifica del ritardo (giorni, negativo = anticipo).
  app.patch("/api/task-dependencies/:id", async (req: any, res) => {
    const organizationId = await organizationOf(req, res);
    if (!organizationId) return;
    if (!isUuid(req.params.id)) return res.status(404).json({ error: "Dipendenza non trovata" });
    if (!req.body || req.body.lagDays === undefined) return res.status(400).json({ error: "Indicare il ritardo in giorni", field: "lagDays" });
    const lag = validateLag(req.body.lagDays);
    if (!lag.ok) return res.status(400).json({ error: lag.error, field: lag.field });
    try {
      const updated = await store.updateDependencyLag(organizationId, req.params.id, lag.value);
      if (!updated) return res.status(404).json({ error: "Dipendenza non trovata" });
      res.json(updated);
    } catch (error) {
      fail500(res, "modifica della dipendenza", error);
    }
  });

  app.delete("/api/task-dependencies/:id", async (req: any, res) => {
    const organizationId = await organizationOf(req, res);
    if (!organizationId) return;
    if (!isUuid(req.params.id)) return res.status(404).json({ error: "Dipendenza non trovata" });
    try {
      if (!(await store.deleteDependency(organizationId, req.params.id))) return res.status(404).json({ error: "Dipendenza non trovata" });
      res.sendStatus(204);
    } catch (error) {
      fail500(res, "eliminazione della dipendenza", error);
    }
  });

  app.get("/api/projects/:id/baselines", async (req: any, res) => {
    const organizationId = await organizationOf(req, res);
    if (!organizationId) return;
    if (!isUuid(req.params.id)) return res.status(404).json({ error: "Progetto non trovato" });
    try {
      const plan = await store.loadPlan(organizationId, req.params.id);
      if (!plan) return res.status(404).json({ error: "Progetto non trovato" });
      res.json((await store.listBaselines(organizationId, plan.project.id)).map(baselineSummary));
    } catch (error) {
      fail500(res, "elenco delle baseline", error);
    }
  });

  // Fotografia del piano corrente (date e stime di milestone e task), di solito all'ordine del cliente.
  app.post("/api/projects/:id/baselines", async (req: any, res) => {
    const organizationId = await organizationOf(req, res);
    if (!organizationId) return;
    if (!isUuid(req.params.id)) return res.status(404).json({ error: "Progetto non trovato" });
    const body = req.body ?? {};
    const rawName = body.name === undefined || body.name === null ? "" : body.name;
    const rawNote = body.note === undefined || body.note === null ? "" : body.note;
    if (typeof rawName !== "string" || rawName.trim().length > MAX_NAME) {
      return res.status(400).json({ error: `Nome di al massimo ${MAX_NAME} caratteri`, field: "name" });
    }
    if (typeof rawNote !== "string" || rawNote.length > MAX_NOTE) {
      return res.status(400).json({ error: `Nota di al massimo ${MAX_NOTE} caratteri`, field: "note" });
    }
    const salesOrderId = body.salesOrderId === undefined || body.salesOrderId === null || body.salesOrderId === "" ? null : body.salesOrderId;
    if (salesOrderId !== null && !isUuid(salesOrderId)) return res.status(400).json({ error: "Ordine non valido", field: "salesOrderId" });
    try {
      const plan = await store.loadPlan(organizationId, req.params.id);
      if (!plan) return res.status(404).json({ error: "Progetto non trovato" });
      const order = salesOrderId ? await store.findSalesOrder(organizationId, salesOrderId) : null;
      if (salesOrderId && !order) return res.status(404).json({ error: "Ordine non trovato", field: "salesOrderId" });
      const items = snapshotBaseline(plan.milestones, plan.tasks);
      if (!items.length) {
        return res.status(409).json({ error: "Il progetto non ha milestone né task da fotografare", code: "empty_plan" });
      }
      const day = now().toISOString().slice(0, 10).split("-").reverse().join("/");
      const name = rawName.trim() || (order ? `Ordine ${order.orderNumber}` : `Baseline del ${day}`);
      const created = await store.createBaseline(organizationId, req.user.id, {
        projectId: plan.project.id,
        salesOrderId: order?.id ?? null,
        name,
        note: rawNote.trim() || null,
        items,
      });
      res.status(201).json({ ...baselineSummary(created), items: created.items });
    } catch (error) {
      fail500(res, "creazione della baseline", error);
    }
  });

  app.get("/api/projects/:id/baselines/:baselineId", async (req: any, res) => {
    const organizationId = await organizationOf(req, res);
    if (!organizationId) return;
    if (!isUuid(req.params.id) || !isUuid(req.params.baselineId)) return res.status(404).json({ error: "Baseline non trovata" });
    try {
      const baseline = await store.getBaseline(organizationId, req.params.id, req.params.baselineId);
      if (!baseline) return res.status(404).json({ error: "Baseline non trovata" });
      res.json({ ...baselineSummary(baseline), items: baseline.items });
    } catch (error) {
      fail500(res, "lettura della baseline", error);
    }
  });

  app.delete("/api/projects/:id/baselines/:baselineId", async (req: any, res) => {
    const organizationId = await organizationOf(req, res);
    if (!organizationId) return;
    if (!isUuid(req.params.id) || !isUuid(req.params.baselineId)) return res.status(404).json({ error: "Baseline non trovata" });
    try {
      if (!(await store.deleteBaseline(organizationId, req.params.id, req.params.baselineId))) {
        return res.status(404).json({ error: "Baseline non trovata" });
      }
      res.sendStatus(204);
    } catch (error) {
      fail500(res, "eliminazione della baseline", error);
    }
  });
}
