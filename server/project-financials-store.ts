// Accesso al database per la voce 414: dati di ricavi, costi e avanzamento dei progetti di un'organizzazione.
// Poche query raggruppate (una per tabella) anche per l'elenco di tutti i progetti.

import { and, eq, inArray, isNull, or } from "drizzle-orm";
import {
  customerInvoiceItems,
  customerInvoices,
  humanResources,
  projectMilestones,
  projects,
  purchaseOrders,
  rateAgreements,
  salesOrderItems,
  salesOrders,
  tasks,
  timeEntries,
  vendorInvoices,
} from "@shared/schema";
import { db } from "./db";
import { rateAgreementsInOrganization } from "./billing-scope";
import type { FinancialHour, ProjectFinancialsInput } from "./project-financials";
import type { ProjectFinancialsStore } from "./project-financials-routes";
import { freezeRates } from "./time-billing";

const toStr = (value: unknown): string | null => (value === null || value === undefined ? null : String(value));

export const projectFinancialsDbStore: ProjectFinancialsStore = {
  async load(organizationId, projectId, now) {
    const projectRows = await db
      .select({
        id: projects.id,
        name: projects.name,
        budget: projects.budget,
        progress: projects.progress,
        isBillable: projects.isBillable,
        clientId: projects.clientId,
      })
      .from(projects)
      .where(projectId
        ? and(eq(projects.organizationId, organizationId), eq(projects.id, projectId))
        : eq(projects.organizationId, organizationId));
    if (!projectRows.length) return [];
    const ids = projectRows.map((p) => p.id);

    const byProject = new Map<string, ProjectFinancialsInput>();
    for (const p of projectRows) {
      byProject.set(p.id, {
        project: { id: p.id, name: p.name, budget: toStr(p.budget), progress: p.progress, isBillable: p.isBillable },
        tasks: [],
        hours: [],
        orderLines: [],
        invoiceLines: [],
        purchaseOrders: [],
        vendorInvoices: [],
        milestones: [],
      });
    }
    const of = (id: string | null | undefined) => (id ? byProject.get(id) : undefined);

    const [taskRows, hourRows, orderRows, invoiceRows, poRows, milestoneRows] = await Promise.all([
      db
        .select({
          projectId: tasks.projectId,
          estimatedEffort: tasks.estimatedEffort,
          completionPercentage: tasks.completionPercentage,
          effectiveRemainingHours: tasks.effectiveRemainingHours,
        })
        .from(tasks)
        .where(and(inArray(tasks.projectId, ids), eq(tasks.organizationId, organizationId))),
      db
        .select({
          projectId: tasks.projectId,
          taskId: tasks.id,
          taskType: tasks.taskType,
          userId: timeEntries.userId,
          startTime: timeEntries.startTime,
          duration: timeEntries.duration,
          isRunning: timeEntries.isRunning,
          isBillable: timeEntries.isBillable,
          approvalStatus: timeEntries.approvalStatus,
          billRate: timeEntries.billRate,
          billRateCurrency: timeEntries.billRateCurrency,
          costRate: timeEntries.costRate,
          ratesFrozenAt: timeEntries.ratesFrozenAt,
        })
        .from(timeEntries)
        .innerJoin(tasks, eq(tasks.id, timeEntries.taskId))
        .where(and(inArray(tasks.projectId, ids), eq(timeEntries.organizationId, organizationId), eq(timeEntries.isRunning, false))),
      db
        .select({
          projectId: salesOrderItems.projectId,
          lineTotal: salesOrderItems.lineTotal,
          orderStatus: salesOrders.status,
          currency: salesOrders.currency,
        })
        .from(salesOrderItems)
        .innerJoin(salesOrders, eq(salesOrders.id, salesOrderItems.salesOrderId))
        .where(and(inArray(salesOrderItems.projectId, ids), eq(salesOrders.organizationId, organizationId))),
      db
        .select({
          itemProjectId: customerInvoiceItems.projectId,
          invoiceProjectId: customerInvoices.projectId,
          lineTotal: customerInvoiceItems.lineTotal,
          invoiceStatus: customerInvoices.status,
          currency: customerInvoices.currency,
          orderTimeEntryIds: salesOrderItems.timeEntryIds,
        })
        .from(customerInvoiceItems)
        .innerJoin(customerInvoices, eq(customerInvoices.id, customerInvoiceItems.customerInvoiceId))
        .leftJoin(salesOrderItems, eq(salesOrderItems.id, customerInvoiceItems.salesOrderItemId))
        .where(and(
          eq(customerInvoices.organizationId, organizationId),
          or(
            inArray(customerInvoiceItems.projectId, ids),
            and(isNull(customerInvoiceItems.projectId), inArray(customerInvoices.projectId, ids)),
          ),
        )),
      db
        .select({
          id: purchaseOrders.id,
          projectId: purchaseOrders.projectId,
          status: purchaseOrders.status,
          totalAmount: purchaseOrders.totalAmount,
          taxAmount: purchaseOrders.taxAmount,
          currency: purchaseOrders.currency,
        })
        .from(purchaseOrders)
        .where(and(eq(purchaseOrders.organizationId, organizationId), inArray(purchaseOrders.projectId, ids))),
      db
        .select({ projectId: projectMilestones.projectId, budgetAmount: projectMilestones.budgetAmount, status: projectMilestones.status })
        .from(projectMilestones)
        .where(and(eq(projectMilestones.organizationId, organizationId), inArray(projectMilestones.projectId, ids))),
    ]);

    // Fatture fornitori del progetto o di un suo ordine di acquisto.
    const poProject = new Map(poRows.map((po) => [po.id, po.projectId]));
    const vendorConditions = [inArray(vendorInvoices.projectId, ids)];
    if (poProject.size) vendorConditions.push(inArray(vendorInvoices.purchaseOrderId, Array.from(poProject.keys())));
    const vendorRows = await db
      .select({
        projectId: vendorInvoices.projectId,
        purchaseOrderId: vendorInvoices.purchaseOrderId,
        status: vendorInvoices.status,
        subtotal: vendorInvoices.subtotal,
        currency: vendorInvoices.currency,
      })
      .from(vendorInvoices)
      .where(and(eq(vendorInvoices.organizationId, organizationId), or(...vendorConditions)));

    // Ore mai congelate: tariffa e costo attuali, con la stessa regola del congelamento (voce 413).
    const unfrozen = hourRows.filter((h) => !h.ratesFrozenAt);
    const userIds = Array.from(new Set(unfrozen.map((h) => h.userId)));
    const [agreementRows, resourceRows] = userIds.length
      ? await Promise.all([
          db.select().from(rateAgreements).where(rateAgreementsInOrganization(userIds, organizationId)),
          db
            .select({ id: humanResources.id, hourlyCost: humanResources.hourlyCost, linkedUserId: humanResources.linkedUserId })
            .from(humanResources)
            .where(and(eq(humanResources.organizationId, organizationId), inArray(humanResources.linkedUserId, userIds))),
        ])
      : [[], []];
    const clientOf = new Map(projectRows.map((p) => [p.id, p.clientId]));

    for (const t of taskRows) of(t.projectId)?.tasks.push(t);
    for (const h of hourRows) {
      const target = of(h.projectId);
      if (!target) continue;
      let hour: FinancialHour = {
        duration: h.duration,
        isRunning: h.isRunning,
        isBillable: h.isBillable,
        approvalStatus: h.approvalStatus,
        billRate: toStr(h.billRate),
        billRateCurrency: h.billRateCurrency,
        costRate: toStr(h.costRate),
        ratesFrozen: !!h.ratesFrozenAt,
      };
      if (!h.ratesFrozenAt) {
        const current = freezeRates({
          startTime: h.startTime,
          task: { id: h.taskId, projectId: h.projectId, taskType: h.taskType },
          project: { id: h.projectId!, clientId: clientOf.get(h.projectId!) ?? null },
          humanResource: resourceRows.find((r) => r.linkedUserId === h.userId),
          agreements: agreementRows.filter((a) => a.userId === h.userId),
        }, now);
        hour = { ...hour, billRate: current.billRate, billRateCurrency: current.billRateCurrency, costRate: current.costRate };
      }
      target.hours.push(hour);
    }
    for (const o of orderRows) {
      of(o.projectId)?.orderLines.push({ lineTotal: String(o.lineTotal), orderStatus: o.orderStatus, currency: o.currency });
    }
    for (const i of invoiceRows) {
      of(i.itemProjectId ?? i.invoiceProjectId)?.invoiceLines.push({
        lineTotal: String(i.lineTotal),
        invoiceStatus: i.invoiceStatus,
        currency: i.currency,
        fromTimesheet: (i.orderTimeEntryIds?.length ?? 0) > 0,
      });
    }
    for (const po of poRows) {
      of(po.projectId)?.purchaseOrders.push({
        id: po.id,
        status: po.status,
        totalAmount: String(po.totalAmount),
        taxAmount: toStr(po.taxAmount),
        currency: po.currency,
      });
    }
    for (const v of vendorRows) {
      const project = v.projectId ?? (v.purchaseOrderId ? poProject.get(v.purchaseOrderId) : null);
      of(project)?.vendorInvoices.push({ status: v.status, subtotal: String(v.subtotal), currency: v.currency, purchaseOrderId: v.purchaseOrderId });
    }
    for (const m of milestoneRows) of(m.projectId)?.milestones.push({ budgetAmount: toStr(m.budgetAmount), status: m.status });

    return projectRows.map((p) => byProject.get(p.id)!);
  },
};
