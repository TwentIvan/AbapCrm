import { describe, it, expect, beforeEach } from "vitest";
import express from "express";
import request from "supertest";
import type { Timesheet } from "@shared/schema";
import { ApprovalConflictError, registerTimeApprovalRoutes, type BillabilityRow, type TimeApprovalStore } from "./time-approval-routes";
import type { ApprovalEntry } from "./time-billing";

const ORG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER_ORG = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const USER = "22222222-2222-4222-8222-222222222222";
const TS = "88888888-8888-4888-8888-888888888888";
const MISSING = "99999999-9999-4999-8999-999999999999";
const PROJECT = "33333333-3333-4333-8333-333333333333";
const E = (n: number) => `77777777-7777-4777-8777-${String(n).padStart(12, "0")}`;
const NOW = new Date("2026-12-01T10:00:00Z");

type Row = ApprovalEntry & { organizationId: string; approvedAt: Date | null };

function memoryStore() {
  const entries = new Map<string, Row>();
  const add = (n: number, over: Partial<Row> = {}) =>
    entries.set(E(n), { id: E(n), organizationId: ORG, approvalStatus: "draft", salesOrderItemId: null, isRunning: false, duration: 60, approvedAt: null, ...over });
  const timesheet = { id: TS, userId: USER, status: "sent", timeEntryIds: [E(1), E(2), MISSING] } as unknown as Timesheet;
  const billability: BillabilityRow[] = [];
  const store: TimeApprovalStore = {
    // Copie, come una lettura dal database: le modifiche successive non le toccano.
    getEntries: async (_userId, ids) => ids.map((id) => entries.get(id)).filter((e): e is Row => !!e).map((e) => ({ ...e })),
    // Come lo store reale: tutto o niente, solo se ore e timesheet sono ancora nello stato letto.
    commitApproval: async (_scope, updates, ts) => {
      const changed = updates.filter((u) => {
        const e = entries.get(u.id);
        return !e || e.approvalStatus !== u.fromStatus || e.salesOrderItemId;
      });
      if (changed.length) throw new ApprovalConflictError(changed.map((u) => u.id));
      if (ts && timesheet.status !== ts.expectedStatus) throw new ApprovalConflictError([], true);
      for (const u of updates) Object.assign(entries.get(u.id)!, { approvalStatus: u.approvalStatus, approvedAt: u.approvedAt });
      if (!ts) return null;
      Object.assign(timesheet, ts.patch);
      return timesheet;
    },
    getTimesheet: async (scope, id) =>
      (scope.userId === USER && id === TS && (timesheet.organizationId ?? ORG) === scope.organizationId ? timesheet : undefined),
    listForBillability: async () => billability,
  };
  return { store, entries, add, timesheet, billability };
}

function appWith(store: TimeApprovalStore, member = true) {
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => {
    req.isAuthenticated = () => true;
    req.user = { id: USER };
    next();
  });
  registerTimeApprovalRoutes(app, store, { now: () => NOW, isOrganizationMember: async (_u, org) => member && org === ORG });
  return app;
}

describe("POST /api/time-entries/approval", () => {
  let m: ReturnType<typeof memoryStore>;
  beforeEach(() => {
    m = memoryStore();
    m.add(1);
    m.add(2, { approvalStatus: "submitted" });
  });

  it("approva le ore indicate con la data", async () => {
    const res = await request(appWith(m.store)).post("/api/time-entries/approval").set("X-Organization-Id", ORG)
      .send({ action: "approve", timeEntryIds: [E(1), E(2)] });
    expect(res.status).toBe(200);
    expect(m.entries.get(E(1))).toMatchObject({ approvalStatus: "approved", approvedAt: NOW });
    expect(m.entries.get(E(2))).toMatchObject({ approvalStatus: "approved" });
  });

  it("400 senza organizzazione, 404 fuori organizzazione o per ore di un'altra organizzazione", async () => {
    const app = appWith(m.store);
    expect((await request(app).post("/api/time-entries/approval").send({ action: "approve", timeEntryIds: [E(1)] })).status).toBe(400);
    expect((await request(app).post("/api/time-entries/approval").set("X-Organization-Id", OTHER_ORG)
      .send({ action: "approve", timeEntryIds: [E(1)] })).status).toBe(404);
    m.add(3, { organizationId: OTHER_ORG });
    const res = await request(app).post("/api/time-entries/approval").set("X-Organization-Id", ORG)
      .send({ action: "approve", timeEntryIds: [E(1), E(3), MISSING] });
    expect(res.status).toBe(404);
    expect(res.body.missingTimeEntryIds).toEqual([E(3), MISSING]);
    expect(m.entries.get(E(1))!.approvalStatus).toBe("draft");
  });

  it("409 per ore già ordinate, 400 per azione non valida", async () => {
    m.add(4, { approvalStatus: "approved", salesOrderItemId: "item" });
    const app = appWith(m.store);
    const res = await request(app).post("/api/time-entries/approval").set("X-Organization-Id", ORG)
      .send({ action: "reopen", timeEntryIds: [E(4)] });
    expect(res.status).toBe(409);
    expect(m.entries.get(E(4))!.approvalStatus).toBe("approved");
    expect((await request(app).post("/api/time-entries/approval").set("X-Organization-Id", ORG)
      .send({ action: "boh", timeEntryIds: [E(1)] })).status).toBe(400);
  });
});

