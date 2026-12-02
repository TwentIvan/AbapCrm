import { describe, it, expect } from "vitest";
import express from "express";
import request from "supertest";
import { randomUUID } from "node:crypto";
import {
  registerResourcePlanningRoutes,
  type AllocationRow,
  type HolidayRow,
  type ResourcePlanningStore,
  type TimeOffRow,
} from "./resource-planning-routes";
import { MissingOrganizationError, readOrganizationId } from "./organization-context";
import type { PlanningInput } from "./resource-planning";

const ORG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER_ORG = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const USER = "22222222-2222-4222-8222-222222222222";
const R1 = "11111111-1111-4111-8111-111111111111";
const R_OTHER = "99999999-9999-4999-8999-999999999999";
const P1 = "33333333-3333-4333-8333-333333333333";
const P_OTHER = "44444444-4444-4444-8444-444444444444";
const D_OPEN = "55555555-5555-4555-8555-555555555555";
const D_LOST = "66666666-6666-4666-8666-666666666666";
const NOW = new Date("2026-12-07T09:00:00Z");

function memoryStore() {
  const resources: Record<string, string> = { [R1]: ORG, [R_OTHER]: OTHER_ORG };
  const projects: Record<string, string> = { [P1]: ORG, [P_OTHER]: OTHER_ORG };
  const deals: Record<string, { org: string; stage: string; probability: number; title: string }> = {
    [D_OPEN]: { org: ORG, stage: "negotiation", probability: 50, title: "Rollout" },
    [D_LOST]: { org: ORG, stage: "lost", probability: 0, title: "Persa" },
  };
  const timeOff: TimeOffRow[] = [];
  const holidays: HolidayRow[] = [];
  const allocations: AllocationRow[] = [];
  const loads: string[][] = [];

  const store: ResourcePlanningStore = {
    async loadPlanningInput(orgIds) {
      loads.push(orgIds);
      const input: PlanningInput = {
        resources: Object.entries(resources)
          .filter(([, org]) => orgIds.includes(org))
          .map(([id, org]) => ({ id, name: id === R1 ? "Anna" : "Altra", role: "developer", organizationId: org, linkedUserId: USER, startDate: null, endDate: null })),
        availability: [],
        timeOff: timeOff.filter((t) => orgIds.includes(t.organizationId)),
        holidays: holidays.filter((h) => orgIds.includes(h.organizationId)),
        tasks: orgIds.includes(ORG)
          ? [{ id: "t1", title: "Senza date", projectId: P1, assignedTo: USER, status: "todo", priority: "medium", startDate: null, dueDate: null, remainingHours: 6 }]
          : [],
        allocations: allocations
          .filter((a) => orgIds.includes(a.organizationId))
          .map((a) => ({
            ...a,
            dealTitle: a.dealId ? deals[a.dealId].title : null,
            dealStage: a.dealId ? deals[a.dealId].stage : null,
            dealProbability: a.dealId ? deals[a.dealId].probability : null,
          })),
      };
      return input;
    },
    resourceExists: async (org, id) => resources[id] === org,
    projectExists: async (org, id) => projects[id] === org,
    findDeal: async (org, id) => (deals[id]?.org === org ? { stage: deals[id].stage } : null),

    listTimeOff: async (org, f) => timeOff.filter((t) => t.organizationId === org && (!f.humanResourceId || t.humanResourceId === f.humanResourceId)),
    getTimeOff: async (org, id) => timeOff.find((t) => t.organizationId === org && t.id === id) ?? null,
    createTimeOff: async (org, _u, v) => {
      const row = { ...v, id: randomUUID(), organizationId: org };
      timeOff.push(row);
      return row;
    },
    updateTimeOff: async (org, id, v) => {
      const i = timeOff.findIndex((t) => t.organizationId === org && t.id === id);
      if (i < 0) return null;
      timeOff[i] = { ...timeOff[i], ...v };
      return timeOff[i];
    },
    deleteTimeOff: async (org, id) => {
      const i = timeOff.findIndex((t) => t.organizationId === org && t.id === id);
      if (i >= 0) timeOff.splice(i, 1);
      return i >= 0;
    },

    listHolidays: async (org) => holidays.filter((h) => h.organizationId === org),
    getHoliday: async (org, id) => holidays.find((h) => h.organizationId === org && h.id === id) ?? null,
    createHoliday: async (org, _u, v) => {
      const row = { ...v, id: randomUUID(), organizationId: org };
      holidays.push(row);
      return row;
    },
    updateHoliday: async (org, id, v) => {
      const i = holidays.findIndex((h) => h.organizationId === org && h.id === id);
      if (i < 0) return null;
      holidays[i] = { ...holidays[i], ...v };
      return holidays[i];
    },
    deleteHoliday: async (org, id) => {
      const i = holidays.findIndex((h) => h.organizationId === org && h.id === id);
      if (i >= 0) holidays.splice(i, 1);
      return i >= 0;
    },

    listAllocations: async (org, f) =>
      allocations.filter((a) => a.organizationId === org && (!f.dealId || a.dealId === f.dealId) && (!f.status || a.status === f.status)),
    getAllocation: async (org, id) => allocations.find((a) => a.organizationId === org && a.id === id) ?? null,
    createAllocation: async (org, _u, v) => {
      const row = { ...v, id: randomUUID(), organizationId: org };
      allocations.push(row);
      return row;
    },
    updateAllocation: async (org, id, v) => {
      const i = allocations.findIndex((a) => a.organizationId === org && a.id === id);
      if (i < 0) return null;
      allocations[i] = { ...allocations[i], ...v };
      return allocations[i];
    },
    deleteAllocation: async (org, id) => {
      const i = allocations.findIndex((a) => a.organizationId === org && a.id === id);
      if (i >= 0) allocations.splice(i, 1);
      return i >= 0;
    },
  };
  return { store, timeOff, holidays, allocations, loads };
}

