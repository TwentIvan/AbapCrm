// Accesso al database per la voce 416: dipendenze tra task e baseline del piano, sempre filtrati per organizzazione.

import { and, desc, eq, inArray } from "drizzle-orm";
import { projectBaselines, projectMilestones, projects, salesOrders, taskDependencies, tasks } from "@shared/schema";
import { db } from "./db";
import { toDayKey, type DependencyType, type PlanDependency } from "./project-plan";
import type { BaselineRow, DependencyRow, ProjectPlanStore } from "./project-plan-routes";

const dependencyColumns = {
  id: taskDependencies.id,
  organizationId: taskDependencies.organizationId,
  predecessorTaskId: taskDependencies.predecessorTaskId,
  successorTaskId: taskDependencies.successorTaskId,
  type: taskDependencies.type,
  lagDays: taskDependencies.lagDays,
  createdAt: taskDependencies.createdAt,
  projectId: tasks.projectId,
};

type DependencySelect = {
  id: string;
  organizationId: string;
  predecessorTaskId: string;
  successorTaskId: string;
  type: string;
  lagDays: number;
  createdAt: Date;
  projectId: string | null;
};

const toDependency = (r: DependencySelect): DependencyRow => ({
  id: r.id,
  organizationId: r.organizationId,
  predecessorTaskId: r.predecessorTaskId,
  successorTaskId: r.successorTaskId,
  type: r.type as DependencyType,
  lagDays: r.lagDays,
  createdAt: r.createdAt.toISOString(),
  projectId: r.projectId,
});

const baselineColumns = {
  id: projectBaselines.id,
  organizationId: projectBaselines.organizationId,
  projectId: projectBaselines.projectId,
  salesOrderId: projectBaselines.salesOrderId,
  salesOrderNumber: salesOrders.orderNumber,
  name: projectBaselines.name,
  note: projectBaselines.note,
  items: projectBaselines.items,
  capturedAt: projectBaselines.capturedAt,
};

const toBaseline = (r: any): BaselineRow => ({
  id: r.id,
  organizationId: r.organizationId,
  projectId: r.projectId,
  salesOrderId: r.salesOrderId ?? null,
  salesOrderNumber: r.salesOrderNumber ?? null,
  name: r.name,
  note: r.note ?? null,
  items: Array.isArray(r.items) ? r.items : [],
  capturedAt: (r.capturedAt instanceof Date ? r.capturedAt : new Date(r.capturedAt)).toISOString(),
});

async function dependencyById(organizationId: string, id: string): Promise<DependencyRow | null> {
  const [row] = await db
    .select(dependencyColumns)
    .from(taskDependencies)
    .innerJoin(tasks, eq(tasks.id, taskDependencies.successorTaskId))
    .where(and(eq(taskDependencies.id, id), eq(taskDependencies.organizationId, organizationId)));
  return row ? toDependency(row) : null;
}

async function baselineById(organizationId: string, projectId: string, id: string): Promise<BaselineRow | null> {
  const [row] = await db
    .select(baselineColumns)
    .from(projectBaselines)
    .leftJoin(salesOrders, eq(salesOrders.id, projectBaselines.salesOrderId))
    .where(and(eq(projectBaselines.id, id), eq(projectBaselines.projectId, projectId), eq(projectBaselines.organizationId, organizationId)));
  return row ? toBaseline(row) : null;
}

