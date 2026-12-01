// Ordine di vendita dalle ore registrate (POST /api/sales-orders/from-timesheet, voce 411 del piano).
//
// Per ogni ora si risolve la tariffa dell'accordo tariffario con la stessa regola di /api/rate-agreements/resolve
// (partner, progetto, task, tipo di lavoro, risorsa), valida alla data dell'ora; le ore si raggruppano in righe per
// progetto, tipo di lavoro e accordo; l'IVA viene dal partner o, se non ne ha una propria, dall'organizzazione.
// Nessuna tariffa di ripiego: senza accordo la richiesta fallisce (422). Un'ora già ordinata dà 409.
// Questo modulo non tocca il database: lo fa la route attraverso le dipendenze.

export type RateContext = {
  partnerId?: string;
  projectId?: string;
  taskId?: string;
  taskType?: string;
  humanResourceId?: string;
};

export type RateAgreementLike = {
  id: string;
  name: string;
  groupingFields: string[];
  groupingValues: string; // JSON
  hourlyRate: string;
  currency: string;
  priority: number;
  isActive: boolean;
  validFrom: Date;
  validTo: Date | null;
};

/** Accordo valido al momento `at`: attivo, già iniziato e non ancora scaduto. */
export function isAgreementValidAt(agreement: RateAgreementLike, at: Date): boolean {
  if (!agreement.isActive) return false;
  if (new Date(agreement.validFrom).getTime() > at.getTime()) return false;
  if (agreement.validTo && new Date(agreement.validTo).getTime() < at.getTime()) return false;
  return true;
}

/**
 * Accordo che si applica al contesto, con la regola di /api/rate-agreements/resolve: tutti i campi valorizzati
 * dell'accordo devono coincidere con il contesto, vince quello con più campi coincidenti e, a parità, quello che
 * viene prima nell'elenco (ordinato per priorità decrescente). Un accordo senza campi coincidenti non vale.
 */
export function matchRateAgreement<T extends RateAgreementLike>(agreements: readonly T[], context: RateContext): T | undefined {
  let best: T | undefined;
  let bestScore = 0;
  for (const agreement of agreements) {
    let values: Record<string, unknown>;
    try {
      values = JSON.parse(agreement.groupingValues) ?? {};
    } catch {
      continue;
    }
    let score = 0;
    let allMatch = true;
    for (const field of agreement.groupingFields) {
      const expected = values[field];
      if (!expected) continue;
      if (context[field as keyof RateContext] === expected) score++;
      else {
        allMatch = false;
        break;
      }
    }
    if (allMatch && score > bestScore) {
      best = agreement;
      bestScore = score;
    }
  }
  return best;
}

/** Accordi in ordine di priorità decrescente (stabile), come li restituisce lo storage. */
export function sortByPriority<T extends RateAgreementLike>(agreements: readonly T[]): T[] {
  return agreements
    .map((a, i) => ({ a, i }))
    .sort((x, y) => (y.a.priority ?? 0) - (x.a.priority ?? 0) || x.i - y.i)
    .map(({ a }) => a);
}

export type TimeEntryLike = {
  id: string;
  userId: string;
  taskId: string;
  startTime: Date;
  duration: number | null;
  isRunning: boolean;
  salesOrderItemId: string | null;
};

export type TaskLike = { id: string; title: string; projectId: string | null; taskType: string };
export type ProjectLike = { id: string; name: string };
export type AlreadyOrdered = { timeEntryId: string; salesOrderItemId: string; salesOrderId: string | null };

export type TimesheetOrderDeps = {
  /** Partner dell'utente nell'organizzazione della richiesta; undefined fuori perimetro. */
  getPartner(partnerId: string): Promise<{ id: string; vatRate: string | null } | undefined>;
  /** Aliquota IVA predefinita dell'organizzazione della richiesta (%). */
  getOrganizationVatRate(): Promise<string | number | null | undefined>;
  /** Ore dell'utente nell'organizzazione della richiesta tra quelle indicate. */
  getTimeEntries(ids: string[]): Promise<TimeEntryLike[]>;
  getTasks(ids: string[]): Promise<TaskLike[]>;
  getProjects(ids: string[]): Promise<ProjectLike[]>;
  /** Risorsa umana collegata all'utente che ha registrato l'ora, se c'è. */
  getHumanResourceId(userId: string): Promise<string | undefined>;
  getRateAgreements(): Promise<RateAgreementLike[]>;
  /** Ore già presenti in righe d'ordine registrate prima del collegamento sull'ora (time_entry_ids delle righe). */
  findOrderedInItems(ids: string[]): Promise<AlreadyOrdered[]>;
};

export type TimesheetOrderInput = { timeEntryIds?: unknown; partnerId?: unknown; description?: unknown };

export type PlannedLine = {
  lineNumber: number;
  description: string;
  quantity: string;
  unitPrice: string;
  lineTotal: string;
  projectId: string | null;
  taskId: string | null;
  humanResourceId: string | null;
  taskType: string;
  rateAgreementId: string;
  workDate: Date;
  timeEntryIds: string[];
  notes: string;
};

