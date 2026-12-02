// Accesso al database per la voce 413: tariffe congelate sulle ore, approvazione e tasso di fatturabilità.

import { and, eq, gte, inArray, isNull, lt, sql } from "drizzle-orm";
import { humanResources, projects, rateAgreements, tasks, timeEntries, timesheets, type InsertTimeEntry, type TimeEntry, type Timesheet } from "@shared/schema";
import { db } from "./db";
import { rateAgreementsInOrganization, timesheetInOrganization } from "./billing-scope";
import { defaultIsBillable, freezeRates, isClosedEntry, shouldFreeze } from "./time-billing";
import { ApprovalConflictError, type BillabilityRow, type TimeApprovalStore } from "./time-approval-routes";

/** Fatturabilità predefinita di una nuova ora del task (dal task, altrimenti dal progetto). */
export async function defaultBillableForTask(task: { isBillable: boolean | null; projectId: string | null }): Promise<boolean> {
  if (typeof task.isBillable === "boolean" || !task.projectId) return defaultIsBillable(task, undefined);
  const [project] = await db.select({ isBillable: projects.isBillable }).from(projects).where(eq(projects.id, task.projectId));
  return defaultIsBillable(task, project);
}

/** Congela tariffa e costo sull'ora chiusa (accordi dell'utente, cliente del progetto, risorsa collegata). */
export async function freezeTimeEntryRates(entry: TimeEntry, now = new Date()): Promise<TimeEntry> {
  const [task] = await db
    .select({ id: tasks.id, projectId: tasks.projectId, taskType: tasks.taskType })
    .from(tasks)
    .where(eq(tasks.id, entry.taskId));
  const [project] = task?.projectId
    ? await db.select({ id: projects.id, clientId: projects.clientId }).from(projects).where(eq(projects.id, task.projectId))
    : [];
  const [humanResource] = await db
    .select({ id: humanResources.id, hourlyCost: humanResources.hourlyCost })
    .from(humanResources)
    .where(and(eq(humanResources.linkedUserId, entry.userId), eq(humanResources.organizationId, entry.organizationId)))
    .limit(1);
  // Solo gli accordi dell'organizzazione dell'ora (o senza organizzazione, precedenti).
  const agreements = await db.select().from(rateAgreements).where(rateAgreementsInOrganization(entry.userId, entry.organizationId));
  const frozen = freezeRates(
    { startTime: entry.startTime, task: task ?? undefined, project: project ?? undefined, humanResource: humanResource ?? undefined, agreements },
    now,
  );
  const [updated] = await db
    .update(timeEntries)
    .set(frozen)
    // Mai su un'ora già ordinata o approvata: il suo valore è chiuso.
    .where(and(eq(timeEntries.id, entry.id), isNull(timeEntries.salesOrderItemId), sql`${timeEntries.approvalStatus} <> 'approved'`))
    .returning();
  return updated ?? entry;
}

/**
 * Modifica di un'ora solo se approvazione e collegamento all'ordine sono ancora quelli letti (`existing`), così il
 * controllo dei campi bloccati non può essere scavalcato da un'approvazione o un ordine arrivati nel frattempo.
 * `undefined` se l'ora non è più in quello stato (la route risponde 409).
 */
export async function updateTimeEntryIfUnchanged(
  existing: Pick<TimeEntry, "id" | "userId" | "approvalStatus" | "salesOrderItemId">,
  update: Partial<InsertTimeEntry>,
): Promise<TimeEntry | undefined> {
  const [updated] = await db
    .update(timeEntries)
    .set({ ...update, updatedAt: new Date() })
    .where(and(
      eq(timeEntries.id, existing.id),
      eq(timeEntries.userId, existing.userId),
      eq(timeEntries.approvalStatus, existing.approvalStatus),
      existing.salesOrderItemId ? eq(timeEntries.salesOrderItemId, existing.salesOrderItemId) : isNull(timeEntries.salesOrderItemId),
    ))
    .returning();
  return updated;
}

/** Congela se la scrittura lo richiede (chiusura, primo congelamento, cambio di task o data); errori solo nel log. */
export async function freezeIfNeeded(before: TimeEntry | undefined, after: TimeEntry): Promise<TimeEntry> {
  if (!shouldFreeze(before, after)) return after;
  try {
    return await freezeTimeEntryRates(after);
  } catch (error) {
    console.error("[time-billing] congelamento della tariffa:", error instanceof Error ? error.message : error);
    return after;
  }
}