describe("cambi concorrenti (punto 9 t36)", () => {
  it("409 senza modifiche se un'ora cambia stato tra la lettura e la scrittura", async () => {
    const m = memoryStore();
    m.add(1, { approvalStatus: "submitted" });
    m.add(2, { approvalStatus: "submitted" });
    const read = m.store.getEntries;
    m.store.getEntries = async (userId, ids) => {
      const rows = await read(userId, ids);
      m.entries.get(E(2))!.approvalStatus = "rejected"; // un'altra richiesta la rifiuta subito dopo la lettura
      return rows;
    };
    const res = await request(appWith(m.store)).post("/api/time-entries/approval").set("X-Organization-Id", ORG)
      .send({ action: "approve", timeEntryIds: [E(1), E(2)] });
    expect(res.status).toBe(409);
    expect(res.body.changedTimeEntryIds).toEqual([E(2)]);
    expect(m.entries.get(E(1))!.approvalStatus).toBe("submitted");
    expect(m.entries.get(E(2))!.approvalStatus).toBe("rejected");
  });

  it("409 se il timesheet cambia stato tra la lettura e la scrittura", async () => {
    const m = memoryStore();
    m.add(1, { approvalStatus: "submitted" });
    m.add(2, { approvalStatus: "submitted" });
    const read = m.store.getTimesheet;
    m.store.getTimesheet = async (...args) => {
      const row = await read(...args);
      const copy = row ? ({ ...row } as Timesheet) : row;
      m.timesheet.status = "invoiced"; // segnato come fatturato da un'altra richiesta
      return copy;
    };
    const res = await request(appWith(m.store)).post(`/api/timesheets/${TS}/approve`).set("X-Organization-Id", ORG)
      .send({ approvedByName: "M" });
    expect(res.status).toBe(409);
    expect(res.body.timesheetChanged).toBe(true);
    expect(m.timesheet.status).toBe("invoiced");
    expect(m.entries.get(E(1))!.approvalStatus).toBe("submitted");
  });
});