function appWith(store: ResourcePlanningStore, opts: { authenticated?: boolean } = {}) {
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => {
    req.isAuthenticated = () => opts.authenticated !== false;
    req.user = opts.authenticated === false ? undefined : { id: USER };
    next();
  });
  registerResourcePlanningRoutes(app, store, {
    now: () => NOW,
    isOrganizationMember: async (_u, org) => org === ORG,
    resolvePlannerOrganizationIds: async (req) => {
      const org = readOrganizationId(req);
      if (!org) throw new MissingOrganizationError();
      return [org];
    },
  });
  return app;
}

describe("assenze", () => {
  it("crea, elenca, modifica ed elimina un'assenza della risorsa dell'organizzazione", async () => {
    const m = memoryStore();
    const app = appWith(m.store);
    const created = await request(app)
      .post("/api/resource-time-off")
      .set("X-Organization-Id", ORG)
      .send({ humanResourceId: R1, startDate: "2026-12-09", endDate: "2026-12-10", type: "vacation" });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ humanResourceId: R1, type: "vacation", hoursPerDay: null, organizationId: ORG });

    const list = await request(app).get(`/api/resource-time-off?humanResourceId=${R1}`).set("X-Organization-Id", ORG);
    expect(list.body).toHaveLength(1);

    const updated = await request(app)
      .put(`/api/resource-time-off/${created.body.id}`)
      .set("X-Organization-Id", ORG)
      .send({ hoursPerDay: 4, type: "leave" });
    expect(updated.status).toBe(200);
    expect(updated.body).toMatchObject({ startDate: "2026-12-09", hoursPerDay: 4, type: "leave" });

    const del = await request(app).delete(`/api/resource-time-off/${created.body.id}`).set("X-Organization-Id", ORG);
    expect(del.status).toBe(204);
    expect(m.timeOff).toHaveLength(0);
  });

  it("400 input non valido, 404 risorsa o organizzazione altrui, 409 assenze sovrapposte, 401 senza sessione", async () => {
    const m = memoryStore();
    const app = appWith(m.store);
    const body = { humanResourceId: R1, startDate: "2026-12-09", endDate: "2026-12-10" };
    expect((await request(app).post("/api/resource-time-off").set("X-Organization-Id", ORG).send({ ...body, endDate: "2026-12-01" })).status).toBe(400);
    expect((await request(app).post("/api/resource-time-off").set("X-Organization-Id", ORG).send({ ...body, humanResourceId: R_OTHER })).status).toBe(404);
    expect((await request(app).post("/api/resource-time-off").set("X-Organization-Id", OTHER_ORG).send(body)).status).toBe(404);
    expect((await request(app).post("/api/resource-time-off").send(body)).status).toBe(400);
    expect((await request(app).post("/api/resource-time-off").set("X-Organization-Id", ORG).send(body)).status).toBe(201);
    const clash = await request(app).post("/api/resource-time-off").set("X-Organization-Id", ORG).send({ ...body, startDate: "2026-12-10", endDate: "2026-12-12" });
    expect(clash.status).toBe(409);
    expect(clash.body.conflictId).toBe(m.timeOff[0].id);
    expect((await request(appWith(m.store, { authenticated: false })).get("/api/resource-time-off").set("X-Organization-Id", ORG)).status).toBe(401);
  });
});

