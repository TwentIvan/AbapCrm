import { describe, it, expect, vi } from "vitest";
import express from "express";
import request from "supertest";
import { registerCustomerInvoiceRoutes, type CustomerInvoiceStore, type InvoiceDetail } from "./customer-invoice-routes";
import {
  decideCancel,
  decideIssue,
  decidePayment,
  formatInvoiceNumber,
  type InvoicePlan,
  type InvoiceRefDeps,
} from "./customer-invoices";

const ORG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER_ORG = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const PARTNER = "11111111-1111-4111-8111-111111111111";
const ORDER = "22222222-2222-4222-8222-222222222222";
const ITEM = "33333333-3333-4333-8333-333333333331";
const MISSING = "99999999-9999-4999-8999-999999999999";
const NOW = new Date("2026-12-01T10:00:00Z");

/** Store in memoria che applica le stesse regole del database (decide*). */
function memoryStore() {
  const invoices = new Map<string, InvoiceDetail>();
  let seq = 0;
  let nextId = 1;
  const newId = () => `cccccccc-cccc-4ccc-8ccc-${String(nextId++).padStart(12, "0")}`;
  const order = { id: ORDER, status: "accepted" as const, total: "1220.00", currency: "EUR" };

  const refs: InvoiceRefDeps = {
    getPartner: async (id) => (id === PARTNER ? { id, vatRate: null } : undefined),
    getOrganizationVatRate: async () => "22.00",
    getSalesOrder: async (id) => (id === ORDER ? { id, partnerId: PARTNER, currency: "EUR", status: "accepted" } : undefined),
    getSalesOrderItems: async (ids) =>
      ids.includes(ITEM)
        ? [{ id: ITEM, salesOrderId: ORDER, description: "Sviluppo", quantity: "10.00", unitPrice: "100.00", lineTotal: "1000.00", projectId: null }]
        : [],
    getMilestones: async () => [],
    getProjectIds: async () => [],
    getInvoicedCents: async (_refs, exclude) => {
      let cents = 0;
      for (const d of invoices.values()) {
        if (d.invoice.id === exclude || d.invoice.status === "cancelled") continue;
        for (const item of d.items) if (item.salesOrderItemId === ITEM) cents += Math.round(Number(item.lineTotal) * 100);
      }
      return { salesOrderItems: { [ITEM]: cents }, milestones: {} };
    },
  };

  const toDetail = (plan: InvoicePlan, id: string, userId: string): InvoiceDetail => ({
    invoice: {
      id,
      userId,
      organizationId: ORG,
      partnerId: plan.partnerId,
      salesOrderId: plan.salesOrderId,
      projectId: plan.projectId,
      invoiceNumber: null,
      fiscalYear: null,
      sequence: null,
      externalReference: plan.externalReference,
      status: "draft",
      issueDate: plan.issueDate,
      dueDate: plan.dueDate,
      subtotal: plan.subtotal,
      taxAmount: plan.taxAmount,
      totalAmount: plan.totalAmount,
      paidAmount: "0.00",
      currency: plan.currency,
      description: plan.description,
      notes: plan.notes,
      issuedAt: null,
      issuedBy: null,
      paidAt: null,
      cancelledAt: null,
      createdAt: NOW,
      updatedAt: NOW,
    },
    items: plan.lines.map((l, i) => ({ ...l, id: `item-${i}`, customerInvoiceId: id, createdAt: NOW })),
    payments: [],
  });

  const store: CustomerInvoiceStore = {
    refs: () => refs,
    list: async (_s, f) =>
      Array.from(invoices.values()).map((d) => d.invoice).filter((i) => !f.status || i.status === f.status),
    get: async (_s, id) => invoices.get(id),
    createDraft: async (scope, plan) => {
      const id = newId();
      const d = toDetail(plan, id, scope.userId);
      invoices.set(id, d);
      return { ok: true, value: d };
    },
    replaceDraft: async (scope, id, plan) => {
      const current = invoices.get(id);
      if (!current) return undefined;
      if (current.invoice.status !== "draft") return { ok: false, status: 409, body: { error: "non bozza" } };
      const d = toDetail(plan, id, scope.userId);
      invoices.set(id, d);
      return { ok: true, value: d };
    },
    deleteDraft: async (_s, id) => {
      const current = invoices.get(id);
      if (!current) return undefined;
      if (current.invoice.status !== "draft") return { ok: false, status: 409, body: { error: "non bozza" } };
      invoices.delete(id);
      return { ok: true, value: null };
    },
    issue: async (scope, id, body) => {
      const current = invoices.get(id);
      if (!current) return undefined;
      const decision = decideIssue({ ...current.invoice, lineCount: current.items.length }, body);
      if (!decision.ok) return decision;
      Object.assign(current.invoice, {
        status: "issued",
        invoiceNumber: decision.value.invoiceNumber ?? formatInvoiceNumber(decision.value.fiscalYear, ++seq),
        fiscalYear: decision.value.fiscalYear,
        issueDate: decision.value.issueDate,
        dueDate: decision.value.dueDate,
        issuedBy: scope.userId,
      });
      return { ok: true, value: current.invoice };
    },
    cancel: async (_s, id) => {
      const current = invoices.get(id);
      if (!current) return undefined;
      const decision = decideCancel(current.invoice);
      if (!decision.ok) return decision;
      current.invoice.status = "cancelled";
      return { ok: true, value: current.invoice };
    },
    addPayment: async (scope, id, body, today) => {
      const current = invoices.get(id);
      if (!current) return undefined;
      const decision = decidePayment(current.invoice, body, today);
      if (!decision.ok) return decision;
      const { invoice: next, ...p } = decision.value;
      Object.assign(current.invoice, next);
      const payment = { ...p, id: newId(), organizationId: ORG, userId: scope.userId, customerInvoiceId: id, createdAt: NOW };
      current.payments.push(payment);
      return { ok: true, value: { invoice: current.invoice, payment } };
    },
    deletePayment: async () => undefined,
    listActiveWithLines: async () =>
      Array.from(invoices.values())
        .filter((d) => d.invoice.status !== "draft" && d.invoice.status !== "cancelled")
        .map((d) => ({ ...d.invoice, lines: d.items })),
    getSalesOrderWithInvoices: async (_s, orderId) =>
      orderId === ORDER
        ? { order, invoices: Array.from(invoices.values()).map((d) => d.invoice).filter((i) => i.salesOrderId === ORDER) }
        : undefined,
  };
  return { store, invoices };
}