export const projectPlanDbStore: ProjectPlanStore = {
  async loadPlan(organizationId, projectId) {
    const [project] = await db
      .select({ id: projects.id, name: projects.name })
      .from(projects)
      .where(and(eq(projects.id, projectId), eq(projects.organizationId, organizationId)));
    if (!project) return null;

    const [milestoneRows, taskRows] = await Promise.all([
      db
        .select({
          id: projectMilestones.id,
          name: projectMilestones.name,
          status: projectMilestones.status,
          startDate: projectMilestones.startDate,
          endDate: projectMilestones.endDate,
          displayOrder: projectMilestones.displayOrder,
        })
        .from(projectMilestones)
        .where(and(eq(projectMilestones.projectId, projectId), eq(projectMilestones.organizationId, organizationId)))
        .orderBy(projectMilestones.displayOrder, projectMilestones.startDate),
      db
        .select({
          id: tasks.id,
          title: tasks.title,
          status: tasks.status,
          milestoneId: tasks.milestoneId,
          startDate: tasks.startDate,
          dueDate: tasks.dueDate,
          estimatedEffort: tasks.estimatedEffort,
        })
        .from(tasks)
        .where(and(eq(tasks.projectId, projectId), eq(tasks.organizationId, organizationId)))
        .orderBy(tasks.startDate, tasks.createdAt),
    ]);

    const taskIds = taskRows.map((t) => t.id);
    const depRows = taskIds.length
      ? await db
          .select({
            id: taskDependencies.id,
            predecessorTaskId: taskDependencies.predecessorTaskId,
            successorTaskId: taskDependencies.successorTaskId,
            type: taskDependencies.type,
            lagDays: taskDependencies.lagDays,
          })
          .from(taskDependencies)
          .where(and(eq(taskDependencies.organizationId, organizationId), inArray(taskDependencies.successorTaskId, taskIds)))
          .orderBy(taskDependencies.createdAt)
      : [];
    const inProject = new Set(taskIds);

    return {
      project,
      milestones: milestoneRows.map((m) => ({
        id: m.id,
        name: m.name,
        status: m.status,
        startDate: toDayKey(m.startDate),
        endDate: toDayKey(m.endDate),
      })),
      tasks: taskRows.map((t) => ({
        id: t.id,
        title: t.title,
        status: t.status,
        milestoneId: t.milestoneId,
        startDate: toDayKey(t.startDate),
        dueDate: toDayKey(t.dueDate),
        estimatedHours: t.estimatedEffort ?? null,
      })),
      dependencies: depRows
        .filter((d) => inProject.has(d.predecessorTaskId))
        .map((d): PlanDependency => ({ ...d, type: d.type as DependencyType })),
    };
  },

  async findTask(organizationId, taskId) {
    const [row] = await db
      .select({ id: tasks.id, projectId: tasks.projectId })
      .from(tasks)
      .where(and(eq(tasks.id, taskId), eq(tasks.organizationId, organizationId)));
    return row ?? null;
  },

  getDependency: dependencyById,

  async createDependency(organizationId, userId, value) {
    const [row] = await db
      .insert(taskDependencies)
      .values({ organizationId, userId, ...value })
      .returning({ id: taskDependencies.id });
    return (await dependencyById(organizationId, row.id))!;
  },

  async updateDependencyLag(organizationId, id, lagDays) {
    const [row] = await db
      .update(taskDependencies)
      .set({ lagDays })
      .where(and(eq(taskDependencies.id, id), eq(taskDependencies.organizationId, organizationId)))
      .returning({ id: taskDependencies.id });
    return row ? dependencyById(organizationId, row.id) : null;
  },

  async deleteDependency(organizationId, id) {
    const rows = await db
      .delete(taskDependencies)
      .where(and(eq(taskDependencies.id, id), eq(taskDependencies.organizationId, organizationId)))
      .returning({ id: taskDependencies.id });
    return rows.length > 0;
  },

  async listBaselines(organizationId, projectId) {
    const rows = await db
      .select(baselineColumns)
      .from(projectBaselines)
      .leftJoin(salesOrders, eq(salesOrders.id, projectBaselines.salesOrderId))
      .where(and(eq(projectBaselines.projectId, projectId), eq(projectBaselines.organizationId, organizationId)))
      .orderBy(desc(projectBaselines.capturedAt));
    return rows.map(toBaseline);
  },

  getBaseline: baselineById,

  async createBaseline(organizationId, userId, value) {
    const [row] = await db
      .insert(projectBaselines)
      .values({ organizationId, userId, ...value })
      .returning({ id: projectBaselines.id });
    return (await baselineById(organizationId, value.projectId, row.id))!;
  },

  async deleteBaseline(organizationId, projectId, id) {
    const rows = await db
      .delete(projectBaselines)
      .where(and(eq(projectBaselines.id, id), eq(projectBaselines.projectId, projectId), eq(projectBaselines.organizationId, organizationId)))
      .returning({ id: projectBaselines.id });
    return rows.length > 0;
  },

  async findSalesOrder(organizationId, id) {
    const [row] = await db
      .select({ id: salesOrders.id, orderNumber: salesOrders.orderNumber })
      .from(salesOrders)
      .where(and(eq(salesOrders.id, id), eq(salesOrders.organizationId, organizationId)));
    return row ?? null;
  },
};
