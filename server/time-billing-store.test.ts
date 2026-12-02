// Store delle ore (voce 413) contro un database finto: drizzle con il driver pg-proxy registra l'SQL generato e
// restituisce le righe preparate dal test. Verifica le condizioni delle WHERE (stato di partenza, organizzazione).
import { describe, it, expect, vi, beforeEach } from "vitest";
import { getTableColumns } from "drizzle-orm";
import { timesheets } from "@shared/schema";

type Query = { sql: string; params: unknown[] };
const h = vi.hoisted(() => ({
  queries: [] as Array<{ sql: string; params: unknown[] }>,
  respond: (_sql: string, _params: unknown[]): unknown[][] => [],
}));

vi.mock("./db", async () => {
  const { drizzle } = await import("drizzle-orm/pg-proxy");
  const schema = await import("@shared/schema");
  const db: any = drizzle(async (sql, params) => {
    h.queries.push({ sql, params });
    return { rows: h.respond(sql, params) };
  }, { schema });
  // Il driver pg-proxy non ha transazioni: qui basta eseguire il corpo sullo stesso db.
  db.transaction = async (fn: (tx: unknown) => unknown) => fn(db);
  return { db };
});

import { timeApprovalDbStore, updateTimeEntryIfUnchanged } from "./time-billing-store";
import { ApprovalConflictError } from "./time-approval-routes";

const ORG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const USER = "22222222-2222-4222-8222-222222222222";
const TS = "88888888-8888-4888-8888-888888888888";
const E1 = "77777777-7777-4777-8777-000000000001";
const E2 = "77777777-7777-4777-8777-000000000002";
const scope = { userId: USER, organizationId: ORG };

/** Riga di timesheet nell'ordine delle colonne (modalità array del driver). */
const timesheetRow = (over: Record<string, unknown> = {}) =>
  Object.keys(getTableColumns(timesheets)).map((key) => ({ id: TS, userId: USER, status: "approved", ...over } as Record<string, unknown>)[key] ?? null);

const updatesOf = (table: string) => h.queries.filter((q) => q.sql.startsWith(`update "${table}"`));
const whereOf = (q: Query) => q.sql.slice(q.sql.indexOf(" where "));

beforeEach(() => {
  h.queries.length = 0;
  h.respond = () => [];
});

const patch = { status: "approved" as const, approvedAt: new Date("2026-12-01T10:00:00Z"), approvedByName: "M", approvedByUserId: USER, approvalNote: null };

