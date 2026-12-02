// Ore fatturabili, approvazione e tariffa congelata sulla registrazione (voce 413 del piano).
//
// - Fatturabile: alla creazione l'ora prende il flag dal task (tasks.is_billable) o, se il task non lo indica, dal
//   progetto (projects.is_billable, false per i progetti interni). L'utente può cambiarlo finché l'ora non è approvata.
// - Tariffa e costo congelati alla chiusura dell'ora: accordo tariffario valido alla data dell'ora per il cliente del
//   progetto, costo orario della risorsa collegata all'utente. Un accordo modificato dopo non cambia i consuntivi.
// - Approvazione: draft → submitted (inviata al cliente) → approved / rejected; reopen riporta in bozza.
//   Un'ora approvata o già ordinata non cambia più durata, task, data né fatturabilità.
// Questo modulo non tocca il database.

import { isAgreementValidAt, matchRateAgreement, sortByPriority, type RateAgreementLike } from "./timesheet-order";

export const APPROVAL_STATUSES = ["draft", "submitted", "approved", "rejected"] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];
export const APPROVAL_ACTIONS = ["submit", "approve", "reject", "reopen"] as const;
export type ApprovalAction = (typeof APPROVAL_ACTIONS)[number];

export type Result<T> = { ok: true; value: T } | { ok: false; status: 400 | 404 | 409 | 422; body: Record<string, unknown> };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const MAX_APPROVAL_ENTRIES = 2000;

/** Fatturabilità predefinita di una nuova ora: quella del task se indicata, altrimenti quella del progetto. */
export function defaultIsBillable(
  task: { isBillable?: boolean | null } | null | undefined,
  project: { isBillable?: boolean | null } | null | undefined,
): boolean {
  if (typeof task?.isBillable === "boolean") return task.isBillable;
  if (typeof project?.isBillable === "boolean") return project.isBillable;
  return true;
}

type ClosableEntry = { isRunning: boolean; duration: number | null };

/** Ora chiusa: non in corso e con una durata positiva. */
export function isClosedEntry(entry: ClosableEntry): boolean {
  return !entry.isRunning && typeof entry.duration === "number" && entry.duration > 0;
}

export type FrozenRates = {
  billRate: string | null;
  billRateCurrency: string | null;
  rateAgreementId: string | null;
  ratePartnerId: string | null;
  costRate: string | null;
  ratesFrozenAt: Date;
};

export type FreezeContext = {
  startTime: Date;
  task: { id: string; projectId: string | null; taskType: string } | undefined;
  project: { id: string; clientId: string | null } | undefined;
  humanResource: { id: string; hourlyCost: string | null } | undefined;
  agreements: readonly RateAgreementLike[];
};

const toRate = (value: unknown): string | null => {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n.toFixed(2) : null;
};

/**
 * Tariffa e costo da congelare sull'ora: l'accordo è risolto con la regola dell'ordine da timesheet (partner =
 * cliente del progetto, progetto, task, tipo di lavoro, risorsa) tra quelli validi alla data dell'ora. Senza accordo
 * o senza costo orario i valori restano null: chiudere un'ora non fallisce mai per la tariffa.
 */
export function freezeRates(ctx: FreezeContext, now: Date): FrozenRates {
  const partnerId = ctx.project?.clientId ?? null;
  const at = new Date(ctx.startTime);
  const valid = sortByPriority(ctx.agreements).filter((a) => isAgreementValidAt(a, at));
  const agreement = matchRateAgreement(valid, {
    partnerId: partnerId ?? undefined,
    projectId: ctx.task?.projectId ?? undefined,
    taskId: ctx.task?.id,
    taskType: ctx.task?.taskType,
    humanResourceId: ctx.humanResource?.id,
  });
  const billRate = agreement ? toRate(agreement.hourlyRate) : null;
  return {
    billRate,
    billRateCurrency: billRate !== null ? agreement!.currency || "EUR" : null,
    rateAgreementId: billRate !== null ? agreement!.id : null,
    ratePartnerId: billRate !== null ? partnerId : null,
    costRate: toRate(ctx.humanResource?.hourlyCost),
    ratesFrozenAt: now,
  };
}

type FreezableEntry = ClosableEntry & { taskId: string; startTime: Date; ratesFrozenAt?: Date | null };