export type TimesheetOrderPlan = {
  partnerId: string;
  description: string;
  currency: string;
  vatRate: number;
  subtotal: string;
  taxes: string;
  total: string;
  lines: PlannedLine[];
};

export type PlanResult =
  | { ok: true; plan: TimesheetOrderPlan }
  | { ok: false; status: 400 | 404 | 409 | 422; body: Record<string, unknown> };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const MAX_TIME_ENTRIES = 2000;

export const TASK_TYPE_LABELS: Record<string, string> = {
  development: "Sviluppo",
  analysis: "Analisi",
  design: "Design",
  testing: "Test",
  consulting: "Consulenza",
  meeting: "Riunioni",
  documentation: "Documentazione",
  maintenance: "Manutenzione",
  support: "Supporto",
  other: "Altre attività",
};

const toCents = (value: number) => Math.round(value * 100);
const money = (cents: number) => (cents / 100).toFixed(2);
const dayIt = (d: Date) => {
  const iso = new Date(d).toISOString();
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
};

/** Aliquota IVA in percentuale: quella del partner se valorizzata, altrimenti quella dell'organizzazione (22 se manca). */
export function resolveVatRate(partnerVat: string | number | null | undefined, organizationVat: string | number | null | undefined): number {
  const parse = (v: unknown) => {
    if (v === null || v === undefined || v === "") return null;
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? n : null;
  };
  return parse(partnerVat) ?? parse(organizationVat) ?? 22;
}

