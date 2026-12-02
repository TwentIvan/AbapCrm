import { and, desc, eq, inArray, ne, notInArray, sql } from "drizzle-orm";
import {
  customerInvoiceItems,
  customerInvoices,
  customerPayments,
  organizations,
  partners,
  projectMilestones,
  projects,
  salesOrderItems,
  salesOrders,
  type CustomerInvoice,
  type CustomerPayment,
} from "@shared/schema";
import { db } from "./db";
import {
  decideCancel,
  decideIssue,
  decidePayment,
  decidePaymentRemoval,
  deriveSalesOrderBilling,
  findOverInvoiced,
  formatInvoiceNumber,
  overInvoicedFailure,
  toCents,
  type InvoicedCents,
  type InvoicePlan,
  type InvoiceRefDeps,
  type Result,
  type SalesOrderStatus,
} from "./customer-invoices";
import type { CustomerInvoiceStore, InvoiceDetail, InvoiceScope } from "./customer-invoice-routes";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Executor = typeof db | Tx;

const conflict = (error: string, extra: Record<string, unknown> = {}) =>
  ({ ok: false as const, status: 409 as const, body: { error, ...extra } });

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: string }).code === "23505";
}

/** Imponibile già fatturato (bozze ed emesse, non annullate) per riga d'ordine e milestone. */
async function invoicedCents(
  ex: Executor,
  organizationId: string,
  refs: { salesOrderItemIds: string[]; milestoneIds: string[] },
  excludeInvoiceId?: string,
): Promise<InvoicedCents> {
  const result: InvoicedCents = { salesOrderItems: {}, milestones: {} };
  const base = [
    eq(customerInvoices.organizationId, organizationId),
    ne(customerInvoices.status, "cancelled"),
    ...(excludeInvoiceId ? [ne(customerInvoices.id, excludeInvoiceId)] : []),
  ];
  if (refs.salesOrderItemIds.length) {
    const rows = await ex
      .select({ id: customerInvoiceItems.salesOrderItemId, total: sql<string>`sum(${customerInvoiceItems.lineTotal})` })
      .from(customerInvoiceItems)
      .innerJoin(customerInvoices, eq(customerInvoices.id, customerInvoiceItems.customerInvoiceId))
      .where(and(...base, inArray(customerInvoiceItems.salesOrderItemId, refs.salesOrderItemIds)))
      .groupBy(customerInvoiceItems.salesOrderItemId);
    for (const r of rows) if (r.id) result.salesOrderItems[r.id] = toCents(r.total);
  }
  if (refs.milestoneIds.length) {
    const rows = await ex
      .select({ id: customerInvoiceItems.milestoneId, total: sql<string>`sum(${customerInvoiceItems.lineTotal})` })
      .from(customerInvoiceItems)
      .innerJoin(customerInvoices, eq(customerInvoices.id, customerInvoiceItems.customerInvoiceId))
      .where(and(...base, inArray(customerInvoiceItems.milestoneId, refs.milestoneIds)))
      .groupBy(customerInvoiceItems.milestoneId);
    for (const r of rows) if (r.id) result.milestones[r.id] = toCents(r.total);
  }
  return result;
}

/**
 * Ricontrolla i tetti dentro la transazione, con le righe d'ordine e le milestone bloccate: due bozze concorrenti
 * sulla stessa riga non possono superarne insieme il totale.
 */
async function recheckCaps(tx: Tx, organizationId: string, plan: InvoicePlan, excludeInvoiceId?: string) {
  if (!plan.caps.length) return null;
  const itemIds = plan.caps.filter((c) => c.kind === "salesOrderItem").map((c) => c.id);
  const milestoneIds = plan.caps.filter((c) => c.kind === "milestone").map((c) => c.id);
  if (itemIds.length) await tx.select({ id: salesOrderItems.id }).from(salesOrderItems).where(inArray(salesOrderItems.id, itemIds)).for("update");
  if (milestoneIds.length) await tx.select({ id: projectMilestones.id }).from(projectMilestones).where(inArray(projectMilestones.id, milestoneIds)).for("update");
  const over = findOverInvoiced(plan.caps, await invoicedCents(tx, organizationId, { salesOrderItemIds: itemIds, milestoneIds }, excludeInvoiceId));
  return over.length ? overInvoicedFailure(over) : null;
}