const sameTime = (a: Date | string | null | undefined, b: Date | string | null | undefined) =>
  (a ? new Date(a).getTime() : null) === (b ? new Date(b).getTime() : null);

/**
 * Vero se dopo una scrittura vanno (ri)congelate tariffa e costo: l'ora è chiusa e prima non lo era, oppure non era
 * mai stata congelata, oppure sono cambiati task o data (quindi l'accordo applicabile). Un accordo cambiato non basta.
 */
export function shouldFreeze(before: FreezableEntry | undefined, after: FreezableEntry): boolean {
  if (!isClosedEntry(after)) return false;
  if (!before || !before.ratesFrozenAt || !isClosedEntry(before)) return true;
  return before.taskId !== after.taskId || !sameTime(before.startTime, after.startTime);
}

export type LockableEntry = {
  id: string;
  taskId: string;
  startTime: Date;
  endTime: Date | null;
  duration: number | null;
  isRunning: boolean;
  isBillable: boolean;
  approvalStatus: string;
  salesOrderItemId: string | null;
};

/** Campi che decidono quanto vale un'ora: bloccati quando è approvata o già ordinata. */
export const LOCKED_FIELDS = ["taskId", "startTime", "endTime", "duration", "isRunning", "isBillable"] as const;

/** Motivo del blocco di un'ora, null se modificabile. */
export function entryLock(entry: Pick<LockableEntry, "approvalStatus" | "salesOrderItemId">): "ordered" | "approved" | null {
  if (entry.salesOrderItemId) return "ordered";
  if (entry.approvalStatus === "approved") return "approved";
  return null;
}

const LOCK_MESSAGES = {
  ordered: "L'ora è già in un ordine: elimina prima la riga d'ordine",
  approved: "L'ora è approvata dal cliente: riaprila prima di modificarla",
} as const;

/** Modifica di un'ora: 409 se tocca un campo bloccato di un'ora approvata o ordinata. */
export function checkEntryUpdate(existing: LockableEntry, update: Record<string, unknown>): Result<null> {
  const lock = entryLock(existing);
  if (!lock) return { ok: true, value: null };
  const changed = LOCKED_FIELDS.filter((field) => {
    if (!(field in update) || update[field] === undefined) return false;
    const next = update[field];
    const current = existing[field];
    if (field === "startTime" || field === "endTime") return !sameTime(current as Date | null, next as Date | string | null);
    return next !== current;
  });
  if (!changed.length) return { ok: true, value: null };
  return { ok: false, status: 409, body: { error: LOCK_MESSAGES[lock], lockedFields: changed, reason: lock } };
}

/** Eliminazione di un'ora: 409 se approvata o ordinata. */
export function checkEntryDelete(existing: LockableEntry): Result<null> {
  const lock = entryLock(existing);
  if (!lock) return { ok: true, value: null };
  return { ok: false, status: 409, body: { error: LOCK_MESSAGES[lock], reason: lock } };
}

export type ApprovalEntry = Pick<LockableEntry, "id" | "approvalStatus" | "salesOrderItemId" | "isRunning" | "duration">;
/** Cambio di stato di un'ora; `fromStatus` è lo stato letto prima della decisione, condizione dell'update. */
export type ApprovalUpdate = { id: string; fromStatus: ApprovalStatus; approvalStatus: ApprovalStatus; approvedAt: Date | null };
export type ApprovalConflict = { timeEntryId: string; approvalStatus: string; reason: string };

const NEXT: Record<ApprovalAction, Partial<Record<ApprovalStatus, ApprovalStatus | "noop">>> = {
  submit: { draft: "submitted", rejected: "submitted", submitted: "noop" },
  approve: { draft: "approved", submitted: "approved", rejected: "approved", approved: "noop" },
  reject: { draft: "rejected", submitted: "rejected", rejected: "noop" },
  reopen: { submitted: "draft", approved: "draft", rejected: "draft", draft: "noop" },
};

/**
 * Cambi di stato di approvazione per un gruppo di ore, tutto o niente: 409 con l'elenco se un'ora è già ordinata o
 * non può passare allo stato richiesto (es. rifiutare un'ora approvata senza riaprirla), 400 se si vuole inviare o
 * approvare un'ora ancora in corso. Le ore già nello stato richiesto non cambiano.
 */
