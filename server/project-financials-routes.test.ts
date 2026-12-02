import { describe, it, expect } from "vitest";
import express from "express";
import request from "supertest";
import { registerProjectFinancialsRoutes, type ProjectFinancialsStore } from "./project-financials-routes";
import type { ProjectFinancialsInput } from "./project-financials";

const ORG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER_ORG = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const USER = "22222222-2222-4222-8222-222222222222";
const P1 = "33333333-3333-4333-8333-333333333333";
const P2 = "44444444-4444-4444-8444-444444444444";
const P_OTHER = "55555555-5555-4555-8555-555555555555";
const NOW = new Date("2026-12-01T10:00:00Z");

const project = (id: string, budget: string | null): ProjectFinancialsInput => ({
  project: { id, name: `Progetto ${id.slice(0, 4)}`, budget, progress: 10, isBillable: true },
  tasks: [],
  hours: [{ duration: 600, approvalStatus: "approved", isRunning: false, isBillable: true, billRate: "80.00", billRateCurrency: "EUR", costRate: "50.00", ratesFrozen: true }],
  orderLines: [{ lineTotal: "2000.00", orderStatus: "accepted", currency: "EUR" }],
  invoiceLines: [],
  purchaseOrders: [],
  vendorInvoices: [],
  milestones: [],
});

function memoryStore() {
  const data: Record<string, ProjectFinancialsInput[]> = {
    [ORG]: [project(P1, "1000.00"), project(P2, null)],
    [OTHER_ORG]: [project(P_OTHER, "1000.00")],
  };
  const calls: Array<{ organizationId: string; projectId: string | undefined; now: Date }> = [];
  const store: ProjectFinancialsStore = {
    load: async (organizationId, projectId, now) => {
      calls.push({ organizationId, projectId, now });
      const rows = data[organizationId] ?? [];
      return projectId ? rows.filter((r) => r.project.id === projectId) : rows;
    },
  };
  return { store, calls };
}

function appWith(store: ProjectFinancialsStore, opts: { authenticated?: boolean } = {}) {
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => {
    req.isAuthenticated = () => opts.authenticated !== false;
    req.user = opts.authenticated === false ? undefined : { id: USER };
    next();
  });
  registerProjectFinancialsRoutes(app, store, { now: () => NOW, isOrganizationMember: async (_u, org) => org === ORG });
  return app;
}

describe("GET /api/projects/:id/financials", () => {
  it("restituisce ricavi, costi, margine, budget e stima a finire del progetto dell'organizzazione", async () => {
    const m = memoryStore();
    const res = await request(appWith(m.store)).get(`/api/projects/${P1}/financials`).set("X-Organization-Id", ORG);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      projectId: P1,
      currency: "EUR",
      revenue: { ordered: "2000.00", actual: "800.00", actualSource: "hours", hoursValueApproved: "800.00", hoursValuePending: "0.00" },
      hours: { billable: 10, approvedBillable: 10, pendingBillable: 0, rejectedBillable: 0 },
      cost: { internal: "500.00", actual: "500.00" },
      margin: { amount: "300.00", percent: 37.5 },
      budget: { amount: "1000.00", consumedPercent: 50, progressPercent: 10, aheadOfProgress: true },
    });
    expect(res.body.warnings.map((w: any) => w.code)).toContain("budget_ahead_of_progress");
    expect(m.calls).toEqual([{ organizationId: ORG, projectId: P1, now: NOW }]);
  });

  it("404 per un progetto di un'altra organizzazione o inesistente, id non valido", async () => {
    const app = appWith(memoryStore().store);
    expect((await request(app).get(`/api/projects/${P_OTHER}/financials`).set("X-Organization-Id", ORG)).status).toBe(404);
    expect((await request(app).get(`/api/projects/not-a-uuid/financials`).set("X-Organization-Id", ORG)).status).toBe(404);
  });

  it("401 senza utente, 400 senza organizzazione, 404 fuori dalle organizzazioni dell'utente", async () => {
    const m = memoryStore();
    expect((await request(appWith(m.store, { authenticated: false })).get(`/api/projects/${P1}/financials`)).status).toBe(401);
    const app = appWith(m.store);
    const noOrg = await request(app).get(`/api/projects/${P1}/financials`);
    expect(noOrg.status).toBe(400);
    expect(noOrg.body.code).toBe("organization_required");
    expect((await request(app).get(`/api/projects/${P_OTHER}/financials`).set("X-Organization-Id", OTHER_ORG)).status).toBe(404);
    expect(m.calls).toHaveLength(0);
  });

  it("500 se il calcolo fallisce", async () => {
    const store: ProjectFinancialsStore = { load: async () => { throw new Error("db giù"); } };
    const res = await request(appWith(store)).get(`/api/projects/${P1}/financials`).set("X-Organization-Id", ORG);
    expect(res.status).toBe(500);
  });
});

describe("GET /api/projects/batch-financials", () => {
  it("sintesi di ogni progetto dell'organizzazione, senza quelli di altre", async () => {
    const res = await request(appWith(memoryStore().store)).get("/api/projects/batch-financials").set("X-Organization-Id", ORG);
    expect(res.status).toBe(200);
    expect(Object.keys(res.body).sort()).toEqual([P1, P2].sort());
    expect(res.body[P1]).toMatchObject({ margin: "300.00", marginPercent: 37.5, budgetConsumedPercent: 50, aheadOfProgress: true });
    expect(res.body[P2]).toMatchObject({ budgetConsumedPercent: null, aheadOfProgress: false });
    expect(res.body[P2].warnings).toContain("no_budget");
  });

  it("404 fuori dalle organizzazioni dell'utente", async () => {
    const res = await request(appWith(memoryStore().store)).get("/api/projects/batch-financials").set("X-Organization-Id", OTHER_ORG);
    expect(res.status).toBe(404);
  });
});