function setup(opts: { user?: boolean; token?: boolean } = {}) {
  const { store, invoices } = memoryStore();
  const isOrganizationMember = vi.fn(async (_u: string, org: string) => org === ORG);
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => {
    if (opts.user !== false) req.user = { id: "u1" };
    if (opts.token) req.apiToken = { id: 7, organizationId: ORG };
    req.isAuthenticated = () => !!req.user;
    next();
  });
  registerCustomerInvoiceRoutes(app, store, { now: () => NOW, isOrganizationMember });
  return { app, invoices, isOrganizationMember };
}

const withOrg = (r: request.Test, org = ORG) => r.set("X-Organization-Id", org);

async function createDraft(app: express.Express, body: Record<string, unknown> = { salesOrderId: ORDER, lines: [{ salesOrderItemId: ITEM }] }) {
  const res = await withOrg(request(app).post("/api/customer-invoices")).send(body);
  expect(res.status).toBe(201);
  return res.body;
}

describe("route delle fatture attive", () => {
  it("401 senza utente, 400 senza organizzazione, 404 fuori dalle proprie organizzazioni", async () => {
    expect((await request(setup({ user: false }).app).get("/api/customer-invoices")).status).toBe(401);
    const { app } = setup();
    const noOrg = await request(app).get("/api/customer-invoices");
    expect(noOrg.status).toBe(400);
    expect(noOrg.body.code).toBe("organization_required");
    expect((await withOrg(request(app).get("/api/customer-invoices"), OTHER_ORG)).status).toBe(404);
  });

  it("crea la bozza dall'ordine, con totali e stato", async () => {
    const { app } = setup();
    const body = await createDraft(app);
    expect(body).toMatchObject({ status: "draft", partnerId: PARTNER, subtotal: "1000.00", totalAmount: "1220.00", dueDate: "2026-12-31" });
    expect(body.items).toHaveLength(1);
    const read = await withOrg(request(app).get(`/api/customer-invoices/${body.id}`));
    expect(read.status).toBe(200);
    expect((await withOrg(request(app).get(`/api/customer-invoices/${MISSING}`))).status).toBe(404);
    expect((await withOrg(request(app).get("/api/customer-invoices/non-uuid"))).status).toBe(404);
  });

  it("400 e 404 dalla validazione, 409 per la doppia fatturazione della riga d'ordine", async () => {
    const { app } = setup();
    expect((await withOrg(request(app).post("/api/customer-invoices")).send({ lines: [] })).status).toBe(400);
    expect((await withOrg(request(app).post("/api/customer-invoices")).send({ partnerId: MISSING, lines: [{ description: "x", unitPrice: 1 }] })).status).toBe(404);
    await createDraft(app);
    const again = await withOrg(request(app).post("/api/customer-invoices")).send({ salesOrderId: ORDER, lines: [{ salesOrderItemId: ITEM }] });
    expect(again.status).toBe(409);
    expect(again.body.overInvoiced[0]).toMatchObject({ id: ITEM, alreadyInvoiced: "1000.00" });
  });

  it("la bozza si sostituisce escludendo sé stessa dal già fatturato", async () => {
    const { app } = setup();
    const draft = await createDraft(app);
    const res = await withOrg(request(app).put(`/api/customer-invoices/${draft.id}`))
      .send({ salesOrderId: ORDER, lines: [{ salesOrderItemId: ITEM, quantity: 5, unitPrice: 100 }] });
    expect(res.status).toBe(200);
    expect(res.body.subtotal).toBe("500.00");
  });

  it("emissione: con un token 403, senza conferma 400, con conferma numero progressivo", async () => {
    const tokenSetup = setup({ token: true });
    const draftByAgent = await createDraft(tokenSetup.app);
    const byToken = await withOrg(request(tokenSetup.app).post(`/api/customer-invoices/${draftByAgent.id}/issue`)).send({ confirm: true });
    expect(byToken.status).toBe(403);

    const { app } = setup();
    const draft = await createDraft(app);
    expect((await withOrg(request(app).post(`/api/customer-invoices/${draft.id}/issue`)).send({})).status).toBe(400);
    const issued = await withOrg(request(app).post(`/api/customer-invoices/${draft.id}/issue`)).send({ confirm: true });
    expect(issued.status).toBe(200);
    expect(issued.body).toMatchObject({ status: "issued", invoiceNumber: "FT-2026-001", fiscalYear: 2026, residualAmount: "1220.00" });
    expect((await withOrg(request(app).post(`/api/customer-invoices/${draft.id}/issue`)).send({ confirm: true })).status).toBe(409);
    expect((await withOrg(request(app).delete(`/api/customer-invoices/${draft.id}`))).status).toBe(409);
    expect((await withOrg(request(app).post(`/api/customer-invoices/${MISSING}/issue`)).send({ confirm: true })).status).toBe(404);
  });

  it("incassi parziali fino al saldo e stato dell'ordine derivato", async () => {
    const { app } = setup();
    const draft = await createDraft(app);
    await withOrg(request(app).post(`/api/customer-invoices/${draft.id}/issue`)).send({ confirm: true });

    const first = await withOrg(request(app).post(`/api/customer-invoices/${draft.id}/payments`)).send({ amount: 220, paymentDate: "2026-12-01" });
    expect(first.status).toBe(201);
    expect(first.body.invoice).toMatchObject({ status: "issued", paidAmount: "220.00", residualAmount: "1000.00" });

    const billing = await withOrg(request(app).get(`/api/sales-orders/${ORDER}/billing`));
    expect(billing.body).toMatchObject({ billingStatus: "invoiced", status: "invoiced", invoicedAmount: "1220.00", paidAmount: "220.00" });

    expect((await withOrg(request(app).post(`/api/customer-invoices/${draft.id}/payments`)).send({ amount: 1000.01 })).status).toBe(409);
    const last = await withOrg(request(app).post(`/api/customer-invoices/${draft.id}/payments`)).send({ amount: 1000 });
    expect(last.body.invoice).toMatchObject({ status: "paid", residualAmount: "0.00" });
    expect((await withOrg(request(app).get(`/api/sales-orders/${ORDER}/billing`))).body.status).toBe("paid");
    expect((await withOrg(request(app).post(`/api/customer-invoices/${draft.id}/cancel`))).status).toBe(409);
    expect((await withOrg(request(app).get(`/api/sales-orders/${MISSING}/billing`))).status).toBe(404);
  });

  it("filtro overdue, scadenzario e fatturato", async () => {
    const { app } = setup();
    const draft = await createDraft(app, { salesOrderId: ORDER, issueDate: "2026-09-01", dueDate: "2026-10-01", lines: [{ salesOrderItemId: ITEM }] });
    await withOrg(request(app).post(`/api/customer-invoices/${draft.id}/issue`)).send({ confirm: true });

    const overdue = await withOrg(request(app).get("/api/customer-invoices?status=overdue"));
    expect(overdue.body.map((i: any) => [i.id, i.status])).toEqual([[draft.id, "overdue"]]);
    expect((await withOrg(request(app).get("/api/customer-invoices?status=issued"))).body).toEqual([]);
    expect((await withOrg(request(app).get("/api/customer-invoices?status=boh"))).status).toBe(400);
    expect((await withOrg(request(app).get("/api/customer-invoices?partnerId=x"))).status).toBe(400);

    const schedule = await withOrg(request(app).get("/api/customer-invoices/schedule"));
    expect(schedule.body).toMatchObject({ asOf: "2026-12-01", items: [{ id: draft.id, daysOverdue: 61, bucket: "61_90" }], totals: { EUR: { total: "1220.00" } } });
    expect((await withOrg(request(app).get("/api/customer-invoices/schedule?asOf=ieri"))).status).toBe(400);

    const revenue = await withOrg(request(app).get("/api/customer-invoices/revenue?groupBy=partner&from=2026-01-01"));
    expect(revenue.body.rows).toEqual([expect.objectContaining({ key: PARTNER, netAmount: "1000.00", residualAmount: "1220.00" })]);
    expect((await withOrg(request(app).get("/api/customer-invoices/revenue?groupBy=mese"))).status).toBe(400);
  });

  it("annullamento di un'emessa senza incassi, poi la riga d'ordine torna fatturabile", async () => {
    const { app } = setup();
    const draft = await createDraft(app);
    await withOrg(request(app).post(`/api/customer-invoices/${draft.id}/issue`)).send({ confirm: true });
    const cancelled = await withOrg(request(app).post(`/api/customer-invoices/${draft.id}/cancel`));
    expect(cancelled.body.status).toBe("cancelled");
    await createDraft(app);
  });

  it("errore del controllo di appartenenza → 500 senza dettagli", async () => {
    const { app, isOrganizationMember } = setup();
    isOrganizationMember.mockRejectedValueOnce(new Error("db giù"));
    const res = await withOrg(request(app).get("/api/customer-invoices"));
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain("db giù");
  });
});
