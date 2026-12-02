import { describe, it, expect } from "vitest";
import {
  checkEntryDelete,
  checkEntryUpdate,
  checkManualTimesheetStatus,
  decideApproval,
  defaultIsBillable,
  freezeRates,
  parseApprovalRequest,
  parseTimesheetApproval,
  shouldFreeze,
  summarizeBillability,
  type ApprovalEntry,
  type BillabilityEntry,
  type LockableEntry,
} from "./time-billing";
import type { RateAgreementLike } from "./timesheet-order";

const PARTNER = "11111111-1111-4111-8111-111111111111";
const PROJECT = "33333333-3333-4333-8333-333333333333";
const TASK = "55555555-5555-4555-8555-555555555551";
const HR = "66666666-6666-4666-8666-666666666666";
const E = (n: number) => `77777777-7777-4777-8777-${String(n).padStart(12, "0")}`;
const NOW = new Date("2026-12-01T10:00:00Z");

const agreement = (id: string, rate: string, values: Record<string, string>, over: Partial<RateAgreementLike> = {}): RateAgreementLike => ({
  id,
  name: `Accordo ${id}`,
  groupingFields: Object.keys(values),
  groupingValues: JSON.stringify(values),
  hourlyRate: rate,
  currency: "EUR",
  priority: 1,
  isActive: true,
  validFrom: new Date("2026-01-01T00:00:00Z"),
  validTo: null,
  ...over,
});

describe("defaultIsBillable", () => {
  it("il task prevale sul progetto, il progetto sul predefinito", () => {
    expect(defaultIsBillable({ isBillable: false }, { isBillable: true })).toBe(false);
    expect(defaultIsBillable({ isBillable: true }, { isBillable: false })).toBe(true);
    expect(defaultIsBillable({ isBillable: null }, { isBillable: false })).toBe(false);
    expect(defaultIsBillable({ isBillable: null }, undefined)).toBe(true);
    expect(defaultIsBillable(undefined, undefined)).toBe(true);
  });
});

describe("freezeRates", () => {
  const task = { id: TASK, projectId: PROJECT, taskType: "development" };
  const project = { id: PROJECT, clientId: PARTNER };

  it("congela la tariffa dell'accordo valido alla data dell'ora per il cliente del progetto e il costo della risorsa", () => {
    const old = agreement("old", "70", { partnerId: PARTNER }, { validTo: new Date("2026-06-30T23:59:59Z") });
    const current = agreement("new", "90", { partnerId: PARTNER }, { validFrom: new Date("2026-07-01T00:00:00Z") });
    const frozen = freezeRates(
      { startTime: new Date("2026-05-10T09:00:00Z"), task, project, humanResource: { id: HR, hourlyCost: "35" }, agreements: [current, old] },
      NOW,
    );
    expect(frozen).toEqual({
      billRate: "70.00",
      billRateCurrency: "EUR",
      rateAgreementId: "old",
      ratePartnerId: PARTNER,
      costRate: "35.00",
      ratesFrozenAt: NOW,
    });
  });

  it("vince l'accordo più specifico (risorsa) come nell'ordine", () => {
    const frozen = freezeRates(
      {
        startTime: new Date("2026-11-10T09:00:00Z"),
        task,
        project,
        humanResource: { id: HR, hourlyCost: null },
        agreements: [agreement("generic", "80", { partnerId: PARTNER }), agreement("senior", "120", { partnerId: PARTNER, humanResourceId: HR })],
      },
      NOW,
    );
    expect(frozen).toMatchObject({ billRate: "120.00", rateAgreementId: "senior", costRate: null });
  });

  it("senza accordo né costo: valori null, ma l'ora risulta congelata", () => {
    const frozen = freezeRates({ startTime: NOW, task, project: { id: PROJECT, clientId: null }, humanResource: undefined, agreements: [] }, NOW);
    expect(frozen).toEqual({ billRate: null, billRateCurrency: null, rateAgreementId: null, ratePartnerId: null, costRate: null, ratesFrozenAt: NOW });
  });
});

describe("shouldFreeze", () => {
  const closed = { taskId: TASK, startTime: new Date("2026-11-01T09:00:00Z"), isRunning: false, duration: 60, ratesFrozenAt: NOW };

  it("alla chiusura, se mai congelata, o se cambiano task o data", () => {
    expect(shouldFreeze(undefined, { ...closed, ratesFrozenAt: null })).toBe(true);
    expect(shouldFreeze({ ...closed, isRunning: true, duration: null }, closed)).toBe(true);
    expect(shouldFreeze({ ...closed, ratesFrozenAt: null }, closed)).toBe(true);
    expect(shouldFreeze(closed, { ...closed, taskId: "other" })).toBe(true);
    expect(shouldFreeze(closed, { ...closed, startTime: new Date("2026-11-02T09:00:00Z") })).toBe(true);
  });

  it("non per ore in corso né per altre modifiche di un'ora già congelata", () => {
    expect(shouldFreeze(undefined, { ...closed, isRunning: true, duration: null })).toBe(false);
    expect(shouldFreeze(closed, { ...closed, duration: 90 })).toBe(false);
    expect(shouldFreeze(closed, { ...closed, startTime: new Date(closed.startTime.toISOString()) })).toBe(false);
  });
});