export async function planTimesheetOrder(input: TimesheetOrderInput, deps: TimesheetOrderDeps): Promise<PlanResult> {
  const bad = (error: string, extra: Record<string, unknown> = {}) =>
    ({ ok: false as const, status: 400 as const, body: { error, ...extra } });

  // Input
  const { timeEntryIds, partnerId, description } = input;
  if (!Array.isArray(timeEntryIds) || timeEntryIds.length === 0) return bad("Nessuna ora indicata (timeEntryIds)");
  if (timeEntryIds.length > MAX_TIME_ENTRIES) return bad(`Al massimo ${MAX_TIME_ENTRIES} ore per ordine`);
  const invalidIds = timeEntryIds.filter((id) => typeof id !== "string" || !UUID_RE.test(id));
  if (invalidIds.length) return bad("Identificativi di ora non validi", { invalidTimeEntryIds: invalidIds });
  if (typeof partnerId !== "string" || !UUID_RE.test(partnerId)) return bad("Partner non valido (partnerId)");
  if (description !== undefined && description !== null && typeof description !== "string") {
    return bad("Descrizione non valida");
  }
  const ids = Array.from(new Set(timeEntryIds as string[]));

  // Partner nel perimetro
  const partner = await deps.getPartner(partnerId);
  if (!partner) return { ok: false, status: 404, body: { error: "Partner non trovato" } };

  // Ore nel perimetro
  const entries = await deps.getTimeEntries(ids);
  const found = new Set(entries.map((e) => e.id));
  const missing = ids.filter((id) => !found.has(id));
  if (missing.length) {
    return { ok: false, status: 404, body: { error: "Ore non trovate", missingTimeEntryIds: missing } };
  }
  const notClosed = entries.filter((e) => e.isRunning || !e.duration || e.duration <= 0).map((e) => e.id);
  if (notClosed.length) {
    return bad("Ore ancora in corso o senza durata", { timeEntryIds: notClosed });
  }

  // Nessuna doppia fatturazione
  const alreadyOrdered = new Map<string, AlreadyOrdered>();
  for (const e of entries) {
    if (e.salesOrderItemId) alreadyOrdered.set(e.id, { timeEntryId: e.id, salesOrderItemId: e.salesOrderItemId, salesOrderId: null });
  }
  // Le righe d'ordine riportano anche l'ordine: dove ci sono, prevalgono sul solo collegamento dell'ora.
  for (const o of await deps.findOrderedInItems(ids)) alreadyOrdered.set(o.timeEntryId, o);
  if (alreadyOrdered.size) {
    return {
      ok: false,
      status: 409,
      body: {
        error: "Alcune ore sono già in un ordine",
        alreadyOrdered: ids.filter((id) => alreadyOrdered.has(id)).map((id) => alreadyOrdered.get(id)!),
      },
    };
  }

  // Contesto di ogni ora
  const tasks = new Map((await deps.getTasks(Array.from(new Set(entries.map((e) => e.taskId))))).map((t) => [t.id, t]));
  const projectIds = Array.from(new Set(Array.from(tasks.values()).map((t) => t.projectId).filter((p): p is string => !!p)));
  const projects = new Map((projectIds.length ? await deps.getProjects(projectIds) : []).map((p) => [p.id, p]));
  const resources = new Map<string, string | undefined>();
  for (const userId of Array.from(new Set(entries.map((e) => e.userId)))) resources.set(userId, await deps.getHumanResourceId(userId));
  const agreements = sortByPriority(await deps.getRateAgreements());

  type Resolved = { entry: TimeEntryLike; context: RateContext; agreement: RateAgreementLike };
  const resolved: Resolved[] = [];
  const unresolved: Array<{ timeEntryId: string } & RateContext & { workDate: string }> = [];
  for (const entry of [...entries].sort((a, b) => new Date(a.startTime).getTime() - new Date(b.startTime).getTime())) {
    const task = tasks.get(entry.taskId);
    const context: RateContext = {
      partnerId,
      projectId: task?.projectId ?? undefined,
      taskId: entry.taskId,
      taskType: task?.taskType ?? undefined,
      humanResourceId: resources.get(entry.userId),
    };
    const at = new Date(entry.startTime);
    const agreement = matchRateAgreement(agreements.filter((a) => isAgreementValidAt(a, at)), context);
    if (agreement && Number.isFinite(Number(agreement.hourlyRate))) resolved.push({ entry, context, agreement });
    else unresolved.push({ timeEntryId: entry.id, ...context, workDate: at.toISOString() });
  }
  if (unresolved.length) {
    return {
      ok: false,
      status: 422,
      body: { error: "Nessun accordo tariffario valido per alcune ore", unresolved },
    };
  }

  const currencies = Array.from(new Set(resolved.map((r) => r.agreement.currency || "EUR")));
  if (currencies.length > 1) {
    return {
      ok: false,
      status: 422,
      body: { error: "Le ore ricadono in accordi tariffari con valute diverse", currencies },
    };
  }

  // Righe: una per progetto, tipo di lavoro e accordo (quindi tariffa)
  type Group = { key: string; projectId: string | null; taskType: string; agreement: RateAgreementLike; items: Resolved[] };
  const groups = new Map<string, Group>();
  for (const r of resolved) {
    const projectId = r.context.projectId ?? null;
    const taskType = r.context.taskType ?? "other";
    const key = `${projectId ?? ""}|${taskType}|${r.agreement.id}`;
    const group = groups.get(key) ?? { key, projectId, taskType, agreement: r.agreement, items: [] };
    group.items.push(r);
    groups.set(key, group);
  }
  const projectName = (id: string | null) => (id ? projects.get(id)?.name ?? "Progetto" : "Senza progetto");
  const ordered = Array.from(groups.values()).sort(
    (a, b) =>
      projectName(a.projectId).localeCompare(projectName(b.projectId), "it") ||
      (TASK_TYPE_LABELS[a.taskType] ?? a.taskType).localeCompare(TASK_TYPE_LABELS[b.taskType] ?? b.taskType, "it") ||
      Number(b.agreement.hourlyRate) - Number(a.agreement.hourlyRate),
  );

  let subtotalCents = 0;
  const lines: PlannedLine[] = ordered.map((g, index) => {
    const minutes = g.items.reduce((sum, r) => sum + (r.entry.duration ?? 0), 0);
    const hours = Math.round((minutes / 60) * 100) / 100;
    const rate = Number(g.agreement.hourlyRate);
    const lineCents = toCents(hours * rate);
    subtotalCents += lineCents;
    const first = new Date(g.items[0].entry.startTime);
    const last = new Date(g.items[g.items.length - 1].entry.startTime);
    const period = dayIt(first) === dayIt(last) ? dayIt(first) : `${dayIt(first)} – ${dayIt(last)}`;
    const taskIds = Array.from(new Set(g.items.map((r) => r.entry.taskId)));
    const resourceIds = Array.from(new Set(g.items.map((r) => r.context.humanResourceId ?? null)));
    return {
      lineNumber: index + 1,
      description: `${projectName(g.projectId)} · ${TASK_TYPE_LABELS[g.taskType] ?? g.taskType} (${period})`,
      quantity: hours.toFixed(2),
      unitPrice: rate.toFixed(2),
      lineTotal: money(lineCents),
      projectId: g.projectId,
      taskId: taskIds.length === 1 ? taskIds[0] : null,
      humanResourceId: resourceIds.length === 1 ? resourceIds[0] : null,
      taskType: g.taskType,
      rateAgreementId: g.agreement.id,
      workDate: first,
      timeEntryIds: g.items.map((r) => r.entry.id),
      notes: `Tariffa dall'accordo «${g.agreement.name}»`,
    };
  });

  const vatRate = resolveVatRate(partner.vatRate, await deps.getOrganizationVatRate());
  const taxesCents = Math.round((subtotalCents * vatRate) / 100);
  const text = typeof description === "string" ? description.trim() : "";
  return {
    ok: true,
    plan: {
      partnerId,
      description: text || "Servizi a ore",
      currency: currencies[0] ?? "EUR",
      vatRate,
      subtotal: money(subtotalCents),
      taxes: money(taxesCents),
      total: money(subtotalCents + taxesCents),
      lines,
    },
  };
}

/** Errore della scrittura: tra la verifica e il salvataggio un'altra richiesta ha ordinato alcune delle ore. */
export class TimeEntriesAlreadyOrderedError extends Error {
  constructor(readonly timeEntryIds: string[]) {
    super("Alcune ore sono già in un ordine");
    this.name = "TimeEntriesAlreadyOrderedError";
  }
}