describe("festività", () => {
  it("crea una festività, 409 sulla stessa data, aggiunge le nazionali mancanti senza doppioni", async () => {
    const m = memoryStore();
    const app = appWith(m.store);
    const first = await request(app).post("/api/organization-holidays").set("X-Organization-Id", ORG).send({ date: "2026-12-25", name: "Natale", recurring: true });
    expect(first.status).toBe(201);
    expect((await request(app).post("/api/organization-holidays").set("X-Organization-Id", ORG).send({ date: "2026-12-25", name: "Doppia" })).status).toBe(409);

    const national = await request(app).post("/api/organization-holidays/national").set("X-Organization-Id", ORG).send({ year: 2027 });
    expect(national.status).toBe(201);
    expect(national.body.skipped).toBe(1); // Natale già ricorrente
    expect(national.body.created).toHaveLength(10);
    const again = await request(app).post("/api/organization-holidays/national").set("X-Organization-Id", ORG).send({ year: 2027 });
    expect(again.body).toMatchObject({ created: [], skipped: 11 });
    expect((await request(app).post("/api/organization-holidays/national").set("X-Organization-Id", ORG).send({ year: "x" })).status).toBe(400);

    const list = await request(app).get("/api/organization-holidays").set("X-Organization-Id", ORG);
    expect(list.body[0].date).toBe("2026-12-25");
    expect(list.body).toHaveLength(11);
    expect((await request(app).delete(`/api/organization-holidays/${first.body.id}`).set("X-Organization-Id", OTHER_ORG)).status).toBe(404);
    const renamed = await request(app).put(`/api/organization-holidays/${first.body.id}`).set("X-Organization-Id", ORG).send({ name: "Santo Natale" });
    expect(renamed.body).toMatchObject({ date: "2026-12-25", name: "Santo Natale", recurring: true });
  });
});

describe("allocazioni", () => {
  it("prenota una risorsa su un progetto o un ruolo su una trattativa; 404 fuori organizzazione, 409 trattativa persa", async () => {
    const m = memoryStore();
    const app = appWith(m.store);
    const base = { humanResourceId: R1, projectId: P1, startDate: "2026-12-07", endDate: "2026-12-11", hours: 10, status: "confirmed" };
    const a1 = await request(app).post("/api/resource-allocations").set("X-Organization-Id", ORG).send(base);
    expect(a1.status).toBe(201);
    expect(a1.body).toMatchObject({ hours: 10, status: "confirmed", role: null, dealId: null });

    const a2 = await request(app)
      .post("/api/resource-allocations")
      .set("X-Organization-Id", ORG)
      .send({ role: "developer", dealId: D_OPEN, startDate: "2026-12-07", endDate: "2026-12-11", hours: 20 });
    expect(a2.status).toBe(201);
    expect(a2.body).toMatchObject({ humanResourceId: null, role: "developer", status: "tentative" });

    expect((await request(app).post("/api/resource-allocations").set("X-Organization-Id", ORG).send({ ...base, projectId: P_OTHER })).status).toBe(404);
    expect((await request(app).post("/api/resource-allocations").set("X-Organization-Id", ORG).send({ ...base, humanResourceId: R_OTHER })).status).toBe(404);
    expect((await request(app).post("/api/resource-allocations").set("X-Organization-Id", ORG).send({ ...base, projectId: null, dealId: D_LOST })).status).toBe(409);
    expect((await request(app).post("/api/resource-allocations").set("X-Organization-Id", ORG).send({ ...base, role: "developer" })).status).toBe(400);

    const filtered = await request(app).get(`/api/resource-allocations?dealId=${D_OPEN}`).set("X-Organization-Id", ORG);
    expect(filtered.body.map((a: any) => a.id)).toEqual([a2.body.id]);
    expect((await request(app).get("/api/resource-allocations?status=boh").set("X-Organization-Id", ORG)).status).toBe(400);

    const moved = await request(app).put(`/api/resource-allocations/${a1.body.id}`).set("X-Organization-Id", ORG).send({ hours: 16 });
    expect(moved.body).toMatchObject({ hours: 16, projectId: P1 });
    expect((await request(app).put(`/api/resource-allocations/${a1.body.id}`).set("X-Organization-Id", OTHER_ORG).send({ hours: 1 })).status).toBe(404);
    expect((await request(app).delete(`/api/resource-allocations/${a2.body.id}`).set("X-Organization-Id", ORG)).status).toBe(204);
    expect((await request(app).delete("/api/resource-allocations/not-a-uuid").set("X-Organization-Id", ORG)).status).toBe(404);
  });
});