async function lockInvoice(tx: Tx, scope: InvoiceScope, id: string): Promise<CustomerInvoice | undefined> {
  const [row] = await tx
    .select()
    .from(customerInvoices)
    .where(and(eq(customerInvoices.id, id), eq(customerInvoices.organizationId, scope.organizationId)))
    .for("update");
  return row;
}

async function insertLines(tx: Tx, invoiceId: string, plan: InvoicePlan) {
  return tx
    .insert(customerInvoiceItems)
    .values(plan.lines.map((l) => ({ ...l, customerInvoiceId: invoiceId })))
    .returning();
}

const headerOf = (plan: InvoicePlan) => ({
  partnerId: plan.partnerId,
  salesOrderId: plan.salesOrderId,
  projectId: plan.projectId,
  issueDate: plan.issueDate,
  dueDate: plan.dueDate,
  currency: plan.currency,
  description: plan.description,
  notes: plan.notes,
  externalReference: plan.externalReference,
  subtotal: plan.subtotal,
  taxAmount: plan.taxAmount,
  totalAmount: plan.totalAmount,
});

/** Allinea lo stato dell'ordine collegato a fatturato e incassato. */
async function syncSalesOrderStatus(tx: Tx, organizationId: string, salesOrderId: string | null) {
  if (!salesOrderId) return;
  const orders = (await tx
    .select({ id: salesOrders.id, status: salesOrders.status, total: salesOrders.total })
    .from(salesOrders)
    .where(and(eq(salesOrders.id, salesOrderId), eq(salesOrders.organizationId, organizationId)))
    .for("update")) as Array<{ id: string; status: SalesOrderStatus; total: string }>;
  const order = orders[0];
  if (!order) return;
  const invoices = await tx
    .select({ status: customerInvoices.status, totalAmount: customerInvoices.totalAmount, paidAmount: customerInvoices.paidAmount })
    .from(customerInvoices)
    .where(and(eq(customerInvoices.salesOrderId, salesOrderId), eq(customerInvoices.organizationId, organizationId)));
  const { status } = deriveSalesOrderBilling(order, invoices);
  if (status !== order.status) {
    await tx.update(salesOrders).set({ status, updatedAt: new Date() }).where(eq(salesOrders.id, order.id));
  }
}

async function loadDetail(ex: Executor, scope: InvoiceScope, id: string): Promise<InvoiceDetail | undefined> {
  const [invoice] = await ex
    .select()
    .from(customerInvoices)
    .where(and(eq(customerInvoices.id, id), eq(customerInvoices.organizationId, scope.organizationId)));
  if (!invoice) return undefined;
  const items = await ex
    .select()
    .from(customerInvoiceItems)
    .where(eq(customerInvoiceItems.customerInvoiceId, id))
    .orderBy(customerInvoiceItems.lineNumber);
  const payments = await ex
    .select()
    .from(customerPayments)
    .where(eq(customerPayments.customerInvoiceId, id))
    .orderBy(customerPayments.paymentDate, customerPayments.createdAt);
  return { invoice, items, payments };
}

/** Vero se l'ordine ha fatture emesse, saldate o scadute (non bozze né annullate). */
export async function salesOrderHasActiveInvoices(organizationId: string, salesOrderId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: customerInvoices.id })
    .from(customerInvoices)
    .where(and(
      eq(customerInvoices.salesOrderId, salesOrderId),
      eq(customerInvoices.organizationId, organizationId),
      notInArray(customerInvoices.status, ["draft", "cancelled"]),
    ))
    .limit(1);
  return !!row;
}

/** Vero se la riga d'ordine è fatturata da fatture non annullate (anche bozze). */
export async function salesOrderItemIsInvoiced(salesOrderItemId: string): Promise<boolean> {
  if (!UUID.test(salesOrderItemId)) return false;
  const [row] = await db
    .select({ id: customerInvoiceItems.id })
    .from(customerInvoiceItems)
    .innerJoin(customerInvoices, eq(customerInvoices.id, customerInvoiceItems.customerInvoiceId))
    .where(and(eq(customerInvoiceItems.salesOrderItemId, salesOrderItemId), ne(customerInvoices.status, "cancelled")))
    .limit(1);
  return !!row;
}