export function decideApproval(entries: readonly ApprovalEntry[], action: ApprovalAction, approvedAt: Date): Result<ApprovalUpdate[]> {
  const conflicts: ApprovalConflict[] = [];
  const notClosed: string[] = [];
  const updates: ApprovalUpdate[] = [];
  for (const entry of entries) {
    const current = entry.approvalStatus as ApprovalStatus;
    const next = NEXT[action][current];
    if (next === "noop") continue;
    if (entry.salesOrderItemId) {
      conflicts.push({ timeEntryId: entry.id, approvalStatus: current, reason: "ordered" });
      continue;
    }
    if (!next) {
      conflicts.push({ timeEntryId: entry.id, approvalStatus: current, reason: "transition" });
      continue;
    }
    if ((action === "submit" || action === "approve") && !isClosedEntry(entry)) {
      notClosed.push(entry.id);
      continue;
    }
    updates.push({ id: entry.id, fromStatus: current, approvalStatus: next, approvedAt: next === "approved" ? approvedAt : null });
  }
  if (notClosed.length) {
    return { ok: false, status: 400, body: { error: "Ore ancora in corso o senza durata", timeEntryIds: notClosed } };
  }
  if (conflicts.length) {
    const ordered = conflicts.some((c) => c.reason === "ordered");
    return {
      ok: false,
      status: 409,
      body: {
        error: ordered
          ? "Alcune ore sono già in un ordine: la loro approvazione non può cambiare"
          : "Alcune ore non possono passare allo stato richiesto",
        conflicts,
      },
    };
  }
  return { ok: true, value: updates };
}

/** Corpo di POST /api/time-entries/approval: ore e azione. */
export function parseApprovalRequest(body: unknown): Result<{ timeEntryIds: string[]; action: ApprovalAction }> {
  const b = (body ?? {}) as Record<string, unknown>;
  const bad = (error: string, extra: Record<string, unknown> = {}) => ({ ok: false as const, status: 400 as const, body: { error, ...extra } });
  if (!APPROVAL_ACTIONS.includes(b.action as ApprovalAction)) return bad("Azione non valida (submit, approve, reject, reopen)");
  if (!Array.isArray(b.timeEntryIds) || b.timeEntryIds.length === 0) return bad("Nessuna ora indicata (timeEntryIds)");
  if (b.timeEntryIds.length > MAX_APPROVAL_ENTRIES) return bad(`Al massimo ${MAX_APPROVAL_ENTRIES} ore per richiesta`);
  const invalid = b.timeEntryIds.filter((id) => typeof id !== "string" || !UUID_RE.test(id));
  if (invalid.length) return bad("Identificativi di ora non validi", { invalidTimeEntryIds: invalid });
  return { ok: true, value: { timeEntryIds: Array.from(new Set(b.timeEntryIds as string[])), action: b.action as ApprovalAction } };
}

export type TimesheetApprovalInput = { approvedByName: string; approvedAt: Date; note: string | null };

/**
 * Corpo di POST /api/timesheets/:id/approve: nome di chi approva per il cliente (obbligatorio), data dell'approvazione
 * (facoltativa, non futura; predefinita adesso) e nota.
 */
export function parseTimesheetApproval(body: unknown, now: Date): Result<TimesheetApprovalInput> {
  const b = (body ?? {}) as Record<string, unknown>;
  const bad = (error: string) => ({ ok: false as const, status: 400 as const, body: { error } });
  const name = typeof b.approvedByName === "string" ? b.approvedByName.trim() : "";
  if (!name) return bad("Indica chi approva per il cliente (approvedByName)");
  if (name.length > 200) return bad("Nome di chi approva troppo lungo (max 200 caratteri)");
  let approvedAt = now;
  if (b.approvedAt !== undefined && b.approvedAt !== null && b.approvedAt !== "") {
    const d = typeof b.approvedAt === "string" ? new Date(b.approvedAt) : null;
    if (!d || Number.isNaN(d.getTime())) return bad("Data di approvazione non valida (approvedAt)");
    if (d.getTime() > now.getTime() + 60_000) return bad("La data di approvazione non può essere futura");
    approvedAt = d;
  }
  const note = parseNote(b.note);
  if (note === false) return bad("Nota non valida (max 2000 caratteri)");
  return { ok: true, value: { approvedByName: name, approvedAt, note } };
}