const lockable = (over: Partial<LockableEntry> = {}): LockableEntry => ({
  id: E(1),
  taskId: TASK,
  startTime: new Date("2026-11-01T09:00:00Z"),
  endTime: new Date("2026-11-01T10:00:00Z"),
  duration: 60,
  isRunning: false,
  isBillable: true,
  approvalStatus: "draft",
  salesOrderItemId: null,
  ...over,
});

describe("checkEntryUpdate / checkEntryDelete", () => {
  it("un'ora in bozza si modifica e si elimina", () => {
    expect(checkEntryUpdate(lockable(), { duration: 90, isBillable: false }).ok).toBe(true);
    expect(checkEntryDelete(lockable()).ok).toBe(true);
  });

  it("un'ora approvata: 409 su durata, task, data e fatturabilità; descrizione libera", () => {
    const approved = lockable({ approvalStatus: "approved" });
    expect(checkEntryUpdate(approved, { duration: 90 })).toMatchObject({ ok: false, status: 409, body: { reason: "approved", lockedFields: ["duration"] } });
    expect(checkEntryUpdate(approved, { isBillable: false, taskId: "x" })).toMatchObject({ ok: false, body: { lockedFields: ["taskId", "isBillable"] } });
    expect(checkEntryUpdate(approved, { description: "nota" }).ok).toBe(true);
    // Stessi valori (anche come stringa ISO) non sono una modifica
    expect(checkEntryUpdate(approved, { startTime: "2026-11-01T09:00:00.000Z", duration: 60, isBillable: true }).ok).toBe(true);
    expect(checkEntryDelete(approved)).toMatchObject({ ok: false, status: 409 });
  });

  it("un'ora già ordinata è bloccata anche se non approvata", () => {
    const ordered = lockable({ salesOrderItemId: "item" });
    expect(checkEntryUpdate(ordered, { duration: 30 })).toMatchObject({ ok: false, status: 409, body: { reason: "ordered" } });
    expect(checkEntryDelete(ordered)).toMatchObject({ ok: false, body: { reason: "ordered" } });
  });
});

const approvalEntry = (n: number, approvalStatus: string, over: Partial<ApprovalEntry> = {}): ApprovalEntry => ({
  id: E(n),
  approvalStatus,
  salesOrderItemId: null,
  isRunning: false,
  duration: 60,
  ...over,
});

describe("decideApproval", () => {
  it("submit: bozza e rifiutate diventano inviate, le inviate restano", () => {
    const r = decideApproval([approvalEntry(1, "draft"), approvalEntry(2, "rejected"), approvalEntry(3, "submitted")], "submit", NOW);
    expect(r).toEqual({
      ok: true,
      value: [
        { id: E(1), fromStatus: "draft", approvalStatus: "submitted", approvedAt: null },
        { id: E(2), fromStatus: "rejected", approvalStatus: "submitted", approvedAt: null },
      ],
    });
  });

  it("approve: anche da bozza (approvazione avuta fuori dal sistema), con la data", () => {
    const r = decideApproval([approvalEntry(1, "draft"), approvalEntry(2, "submitted"), approvalEntry(3, "approved")], "approve", NOW);
    expect(r).toEqual({
      ok: true,
      value: [
        { id: E(1), fromStatus: "draft", approvalStatus: "approved", approvedAt: NOW },
        { id: E(2), fromStatus: "submitted", approvalStatus: "approved", approvedAt: NOW },
      ],
    });
  });

  it("reject di un'ora approvata: 409, va prima riaperta", () => {
    expect(decideApproval([approvalEntry(1, "approved")], "reject", NOW)).toMatchObject({
      ok: false,
      status: 409,
      body: { conflicts: [{ timeEntryId: E(1), reason: "transition" }] },
    });
    expect(decideApproval([approvalEntry(1, "approved")], "reopen", NOW)).toEqual({
      ok: true,
      value: [{ id: E(1), fromStatus: "approved", approvalStatus: "draft", approvedAt: null }],
    });
  });

  it("un'ora ordinata non cambia approvazione: 409 tutto o niente", () => {
    const r = decideApproval([approvalEntry(1, "draft"), approvalEntry(2, "approved", { salesOrderItemId: "item" })], "reopen", NOW);
    expect(r).toMatchObject({ ok: false, status: 409, body: { conflicts: [{ timeEntryId: E(2), reason: "ordered" }] } });
  });

  it("non si inviano né approvano ore in corso: 400", () => {
    expect(decideApproval([approvalEntry(1, "draft", { isRunning: true, duration: null })], "approve", NOW)).toMatchObject({
      ok: false,
      status: 400,
      body: { timeEntryIds: [E(1)] },
    });
  });
});