describe("approvazione del timesheet", () => {
  let m: ReturnType<typeof memoryStore>;
  beforeEach(() => {
    m = memoryStore();
    m.add(1, { approvalStatus: "submitted" });
    m.add(2, { approvalStatus: "submitted" });
  });

  it("approve: ore approvate, timesheet approvato con data, nome e utente; le ore eliminate si ignorano", async () => {
    const res = await request(appWith(m.store)).post(`/api/timesheets/${TS}/approve`).set("X-Organization-Id", ORG)
      .send({ approvedByName: "Mario Bianchi", approvedAt: "2026-11-30T15:00:00Z", note: "Ok da mail" });
    expect(res.status).toBe(200);
    expect(m.timesheet).toMatchObject({
      status: "approved",
      approvedByName: "Mario Bianchi",
      approvedByUserId: USER,
      approvedAt: new Date("2026-11-30T15:00:00Z"),
      approvalNote: "Ok da mail",
    });
    expect(m.entries.get(E(1))).toMatchObject({ approvalStatus: "approved", approvedAt: new Date("2026-11-30T15:00:00Z") });
    expect(res.body.updated).toHaveLength(2);
  });

  it("approve: 400 senza chi approva, 409 se già approvato", async () => {
    const app = appWith(m.store);
    expect((await request(app).post(`/api/timesheets/${TS}/approve`).set("X-Organization-Id", ORG).send({})).status).toBe(400);
    await request(app).post(`/api/timesheets/${TS}/approve`).set("X-Organization-Id", ORG).send({ approvedByName: "M" });
    expect((await request(app).post(`/api/timesheets/${TS}/approve`).set("X-Organization-Id", ORG).send({ approvedByName: "M" })).status).toBe(409);
  });

  it("reject: ore rifiutate e timesheet in bozza con la nota; 409 su un timesheet approvato", async () => {
    const app = appWith(m.store);
    const res = await request(app).post(`/api/timesheets/${TS}/reject`).set("X-Organization-Id", ORG).send({ note: "Ore del 3 da rivedere" });
    expect(res.status).toBe(200);
    expect(m.timesheet).toMatchObject({ status: "draft", approvalNote: "Ore del 3 da rivedere", approvedByName: null });
    expect(m.entries.get(E(2))!.approvalStatus).toBe("rejected");
    await request(app).post(`/api/timesheets/${TS}/approve`).set("X-Organization-Id", ORG).send({ approvedByName: "M" });
    expect((await request(app).post(`/api/timesheets/${TS}/reject`).set("X-Organization-Id", ORG).send({})).status).toBe(409);
  });

  it("reopen: solo da approvato; 409 se un'ora è già ordinata", async () => {
    const app = appWith(m.store);
    expect((await request(app).post(`/api/timesheets/${TS}/reopen`).set("X-Organization-Id", ORG).send({})).status).toBe(409);
    await request(app).post(`/api/timesheets/${TS}/approve`).set("X-Organization-Id", ORG).send({ approvedByName: "M" });
    m.entries.get(E(1))!.salesOrderItemId = "item";
    const blocked = await request(app).post(`/api/timesheets/${TS}/reopen`).set("X-Organization-Id", ORG).send({});
    expect(blocked.status).toBe(409);
    expect(m.timesheet.status).toBe("approved");
    m.entries.get(E(1))!.salesOrderItemId = null;
    const ok = await request(app).post(`/api/timesheets/${TS}/reopen`).set("X-Organization-Id", ORG).send({});
    expect(ok.status).toBe(200);
    expect(m.timesheet).toMatchObject({ status: "draft", approvedAt: null, approvedByName: null });
    expect(m.entries.get(E(1))!.approvalStatus).toBe("draft");
  });

  it("404 per un timesheet di un'altra organizzazione (punto 10 t36)", async () => {
    (m.timesheet as { organizationId: string | null }).organizationId = OTHER_ORG;
    const res = await request(appWith(m.store)).post(`/api/timesheets/${TS}/approve`).set("X-Organization-Id", ORG).send({ approvedByName: "M" });
    expect(res.status).toBe(404);
    expect(m.timesheet.status).toBe("sent");
    expect(m.entries.get(E(1))!.approvalStatus).toBe("submitted");
  });

  it("404 per un timesheet altrui o un'ora di un'altra organizzazione", async () => {
    const app = appWith(m.store);
    expect((await request(app).post(`/api/timesheets/${MISSING}/approve`).set("X-Organization-Id", ORG).send({ approvedByName: "M" })).status).toBe(404);
    m.entries.get(E(2))!.organizationId = OTHER_ORG;
    const res = await request(app).post(`/api/timesheets/${TS}/approve`).set("X-Organization-Id", ORG).send({ approvedByName: "M" });
    expect(res.status).toBe(404);
    expect(res.body.missingTimeEntryIds).toEqual([E(2)]);
    expect(m.timesheet.status).toBe("sent");
  });
});

describe("GET /api/time-entries/billability", () => {
  it("totale e per progetto", async () => {
    const m = memoryStore();
    const row = (over: Partial<BillabilityRow>): BillabilityRow => ({
      duration: 60, isRunning: false, isBillable: true, approvalStatus: "approved", salesOrderItemId: null,
      billRate: "80.00", billRateCurrency: "EUR", costRate: "30.00", projectId: PROJECT, projectName: "Alfa", ...over,
    });
    m.billability.push(row({}), row({ isBillable: false, projectId: null, projectName: null, billRate: null }), row({ duration: 120 }));
    const res = await request(appWith(m.store)).get("/api/time-entries/billability?from=2026-11-01&to=2026-11-30").set("X-Organization-Id", ORG);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      from: "2026-11-01",
      to: "2026-11-30",
      summary: { totalMinutes: 240, billableMinutes: 180, billabilityRate: 0.75, billableValue: { EUR: "240.00" }, cost: "120.00" },
    });
    expect(res.body.byProject.map((p: any) => [p.projectName, p.billabilityRate])).toEqual([["Alfa", 1], [null, 0]]);
  });

  it("400 per date o progetto non validi", async () => {
    const app = appWith(memoryStore().store);
    expect((await request(app).get("/api/time-entries/billability?from=01/11/2026").set("X-Organization-Id", ORG)).status).toBe(400);
    expect((await request(app).get("/api/time-entries/billability?from=2026-12-01&to=2026-11-01").set("X-Organization-Id", ORG)).status).toBe(400);
    expect((await request(app).get("/api/time-entries/billability?projectId=x").set("X-Organization-Id", ORG)).status).toBe(400);
  });
});
