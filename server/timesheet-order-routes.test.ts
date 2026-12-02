import { describe, it, expect, vi } from "vitest";
import express from "express";
import request from "supertest";
import { registerTimesheetOrderRoutes, type TimesheetOrderRouteDeps, type TimesheetOrderScope } from "./timesheet-order-routes";
import { TimeEntriesAlreadyOrderedError, type RateAgreementLike, type TimeEntryLike, type TimesheetOrderDeps, type TimesheetOrderPlan } from "./timesheet-order";

const ORG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER_ORG = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const PARTNER = "11111111-1111-4111-8111-111111111111";
const USER = "22222222-2222-4222-8222-222222222222";
const P1 = "33333333-3333-4333-8333-333333333333";
const T1 = "55555555-5555-4555-8555-555555555551";
const ORDER = "99999999-9999-4999-8999-999999999999";
const E = (n: number) => `77777777-7777-4777-8777-${String(n).padStart(12, "0")}`;

const entry = (n: number, over: Partial<TimeEntryLike> = {}): TimeEntryLike => ({
  id: E(n), userId: USER, taskId: T1, startTime: new Date(`2026-11-${String(n).padStart(2, "0")}T09:00:00Z`), duration: 60,
  isRunning: false, salesOrderItemId: null, isBillable: true, approvalStatus: "approved",
  billRate: null, billRateCurrency: null, rateAgreementId: null, ratePartnerId: null, ...over,
});

const agreement: RateAgreementLike = {
  id: "a-partner", name: "Accordo cliente", groupingFields: ["partnerId"], groupingValues: JSON.stringify({ partnerId: PARTNER }),
  hourlyRate: "80", currency: "EUR", priority: 1, isActive: true, validFrom: new Date("2026-01-01T00:00:00Z"), validTo: null,
};

/** Ore dell'organizzazione ORG in memoria; le letture rispettano il perimetro passato dalla route. */
function setup(entries: TimeEntryLike[], createOrder?: TimesheetOrderRouteDeps["createOrder"]) {
  const scopes: TimesheetOrderScope[] = [];
  const created: TimesheetOrderPlan[] = [];
  const deps: TimesheetOrderRouteDeps = {
    planDeps: (scope): TimesheetOrderDeps => {
      scopes.push(scope);
      const inOrg = scope.organizationId === ORG;
      return {
        getPartner: async (id) => (inOrg && id === PARTNER ? { id, vatRate: null } : undefined),
        getOrganizationVatRate: async () => "22.00",
        getTimeEntries: async (ids) => (inOrg ? entries.filter((e) => ids.includes(e.id)) : []),
        getTasks: async () => [{ id: T1, title: "Interfaccia ordini", projectId: P1, taskType: "development" }],
        getProjects: async () => [{ id: P1, name: "Alfa" }],
        getHumanResourceId: async () => undefined,
        getRateAgreements: async () => [agreement],
        findOrderedInItems: async () => [],
      };
    },
    createOrder: createOrder ?? (async (plan) => {
      created.push(plan);
      return { order: { id: ORDER, orderNumber: "SO-2026-001", total: plan.total }, items: plan.lines.map((l, i) => ({ id: `item-${i}`, quantity: l.quantity })) };
    }),
  };
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => {
    req.isAuthenticated = () => true;
    req.user = { id: USER };
    next();
  });
  registerTimesheetOrderRoutes(app, deps);
  return { app, scopes, created };
}

const post = (app: express.Express, body: object, org: string | null = ORG) => {
  const r = request(app).post("/api/sales-orders/from-timesheet");
  return (org ? r.set("X-Organization-Id", org) : r).send(body);
};

describe("POST /api/sales-orders/from-timesheet", () => {
  it("201 con ordine, righe, IVA ed excludedTimeEntryIds delle ore non fatturabili (punto 17 t36)", async () => {
    const { app, scopes, created } = setup([entry(1), entry(2), entry(3, { isBillable: false })]);
    const res = await post(app, { timeEntryIds: [E(1), E(2), E(3)], partnerId: PARTNER, hourlyRate: 1 });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ id: ORDER, orderNumber: "SO-2026-001", vatRate: 22, excludedTimeEntryIds: [E(3)] });
    expect(res.body.items).toHaveLength(1);
    expect(scopes).toEqual([{ userId: USER, organizationId: ORG }]);
    // Prezzo dall'accordo (80 €/h), non dal corpo: 2 ore → 160 + IVA 22%.
    expect(created[0]).toMatchObject({ subtotal: "160.00", total: "195.20", excludedTimeEntryIds: [E(3)] });
    expect(created[0].lines[0].timeEntryIds).toEqual([E(1), E(2)]);
  });

  it("excludedTimeEntryIds vuoto se tutte le ore sono fatturabili", async () => {
    const { app } = setup([entry(1)]);
    const res = await post(app, { timeEntryIds: [E(1)], partnerId: PARTNER });
    expect(res.status).toBe(201);
    expect(res.body.excludedTimeEntryIds).toEqual([]);
  });

  it("400 senza organizzazione, 404 per partner o ore di un'altra organizzazione", async () => {
    const { app, created } = setup([entry(1)]);
    expect((await post(app, { timeEntryIds: [E(1)], partnerId: PARTNER }, null)).status).toBe(400);
    expect((await post(app, { timeEntryIds: [E(1)], partnerId: PARTNER }, OTHER_ORG)).status).toBe(404);
    expect(created).toHaveLength(0);
  });

  it("409 per ore non approvate e 422 se nessuna ora è fatturabile, senza scrivere l'ordine", async () => {
    const { app, created } = setup([entry(1, { approvalStatus: "submitted" }), entry(2, { isBillable: false })]);
    expect((await post(app, { timeEntryIds: [E(1)], partnerId: PARTNER })).status).toBe(409);
    const none = await post(app, { timeEntryIds: [E(2)], partnerId: PARTNER });
    expect(none.status).toBe(422);
    expect(none.body.excludedTimeEntryIds).toEqual([E(2)]);
    expect(created).toHaveLength(0);
  });

  it("409 se un'altra richiesta ordina le ore durante la scrittura, 500 per altri errori", async () => {
    const raced = setup([entry(1)], async () => { throw new TimeEntriesAlreadyOrderedError([E(1)]); });
    const res = await post(raced.app, { timeEntryIds: [E(1)], partnerId: PARTNER });
    expect(res.status).toBe(409);
    expect(res.body.alreadyOrdered).toEqual([{ timeEntryId: E(1), salesOrderItemId: null, salesOrderId: null }]);

    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const broken = setup([entry(1)], async () => { throw new Error("db giù"); });
    expect((await post(broken.app, { timeEntryIds: [E(1)], partnerId: PARTNER })).status).toBe(500);
    spy.mockRestore();
  });

  it("401 senza utente", async () => {
    const app = express();
    app.use(express.json());
    app.use((req: any, _res, next) => { req.isAuthenticated = () => false; next(); });
    registerTimesheetOrderRoutes(app, { planDeps: () => { throw new Error("no"); }, createOrder: async () => { throw new Error("no"); } });
    expect((await post(app, { timeEntryIds: [E(1)], partnerId: PARTNER })).status).toBe(401);
  });
});