describe("GET /api/resource-planner", () => {
  it("vista di squadra con assenze, allocazioni pesate e task non pianificati, nelle organizzazioni del planner", async () => {
    const m = memoryStore();
    const app = appWith(m.store);
    await request(app).post("/api/resource-time-off").set("X-Organization-Id", ORG).send({ humanResourceId: R1, startDate: "2026-12-09", endDate: "2026-12-09" });
    await request(app)
      .post("/api/resource-allocations")
      .set("X-Organization-Id", ORG)
      .send({ humanResourceId: R1, dealId: D_OPEN, startDate: "2026-12-07", endDate: "2026-12-11", hours: 40 });

    const res = await request(app).get("/api/resource-planner?startDate=2026-12-07&endDate=2026-12-14&granularity=week").set("X-Organization-Id", ORG);
    expect(res.status).toBe(200);
    expect(m.loads.at(-1)).toEqual([ORG]);
    expect(res.body.resources).toHaveLength(1);
    expect(res.body.resources[0].periods[0]).toMatchObject({ capacity: 32, timeOffHours: 8, allocationDemand: 20, tentativeDemand: 20, demand: 20 });
    expect(res.body.resources[0].unplanned).toMatchObject({ hours: 6 });
    expect(res.body.unplanned).toEqual({ hours: 6, taskCount: 1 });

    const full = await request(app).get("/api/resource-planner?startDate=2026-12-07&endDate=2026-12-14&scenario=full").set("X-Organization-Id", ORG);
    expect(full.body.resources[0].periods[0]).toMatchObject({ demand: 40, status: "over" });
  });

  it("400 senza date, con date invertite, granularità o scenario non validi; 400 senza organizzazione", async () => {
    const app = appWith(memoryStore().store);
    const get = (q: string) => request(app).get(`/api/resource-planner${q}`).set("X-Organization-Id", ORG);
    expect((await get("")).status).toBe(400);
    expect((await get("?startDate=2026-12-14&endDate=2026-12-07")).status).toBe(400);
    expect((await get("?startDate=2026-12-07&endDate=2026-12-14&granularity=year")).status).toBe(400);
    expect((await get("?startDate=2026-12-07&endDate=2026-12-14&scenario=boh")).status).toBe(400);
    expect((await request(app).get("/api/resource-planner?startDate=2026-12-07&endDate=2026-12-14")).status).toBe(400);
  });
});

describe("GET /api/resource-planner/earliest-start", () => {
  it("risponde «quando posso iniziare» dalla data di oggi o da quella indicata", async () => {
    const m = memoryStore();
    const app = appWith(m.store);
    await request(app)
      .post("/api/resource-allocations")
      .set("X-Organization-Id", ORG)
      .send({ humanResourceId: R1, projectId: P1, startDate: "2026-12-07", endDate: "2026-12-11", hours: 40, status: "confirmed" });

    const res = await request(app).get("/api/resource-planner/earliest-start?hoursPerWeek=20&weeks=2&role=developer").set("X-Organization-Id", ORG);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ from: "2026-12-07", best: { resourceId: R1, startDate: "2026-12-14" } });

    const byResource = await request(app)
      .get(`/api/resource-planner/earliest-start?hoursPerWeek=20&weeks=1&resourceId=${R1}&from=2026-12-21`)
      .set("X-Organization-Id", ORG);
    expect(byResource.body.best).toMatchObject({ startDate: "2026-12-21" });

    expect((await request(app).get("/api/resource-planner/earliest-start?weeks=2").set("X-Organization-Id", ORG)).status).toBe(400);
    expect((await request(app).get("/api/resource-planner/earliest-start?hoursPerWeek=10&weeks=60").set("X-Organization-Id", ORG)).status).toBe(400);
    expect((await request(app).get(`/api/resource-planner/earliest-start?hoursPerWeek=10&resourceId=${R_OTHER}`).set("X-Organization-Id", ORG)).status).toBe(404);
  });
});