describe("commitApproval: condizione sullo stato di partenza (punto 9 t36)", () => {
  it("aggiorna ogni ora solo se è ancora nello stato letto, nell'organizzazione e non ordinata", async () => {
    h.respond = (sql, params) => (sql.startsWith('update "time_entries"') ? [[params.find((p) => p === E1 || p === E2)]] : []);
    await timeApprovalDbStore.commitApproval(scope, [
      { id: E1, fromStatus: "submitted", approvalStatus: "approved", approvedAt: patch.approvedAt },
      { id: E2, fromStatus: "draft", approvalStatus: "approved", approvedAt: patch.approvedAt },
    ]);
    const [first, second] = updatesOf("time_entries");
    expect(whereOf(first)).toContain('"time_entries"."approval_status" = $');
    expect(whereOf(first)).toContain('"time_entries"."organization_id" = $');
    expect(whereOf(first)).toContain('"time_entries"."sales_order_item_id" is null');
    expect(first.params).toEqual(expect.arrayContaining([E1, USER, ORG, "submitted"]));
    expect(second.params).toEqual(expect.arrayContaining([E2, "draft"]));
  });

  it("ApprovalConflictError con le ore non aggiornate (cambiate nel frattempo), senza toccare il timesheet", async () => {
    h.respond = (sql, params) => (sql.startsWith('update "time_entries"') && params.includes(E1) ? [[E1]] : []);
    const commit = timeApprovalDbStore.commitApproval(
      scope,
      [
        { id: E1, fromStatus: "submitted", approvalStatus: "approved", approvedAt: patch.approvedAt },
        { id: E2, fromStatus: "submitted", approvalStatus: "approved", approvedAt: patch.approvedAt },
      ],
      { id: TS, expectedStatus: "sent", patch },
    );
    await expect(commit).rejects.toBeInstanceOf(ApprovalConflictError);
    await expect(commit).rejects.toMatchObject({ timeEntryIds: [E2], timesheetChanged: false });
    expect(updatesOf("timesheets")).toHaveLength(0);
  });

  it("aggiorna il timesheet solo se è ancora nello stato letto", async () => {
    h.respond = (sql) => (sql.startsWith('update "timesheets"') ? [timesheetRow()] : []);
    const saved = await timeApprovalDbStore.commitApproval(scope, [], { id: TS, expectedStatus: "sent", patch });
    expect(saved?.id).toBe(TS);
    const [update] = updatesOf("timesheets");
    expect(whereOf(update)).toContain('"timesheets"."status" = $');
    expect(update.params).toEqual(expect.arrayContaining([TS, USER, "sent"]));
  });

  it("timesheet cambiato di stato: ApprovalConflictError; timesheet sparito: undefined (404)", async () => {
    h.respond = (sql) => (sql.startsWith('select "id" from "timesheets"') ? [[TS]] : []);
    await expect(timeApprovalDbStore.commitApproval(scope, [], { id: TS, expectedStatus: "sent", patch }))
      .rejects.toMatchObject({ timesheetChanged: true });
    h.respond = () => [];
    expect(await timeApprovalDbStore.commitApproval(scope, [], { id: TS, expectedStatus: "sent", patch })).toBeUndefined();
  });
});

describe("updateTimeEntryIfUnchanged (PUT /api/time-entries/:id, punto 9 t36)", () => {
  it("aggiorna solo se approvazione e riga d'ordine sono quelle lette; undefined se nessuna riga cambia", async () => {
    const result = await updateTimeEntryIfUnchanged(
      { id: E1, userId: USER, approvalStatus: "submitted", salesOrderItemId: null },
      { description: "nuova" },
    );
    expect(result).toBeUndefined();
    const [update] = updatesOf("time_entries");
    expect(whereOf(update)).toContain('"time_entries"."approval_status" = $');
    expect(whereOf(update)).toContain('"time_entries"."sales_order_item_id" is null');
    expect(update.params).toEqual(expect.arrayContaining([E1, USER, "submitted"]));
  });

  it("su un'ora già ordinata richiede la stessa riga d'ordine", async () => {
    await updateTimeEntryIfUnchanged(
      { id: E1, userId: USER, approvalStatus: "approved", salesOrderItemId: "item-1" },
      { description: "nota" },
    );
    const [update] = updatesOf("time_entries");
    expect(whereOf(update)).toContain('"time_entries"."sales_order_item_id" = $');
    expect(update.params).toEqual(expect.arrayContaining(["approved", "item-1"]));
  });
});