describe("parseApprovalRequest / parseTimesheetApproval", () => {
  it("valida azione e ore", () => {
    expect(parseApprovalRequest({ action: "approve", timeEntryIds: [E(1), E(1)] })).toEqual({ ok: true, value: { action: "approve", timeEntryIds: [E(1)] } });
    expect(parseApprovalRequest({ action: "boh", timeEntryIds: [E(1)] })).toMatchObject({ ok: false, status: 400 });
    expect(parseApprovalRequest({ action: "approve", timeEntryIds: [] })).toMatchObject({ ok: false, status: 400 });
    expect(parseApprovalRequest({ action: "approve", timeEntryIds: ["x"] })).toMatchObject({ ok: false, body: { invalidTimeEntryIds: ["x"] } });
  });

  it("approvazione del timesheet: nome obbligatorio, data non futura, nota facoltativa", () => {
    expect(parseTimesheetApproval({ approvedByName: "  Mario Bianchi ", note: " ok " }, NOW)).toEqual({
      ok: true,
      value: { approvedByName: "Mario Bianchi", approvedAt: NOW, note: "ok" },
    });
    expect(parseTimesheetApproval({ approvedByName: "M. B.", approvedAt: "2026-11-30" }, NOW)).toMatchObject({
      ok: true,
      value: { approvedAt: new Date("2026-11-30") },
    });
    expect(parseTimesheetApproval({}, NOW)).toMatchObject({ ok: false, status: 400 });
    expect(parseTimesheetApproval({ approvedByName: "x", approvedAt: "2027-01-01" }, NOW)).toMatchObject({ ok: false, status: 400 });
    expect(parseTimesheetApproval({ approvedByName: "x", approvedAt: "boh" }, NOW)).toMatchObject({ ok: false, status: 400 });
  });
});

describe("checkManualTimesheetStatus", () => {
  it("«approved» non si imposta a mano e un timesheet approvato non torna indietro col PUT", () => {
    expect(checkManualTimesheetStatus("sent", "approved")).toMatchObject({ ok: false, status: 409 });
    expect(checkManualTimesheetStatus("approved", "draft")).toMatchObject({ ok: false, status: 409 });
    expect(checkManualTimesheetStatus("approved", "invoiced").ok).toBe(true);
    expect(checkManualTimesheetStatus("draft", "to_send").ok).toBe(true);
    expect(checkManualTimesheetStatus("draft", undefined).ok).toBe(true);
    expect(checkManualTimesheetStatus("draft", "boh")).toMatchObject({ ok: false, status: 400 });
  });
});

describe("summarizeBillability", () => {
  const row = (over: Partial<BillabilityEntry>): BillabilityEntry => ({
    duration: 60,
    isRunning: false,
    isBillable: true,
    approvalStatus: "draft",
    salesOrderItemId: null,
    billRate: null,
    billRateCurrency: null,
    costRate: null,
    ...over,
  });

  it("tasso di fatturabilità, valore alla tariffa congelata e costo", () => {
    const s = summarizeBillability([
      row({ duration: 120, approvalStatus: "approved", billRate: "80.00", billRateCurrency: "EUR", costRate: "30.00", salesOrderItemId: "i" }),
      row({ duration: 30, billRate: "100.00", billRateCurrency: "EUR", costRate: "30.00" }),
      row({ duration: 90, isBillable: false, costRate: "30.00" }),
      row({ duration: 60 }), // fatturabile senza tariffa né costo
      row({ duration: null, isRunning: true }), // in corso: non conta
    ]);
    expect(s).toEqual({
      totalMinutes: 300,
      billableMinutes: 210,
      nonBillableMinutes: 90,
      billabilityRate: 0.7,
      approvedBillableMinutes: 120,
      orderedMinutes: 120,
      billableValue: { EUR: "210.00" },
      unpricedBillableMinutes: 60,
      cost: "120.00",
      uncostedMinutes: 60,
    });
  });

  it("senza ore il tasso è null", () => {
    expect(summarizeBillability([]).billabilityRate).toBeNull();
  });
});