export const customerInvoiceDbStore: CustomerInvoiceStore = {
  refs(scope): InvoiceRefDeps {
    const org = scope.organizationId;
    return {
      getPartner: async (id) => {
        const [p] = await db
          .select({ id: partners.id, vatRate: partners.vatRate })
          .from(partners)
          .where(and(eq(partners.id, id), eq(partners.organizationId, org)));
        return p;
      },
      getOrganizationVatRate: async () => {
        const [o] = await db.select({ vat: organizations.defaultVatRate }).from(organizations).where(eq(organizations.id, org));
        return o?.vat;
      },
      getSalesOrder: async (id) => {
        const rows = (await db
          .select({ id: salesOrders.id, partnerId: salesOrders.partnerId, currency: salesOrders.currency, status: salesOrders.status })
          .from(salesOrders)
          .where(and(eq(salesOrders.id, id), eq(salesOrders.organizationId, org)))) as Array<{
          id: string; partnerId: string; currency: string; status: SalesOrderStatus;
        }>;
        return rows[0];
      },
      getSalesOrderItems: async (ids) =>
        db
          .select({
            id: salesOrderItems.id,
            salesOrderId: salesOrderItems.salesOrderId,
            description: salesOrderItems.description,
            quantity: salesOrderItems.quantity,
            unitPrice: salesOrderItems.unitPrice,
            lineTotal: salesOrderItems.lineTotal,
            projectId: salesOrderItems.projectId,
          })
          .from(salesOrderItems)
          .innerJoin(salesOrders, eq(salesOrders.id, salesOrderItems.salesOrderId))
          .where(and(inArray(salesOrderItems.id, ids), eq(salesOrders.organizationId, org))),
      getMilestones: async (ids) =>
        db
          .select({
            id: projectMilestones.id,
            projectId: projectMilestones.projectId,
            name: projectMilestones.name,
            budgetAmount: projectMilestones.budgetAmount,
            currency: projectMilestones.currency,
          })
          .from(projectMilestones)
          .where(and(inArray(projectMilestones.id, ids), eq(projectMilestones.organizationId, org))),
      getProjectIds: async (ids) =>
        (await db.select({ id: projects.id }).from(projects).where(and(inArray(projects.id, ids), eq(projects.organizationId, org))))
          .map((p) => p.id),
      getInvoicedCents: (refs, excludeInvoiceId) => invoicedCents(db, org, refs, excludeInvoiceId),
    };
  },

  async list(scope, filters) {
    return db
      .select()
      .from(customerInvoices)
      .where(and(
        eq(customerInvoices.organizationId, scope.organizationId),
        ...(filters.status ? [eq(customerInvoices.status, filters.status)] : []),
        ...(filters.partnerId ? [eq(customerInvoices.partnerId, filters.partnerId)] : []),
        ...(filters.projectId ? [eq(customerInvoices.projectId, filters.projectId)] : []),
        ...(filters.salesOrderId ? [eq(customerInvoices.salesOrderId, filters.salesOrderId)] : []),
      ))
      .orderBy(desc(customerInvoices.issueDate), desc(customerInvoices.createdAt));
  },

  get: (scope, id) => loadDetail(db, scope, id),

  async createDraft(scope, plan) {
    return db.transaction(async (tx): Promise<Result<InvoiceDetail>> => {
      const over = await recheckCaps(tx, scope.organizationId, plan);
      if (over) return over;
      const [invoice] = await tx
        .insert(customerInvoices)
        .values({ ...headerOf(plan), userId: scope.userId, organizationId: scope.organizationId, status: "draft" })
        .returning();
      const items = await insertLines(tx, invoice.id, plan);
      return { ok: true, value: { invoice, items, payments: [] } };
    });
  },

  async replaceDraft(scope, id, plan) {
    return db.transaction(async (tx): Promise<Result<InvoiceDetail> | undefined> => {
      const current = await lockInvoice(tx, scope, id);
      if (!current) return undefined;
      if (current.status !== "draft") return conflict("Si modificano solo le fatture in bozza", { status: current.status });
      const over = await recheckCaps(tx, scope.organizationId, plan, id);
      if (over) return over;
      const [invoice] = await tx
        .update(customerInvoices)
        .set({ ...headerOf(plan), updatedAt: new Date() })
        .where(eq(customerInvoices.id, id))
        .returning();
      await tx.delete(customerInvoiceItems).where(eq(customerInvoiceItems.customerInvoiceId, id));
      const items = await insertLines(tx, id, plan);
      return { ok: true, value: { invoice, items, payments: [] } };
    });
  },

  async deleteDraft(scope, id) {
    return db.transaction(async (tx): Promise<Result<null> | undefined> => {
      const current = await lockInvoice(tx, scope, id);
      if (!current) return undefined;
      if (current.status !== "draft") return conflict("Si eliminano solo le bozze: le fatture emesse si annullano", { status: current.status });
      await tx.delete(customerInvoices).where(eq(customerInvoices.id, id));
      return { ok: true, value: null };
    });
  },

  async issue(scope, id, body) {
    try {
      return await db.transaction(async (tx): Promise<Result<CustomerInvoice> | undefined> => {
        const current = await lockInvoice(tx, scope, id);
        if (!current) return undefined;
        const [{ count }] = await tx
          .select({ count: sql<number>`count(*)::int` })
          .from(customerInvoiceItems)
          .where(eq(customerInvoiceItems.customerInvoiceId, id));
        const decision = decideIssue({ ...current, lineCount: Number(count) }, body);
        if (!decision.ok) return decision;
        const { fiscalYear } = decision.value;

        // Numerazione serializzata per organizzazione e anno.
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`customer_invoice:${scope.organizationId}:${fiscalYear}`}))`);
        let invoiceNumber = decision.value.invoiceNumber;
        let sequence: number | null = null;
        if (invoiceNumber) {
          const [dup] = await tx
            .select({ id: customerInvoices.id })
            .from(customerInvoices)
            .where(and(
              eq(customerInvoices.organizationId, scope.organizationId),
              eq(customerInvoices.fiscalYear, fiscalYear),
              eq(customerInvoices.invoiceNumber, invoiceNumber),
            ));
          if (dup) return conflict(`Il numero ${invoiceNumber} esiste già per il ${fiscalYear}`);
        } else {
          const [{ max }] = await tx
            .select({ max: sql<number | null>`max(${customerInvoices.sequence})` })
            .from(customerInvoices)
            .where(and(eq(customerInvoices.organizationId, scope.organizationId), eq(customerInvoices.fiscalYear, fiscalYear)));
          sequence = Number(max ?? 0) + 1;
          invoiceNumber = formatInvoiceNumber(fiscalYear, sequence);
        }

        const [invoice] = await tx
          .update(customerInvoices)
          .set({
            status: "issued",
            invoiceNumber,
            fiscalYear,
            sequence,
            issueDate: decision.value.issueDate,
            dueDate: decision.value.dueDate,
            ...(decision.value.externalReference !== undefined ? { externalReference: decision.value.externalReference } : {}),
            issuedAt: new Date(),
            issuedBy: scope.userId,
            updatedAt: new Date(),
          })
          .where(eq(customerInvoices.id, id))
          .returning();
        await syncSalesOrderStatus(tx, scope.organizationId, invoice.salesOrderId);
        return { ok: true, value: invoice };
      });
    } catch (error) {
      // Numero inserito a mano nel frattempo uguale al progressivo: l'indice univoco lo ferma.
      if (isUniqueViolation(error)) return conflict("Numero di fattura già usato: riprova");
      throw error;
    }
  },

  async cancel(scope, id) {
    return db.transaction(async (tx): Promise<Result<CustomerInvoice> | undefined> => {
      const current = await lockInvoice(tx, scope, id);
      if (!current) return undefined;
      const decision = decideCancel(current);
      if (!decision.ok) return decision;
      const [invoice] = await tx
        .update(customerInvoices)
        .set({ status: "cancelled", cancelledAt: new Date(), updatedAt: new Date() })
        .where(eq(customerInvoices.id, id))
        .returning();
      await syncSalesOrderStatus(tx, scope.organizationId, invoice.salesOrderId);
      return { ok: true, value: invoice };
    });
  },

  async addPayment(scope, id, body, today) {
    return db.transaction(async (tx): Promise<Result<{ invoice: CustomerInvoice; payment: CustomerPayment }> | undefined> => {
      const current = await lockInvoice(tx, scope, id);
      if (!current) return undefined;
      const decision = decidePayment(current, body, today);
      if (!decision.ok) return decision;
      const { invoice: next, ...payment } = decision.value;
      const [inserted] = await tx
        .insert(customerPayments)
        .values({ ...payment, customerInvoiceId: id, organizationId: scope.organizationId, userId: scope.userId })
        .returning();
      const [invoice] = await tx
        .update(customerInvoices)
        .set({ ...next, updatedAt: new Date() })
        .where(eq(customerInvoices.id, id))
        .returning();
      await syncSalesOrderStatus(tx, scope.organizationId, invoice.salesOrderId);
      return { ok: true, value: { invoice, payment: inserted } };
    });
  },

  async deletePayment(scope, id, paymentId) {
    return db.transaction(async (tx): Promise<Result<CustomerInvoice> | undefined> => {
      const current = await lockInvoice(tx, scope, id);
      if (!current) return undefined;
      const [payment] = await tx
        .select()
        .from(customerPayments)
        .where(and(eq(customerPayments.id, paymentId), eq(customerPayments.customerInvoiceId, id)));
      if (!payment) return { ok: false, status: 404, body: { error: "Incasso non trovato" } };
      const remaining = await tx
        .select({ paymentDate: customerPayments.paymentDate })
        .from(customerPayments)
        .where(and(eq(customerPayments.customerInvoiceId, id), ne(customerPayments.id, paymentId)));
      const decision = decidePaymentRemoval(current, payment, remaining);
      if (!decision.ok) return decision;
      await tx.delete(customerPayments).where(eq(customerPayments.id, paymentId));
      const [invoice] = await tx
        .update(customerInvoices)
        .set({ ...decision.value, updatedAt: new Date() })
        .where(eq(customerInvoices.id, id))
        .returning();
      await syncSalesOrderStatus(tx, scope.organizationId, invoice.salesOrderId);
      return { ok: true, value: invoice };
    });
  },

  async listActiveWithLines(scope) {
    const invoices = await db
      .select()
      .from(customerInvoices)
      .where(and(
        eq(customerInvoices.organizationId, scope.organizationId),
        notInArray(customerInvoices.status, ["draft", "cancelled"]),
      ));
    if (!invoices.length) return [];
    const lines = await db
      .select({
        customerInvoiceId: customerInvoiceItems.customerInvoiceId,
        projectId: customerInvoiceItems.projectId,
        lineTotal: customerInvoiceItems.lineTotal,
        taxAmount: customerInvoiceItems.taxAmount,
      })
      .from(customerInvoiceItems)
      .where(inArray(customerInvoiceItems.customerInvoiceId, invoices.map((i) => i.id)))
      .orderBy(customerInvoiceItems.customerInvoiceId, customerInvoiceItems.lineNumber);
    const byInvoice = new Map<string, typeof lines>();
    for (const l of lines) {
      const list = byInvoice.get(l.customerInvoiceId) ?? [];
      list.push(l);
      byInvoice.set(l.customerInvoiceId, list);
    }
    return invoices.map((i) => ({ ...i, lines: byInvoice.get(i.id) ?? [] }));
  },

  async getSalesOrderWithInvoices(scope, orderId) {
    const orders = (await db
      .select({ id: salesOrders.id, status: salesOrders.status, total: salesOrders.total, currency: salesOrders.currency })
      .from(salesOrders)
      .where(and(eq(salesOrders.id, orderId), eq(salesOrders.organizationId, scope.organizationId)))) as Array<{
      id: string; status: SalesOrderStatus; total: string; currency: string;
    }>;
    const order = orders[0];
    if (!order) return undefined;
    const invoices = await db
      .select()
      .from(customerInvoices)
      .where(and(eq(customerInvoices.salesOrderId, orderId), eq(customerInvoices.organizationId, scope.organizationId)))
      .orderBy(customerInvoices.issueDate);
    return { order, invoices };
  },
};