/** Nota facoltativa: null se assente, false se non valida. */
export function parseNote(value: unknown): string | null | false {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string" || value.length > 2000) return false;
  return value.trim() || null;
}

/** Stati del timesheet impostabili a mano: «approved» si registra solo con l'approvazione del cliente. */
export const MANUAL_TIMESHEET_STATUSES = ["draft", "to_send", "sent", "invoiced"] as const;

/**
 * Controllo del PUT di un timesheet: 409 se si imposta «approved» a mano o si toglie lo stato a un timesheet approvato
 * (per riaprirlo c'è POST /:id/reopen), 400 per uno stato sconosciuto.
 */
export function checkManualTimesheetStatus(currentStatus: string, nextStatus: unknown): Result<null> {
  if (nextStatus === undefined || nextStatus === currentStatus) return { ok: true, value: null };
  if (nextStatus === "approved") {
    return { ok: false, status: 409, body: { error: "L'approvazione del cliente si registra con «Registra approvazione»" } };
  }
  if (!MANUAL_TIMESHEET_STATUSES.includes(nextStatus as (typeof MANUAL_TIMESHEET_STATUSES)[number])) {
    return { ok: false, status: 400, body: { error: "Stato del timesheet non valido" } };
  }
  if (currentStatus === "approved" && nextStatus !== "invoiced") {
    return { ok: false, status: 409, body: { error: "Il timesheet è approvato: riaprilo per cambiarne lo stato" } };
  }
  return { ok: true, value: null };
}

export type BillabilityEntry = {
  duration: number | null;
  isRunning: boolean;
  isBillable: boolean;
  approvalStatus: string;
  salesOrderItemId: string | null;
  billRate: string | null;
  billRateCurrency: string | null;
  costRate: string | null;
};

export type BillabilitySummary = {
  totalMinutes: number;
  billableMinutes: number;
  nonBillableMinutes: number;
  /** Ore fatturabili / ore totali (0–1, 4 decimali); null senza ore. */
  billabilityRate: number | null;
  approvedBillableMinutes: number;
  orderedMinutes: number;
  /** Valore delle ore fatturabili alla tariffa congelata, per valuta. */
  billableValue: Record<string, string>;
  /** Ore fatturabili senza tariffa congelata (nessun accordo alla chiusura). */
  unpricedBillableMinutes: number;
  /** Costo delle ore al costo orario congelato. */
  cost: string;
  uncostedMinutes: number;
};

/** Tasso di fatturabilità e consuntivo di un insieme di ore chiuse (quelle in corso non contano). */
export function summarizeBillability(entries: readonly BillabilityEntry[]): BillabilitySummary {
  let total = 0;
  let billable = 0;
  let approved = 0;
  let ordered = 0;
  let unpriced = 0;
  let uncosted = 0;
  let costCents = 0;
  const valueCents = new Map<string, number>();
  for (const e of entries) {
    if (!isClosedEntry(e)) continue;
    const minutes = e.duration!;
    total += minutes;
    if (e.salesOrderItemId) ordered += minutes;
    const cost = e.costRate !== null ? Number(e.costRate) : NaN;
    if (Number.isFinite(cost)) costCents += Math.round((cost * minutes * 100) / 60);
    else uncosted += minutes;
    if (!e.isBillable) continue;
    billable += minutes;
    if (e.approvalStatus === "approved") approved += minutes;
    const rate = e.billRate !== null ? Number(e.billRate) : NaN;
    if (Number.isFinite(rate)) {
      const currency = e.billRateCurrency || "EUR";
      valueCents.set(currency, (valueCents.get(currency) ?? 0) + Math.round((rate * minutes * 100) / 60));
    } else unpriced += minutes;
  }
  return {
    totalMinutes: total,
    billableMinutes: billable,
    nonBillableMinutes: total - billable,
    billabilityRate: total > 0 ? Math.round((billable / total) * 10000) / 10000 : null,
    approvedBillableMinutes: approved,
    orderedMinutes: ordered,
    billableValue: Object.fromEntries(Array.from(valueCents.entries()).map(([c, cents]) => [c, (cents / 100).toFixed(2)])),
    unpricedBillableMinutes: unpriced,
    cost: (costCents / 100).toFixed(2),
    uncostedMinutes: uncosted,
  };
}