/** Timesheet inviato al cliente: le sue ore chiuse in bozza o rifiutate (non ordinate) passano a «submitted». */
export async function submitTimesheetEntries(userId: string, ids: string[]): Promise<number> {
  if (!ids.length) return 0;
  const rows = await db
    .select({ id: timeEntries.id, isRunning: timeEntries.isRunning, duration: timeEntries.duration })
    .from(timeEntries)
    .where(and(
      inArray(timeEntries.id, ids),
      eq(timeEntries.userId, userId),
      isNull(timeEntries.salesOrderItemId),
      inArray(timeEntries.approvalStatus, ["draft", "rejected"]),
    ));
  const closed = rows.filter(isClosedEntry).map((r) => r.id);
  if (!closed.length) return 0;
  await db
    .update(timeEntries)
    .set({ approvalStatus: "submitted", approvedAt: null, updatedAt: new Date() })
    .where(and(inArray(timeEntries.id, closed), eq(timeEntries.userId, userId), inArray(timeEntries.approvalStatus, ["draft", "rejected"])));
  return closed.length;
}

export const timeApprovalDbStore: TimeApprovalStore = {
  async getEntries(userId, ids) {
    if (!ids.length) return [];
    return db
      .select({
        id: timeEntries.id,
        organizationId: timeEntries.organizationId,
        approvalStatus: timeEntries.approvalStatus,
        salesOrderItemId: timeEntries.salesOrderItemId,
        isRunning: timeEntries.isRunning,
        duration: timeEntries.duration,
      })
      .from(timeEntries)
      .where(and(inArray(timeEntries.id, ids), eq(timeEntries.userId, userId)));
  },

  async commitApproval(scope, updates, timesheet) {
    return db.transaction(async (tx) => {
      const at = new Date();
      const changed: string[] = [];
      for (const u of updates) {
        const rows = await tx
          .update(timeEntries)
          .set({ approvalStatus: u.approvalStatus, approvedAt: u.approvedAt, updatedAt: at })
          .where(and(
            eq(timeEntries.id, u.id),
            eq(timeEntries.userId, scope.userId),
            eq(timeEntries.organizationId, scope.organizationId),
            // Solo se è ancora nello stato letto: un'altra richiesta potrebbe averla cambiata nel frattempo.
            eq(timeEntries.approvalStatus, u.fromStatus),
            // Un'ora ordinata nel frattempo non cambia più approvazione.
            isNull(timeEntries.salesOrderItemId),
          ))
          .returning({ id: timeEntries.id });
        if (!rows.length) changed.push(u.id);
      }
      // Tutto o niente: l'errore annulla la transazione.
      if (changed.length) throw new ApprovalConflictError(changed);
      if (!timesheet) return null;
      const owned = timesheetInOrganization(timesheet.id, scope);
      const [saved] = await tx
        .update(timesheets)
        .set({ ...timesheet.patch, updatedAt: at })
        .where(and(owned, eq(timesheets.status, timesheet.expectedStatus as Timesheet["status"])))
        .returning();
      if (!saved) {
        const [still] = await tx.select({ id: timesheets.id }).from(timesheets).where(owned);
        if (still) throw new ApprovalConflictError([], true);
        throw new TimesheetGoneError();
      }
      return saved as Timesheet;
    }).catch((error) => {
      if (error instanceof TimesheetGoneError) return undefined;
      throw error;
    });
  },

  async getTimesheet(scope, id) {
    const [row] = await db.select().from(timesheets).where(timesheetInOrganization(id, scope));
    return row;
  },

  async listForBillability(scope, filters) {
    const conditions = [
      eq(timeEntries.userId, scope.userId),
      eq(timeEntries.organizationId, scope.organizationId),
      eq(timeEntries.isRunning, false),
    ];
    if (filters.from) conditions.push(gte(timeEntries.startTime, new Date(`${filters.from}T00:00:00Z`)));
    if (filters.to) conditions.push(lt(timeEntries.startTime, new Date(new Date(`${filters.to}T00:00:00Z`).getTime() + 86_400_000)));
    if (filters.projectId) conditions.push(eq(tasks.projectId, filters.projectId));
    const rows: BillabilityRow[] = await db
      .select({
        duration: timeEntries.duration,
        isRunning: timeEntries.isRunning,
        isBillable: timeEntries.isBillable,
        approvalStatus: timeEntries.approvalStatus,
        salesOrderItemId: timeEntries.salesOrderItemId,
        billRate: timeEntries.billRate,
        billRateCurrency: timeEntries.billRateCurrency,
        costRate: timeEntries.costRate,
        projectId: tasks.projectId,
        projectName: projects.name,
      })
      .from(timeEntries)
      .leftJoin(tasks, eq(tasks.id, timeEntries.taskId))
      .leftJoin(projects, eq(projects.id, tasks.projectId))
      .where(and(...conditions));
    return rows;
  },
};

class TimesheetGoneError extends Error {}