describe("perimetro per organizzazione di timesheet e accordi (punti 10 e 11 t36)", () => {
  it("getTimesheet filtra per utente e organizzazione", async () => {
    await timeApprovalDbStore.getTimesheet(scope, TS);
    const [select] = h.queries;
    expect(select.sql).toContain('from "timesheets"');
    expect(whereOf(select)).toContain('"timesheets"."organization_id" = $');
    expect(select.params).toEqual(expect.arrayContaining([TS, USER, ORG]));
  });

  it("commitApproval aggiorna (e ricontrolla) il timesheet solo nell'organizzazione", async () => {
    await timeApprovalDbStore.commitApproval(scope, [], { id: TS, expectedStatus: "sent", patch });
    const [update] = updatesOf("timesheets");
    expect(whereOf(update)).toContain('"timesheets"."organization_id" = $');
    expect(update.params).toEqual(expect.arrayContaining([ORG]));
    const recheck = h.queries.find((q) => q.sql.startsWith('select "id" from "timesheets"'))!;
    expect(whereOf(recheck)).toContain('"timesheets"."organization_id" = $');
  });

  it("il congelamento della tariffa usa solo gli accordi dell'organizzazione dell'ora", async () => {
    const { freezeTimeEntryRates } = await import("./time-billing-store");
    const entry = { id: E1, userId: USER, organizationId: ORG, taskId: "task", startTime: new Date("2026-11-30T09:00:00Z") };
    await freezeTimeEntryRates(entry as never, new Date("2026-12-01T10:00:00Z"));
    const agreements = h.queries.find((q) => q.sql.includes('from "rate_agreements"'))!;
    expect(whereOf(agreements)).toContain('"rate_agreements"."organization_id" = $');
    expect(whereOf(agreements)).toContain('"rate_agreements"."organization_id" is null');
    expect(agreements.params).toEqual(expect.arrayContaining([USER, ORG]));
  });

  it("la marginalità carica gli accordi solo dell'organizzazione (ore non congelate)", async () => {
    const { projectFinancialsDbStore } = await import("./project-financials-store");
    const PROJECT = "33333333-3333-4333-8333-333333333333";
    h.respond = (sql) => {
      if (sql.startsWith('select "id", "name"') && sql.includes('from "projects"')) return [[PROJECT, "Alfa", null, 0, true, null]];
      // projectId, taskId, taskType, userId, startTime, duration, isRunning, isBillable, approvalStatus, billRate, currency, costRate, ratesFrozenAt
      if (sql.includes('from "time_entries"')) return [[PROJECT, "task", "dev", USER, "2026-11-30 09:00:00", 60, false, true, "submitted", null, null, null, null]];
      return [];
    };
    await projectFinancialsDbStore.load(ORG, PROJECT, new Date("2026-12-01T10:00:00Z"));
    const agreements = h.queries.find((q) => q.sql.includes('from "rate_agreements"'))!;
    expect(agreements).toBeDefined();
    expect(whereOf(agreements)).toContain('"rate_agreements"."organization_id" = $');
    expect(agreements.params).toEqual(expect.arrayContaining([USER, ORG]));
  });

  it("la marginalità legge lo stato di approvazione delle ore (punto 2 t36)", async () => {
    const { projectFinancialsDbStore } = await import("./project-financials-store");
    const { computeProjectFinancials } = await import("./project-financials");
    const PROJECT = "33333333-3333-4333-8333-333333333333";
    const FROZEN = "2026-11-30 10:00:00";
    h.respond = (sql) => {
      if (sql.startsWith('select "id", "name"') && sql.includes('from "projects"')) return [[PROJECT, "Alfa", null, 0, true, null]];
      if (sql.includes('from "time_entries"')) {
        return [
          [PROJECT, "task", "dev", USER, "2026-11-30 09:00:00", 60, false, true, "approved", "100.00", "EUR", "40.00", FROZEN],
          [PROJECT, "task", "dev", USER, "2026-11-30 11:00:00", 120, false, true, "rejected", "100.00", "EUR", "40.00", FROZEN],
        ];
      }
      return [];
    };
    const [input] = await projectFinancialsDbStore.load(ORG, PROJECT, new Date("2026-12-01T10:00:00Z"));
    const hoursQuery = h.queries.find((q) => q.sql.includes('from "time_entries"'))!;
    expect(hoursQuery.sql).toContain('"time_entries"."approval_status"');
    expect(input.hours.map((x) => x.approvalStatus)).toEqual(["approved", "rejected"]);
    const f = computeProjectFinancials(input);
    expect(f.revenue).toMatchObject({ hoursValue: "100.00", actual: "100.00" });
    expect(f.hours).toMatchObject({ approvedBillable: 1, rejectedBillable: 2 });
  });
});
