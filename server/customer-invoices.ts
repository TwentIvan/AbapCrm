import { z } from "zod";
import { resolveVatRate } from "./timesheet-order";

/**
 * Fatture attive e incassi (voce 412): logica pura, senza database.
 *
 * The Hub Up registra numero e importi delle fatture emesse dal gestionale fiscale (niente formato SdI).
 * Una fattura nasce in bozza (anche da un token API: un agente può prepararla), viene emessa solo dall'utente
 * con conferma esplicita e si salda con uno o più incassi. Gli importi si calcolano in centesimi interi.
 *
 * Stato salvato: draft → issued → paid, oppure issued → cancelled (senza incassi). «overdue» si calcola in
 * lettura: emessa, non saldata, scadenza passata. Lo stato dell'ordine collegato deriva da fatturato e incassato.
 */

export type InvoiceStatus = "draft" | "issued" | "paid" | "overdue" | "cancelled";
export type SalesOrderStatus = "draft" | "sent" | "accepted" | "invoiced" | "paid" | "cancelled";

export type Failure = { ok: false; status: 400 | 404 | 409 | 422; body: Record<string, unknown> };
export type Result<T> = { ok: true; value: T } | Failure;

const fail = (status: Failure["status"], error: string, extra: Record<string, unknown> = {}): Failure =>
  ({ ok: false, status, body: { error, ...extra } });

// ---------- Importi ----------

/** Importo decimale (stringa del database o numero) in centesimi interi; non numerico = 0. */
export function toCents(value: string | number | null | undefined): number {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
}

/** Centesimi in stringa decimale a due cifre, come le colonne numeric(…, 2). */
export function fromCents(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(Math.round(cents));
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

/** Imponibile della riga: quantità × prezzo, arrotondato al centesimo. */
export function lineNetCents(quantity: number, unitPrice: number): number {
  return Math.round((Math.round(quantity * 100) * Math.round(unitPrice * 100)) / 100);
}

/** IVA della riga, arrotondata al centesimo. */
export function lineVatCents(netCents: number, vatRate: number): number {
  return Math.round((netCents * Math.round(vatRate * 100)) / 10000);
}

// ---------- Date ----------

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function isIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !ISO_DATE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/** Oggi (YYYY-MM-DD) nel fuso italiano: le scadenze sono date di calendario. */
export function todayIso(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Rome" }).format(now);
}

export function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function daysBetween(fromIso: string, toIso: string): number {
  return Math.round((Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / 86_400_000);
}

// ---------- Input della bozza ----------

const isoDate = z.string().refine(isIsoDate, "data non valida (YYYY-MM-DD)");
const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();
const optionalUuid = z.string().uuid().nullable().optional();

const lineSchema = z.object({
  description: z.string().trim().min(1).max(500).optional(),
  quantity: z.coerce.number().positive().max(1_000_000).optional(),
  unitPrice: z.coerce.number().min(0).max(1_000_000_000).optional(),
  vatRate: z.coerce.number().min(0).max(100).optional(),
  salesOrderItemId: optionalUuid,
  milestoneId: optionalUuid,
  projectId: optionalUuid,
});

const draftSchema = z.object({
  partnerId: z.string().uuid().optional(),
  salesOrderId: optionalUuid,
  projectId: optionalUuid,
  issueDate: isoDate.optional(),
  dueDate: isoDate.optional(),
  paymentTermsDays: z.coerce.number().int().min(0).max(365).optional(),
  currency: z.string().trim().regex(/^[A-Za-z]{3}$/, "valuta di tre lettere").optional(),
  description: optionalText(500),
  notes: optionalText(5000),
  externalReference: optionalText(100),
  lines: z.array(lineSchema).min(1, "almeno una riga").max(200),
});

export type DraftInput = z.infer<typeof draftSchema>;

export interface PartnerRef { id: string; vatRate: string | number | null }
export interface SalesOrderRef { id: string; partnerId: string; currency: string; status: SalesOrderStatus }
export interface SalesOrderItemRef {
  id: string;
  salesOrderId: string;
  description: string;
  quantity: string;
  unitPrice: string;
  lineTotal: string;
  projectId: string | null;
}
export interface MilestoneRef { id: string; projectId: string; name: string; budgetAmount: string | null; currency: string }

/** Letture di riferimento, tutte già ristrette all'organizzazione della richiesta (assente = fuori perimetro). */
export interface InvoiceRefDeps {
  getPartner(id: string): Promise<PartnerRef | undefined>;
  getOrganizationVatRate(): Promise<string | number | null | undefined>;
  getSalesOrder(id: string): Promise<SalesOrderRef | undefined>;
  getSalesOrderItems(ids: string[]): Promise<SalesOrderItemRef[]>;
  getMilestones(ids: string[]): Promise<MilestoneRef[]>;
  /** Id dei progetti trovati nell'organizzazione. */
  getProjectIds(ids: string[]): Promise<string[]>;
  /** Imponibile già fatturato (bozze ed emesse, non annullate) per riga d'ordine e milestone, in centesimi. */
  getInvoicedCents(refs: { salesOrderItemIds: string[]; milestoneIds: string[] }, excludeInvoiceId?: string): Promise<InvoicedCents>;
}

export interface InvoicedCents { salesOrderItems: Record<string, number>; milestones: Record<string, number> }

export interface PlannedLine {
  lineNumber: number;
  description: string;
  quantity: string;
  unitPrice: string;
  vatRate: string;
  lineTotal: string;
  taxAmount: string;
  salesOrderItemId: string | null;
  milestoneId: string | null;
  projectId: string | null;
}

/** Tetto di fatturazione: una riga d'ordine non si fattura oltre il suo totale, una milestone oltre il budget. */
export interface BillingCap { kind: "salesOrderItem" | "milestone"; id: string; limitCents: number; requestedCents: number }

export interface InvoicePlan {
  partnerId: string;
  salesOrderId: string | null;
  projectId: string | null;
  issueDate: string;
  dueDate: string;
  currency: string;
  description: string | null;
  notes: string | null;
  externalReference: string | null;
  subtotal: string;
  taxAmount: string;
  totalAmount: string;
  lines: PlannedLine[];
  caps: BillingCap[];
}

export interface OverInvoiced {
  kind: BillingCap["kind"];
  id: string;
  limit: string;
  alreadyInvoiced: string;
  requested: string;
}

/** Tetti superati, tenendo conto di quanto già fatturato altrove. */
export function findOverInvoiced(caps: BillingCap[], invoiced: InvoicedCents): OverInvoiced[] {
  return caps
    .map((cap) => {
      const already = (cap.kind === "salesOrderItem" ? invoiced.salesOrderItems : invoiced.milestones)[cap.id] ?? 0;
      return { cap, already };
    })
    .filter(({ cap, already }) => already + cap.requestedCents > cap.limitCents)
    .map(({ cap, already }) => ({
      kind: cap.kind,
      id: cap.id,
      limit: fromCents(cap.limitCents),
      alreadyInvoiced: fromCents(already),
      requested: fromCents(cap.requestedCents),
    }));
}

export function overInvoicedFailure(over: OverInvoiced[]): Failure {
  return fail(409, "Importo oltre quanto ordinato o previsto dalla milestone", { overInvoiced: over });
}

const uniq = (values: Array<string | null | undefined>): string[] =>
  Array.from(new Set(values.filter((v): v is string => typeof v === "string" && v.length > 0)));

/**
 * Valida una bozza (creazione o sostituzione completa) e ne calcola righe e totali.
 * 400 input non valido o incoerente, 404 riferimenti fuori organizzazione, 409 ordine annullato o tetto superato.
 */
export async function planDraftInvoice(
  body: unknown,
  deps: InvoiceRefDeps,
  opts: { today: string; excludeInvoiceId?: string },
): Promise<Result<InvoicePlan>> {
  const parsed = draftSchema.safeParse(body ?? {});
  if (!parsed.success) {
    return fail(400, "Dati della fattura non validi", { details: parsed.error.errors });
  }
  const input = parsed.data;

  // Ordine
  let order: SalesOrderRef | undefined;
  if (input.salesOrderId) {
    order = await deps.getSalesOrder(input.salesOrderId);
    if (!order) return fail(404, "Ordine non trovato");
    if (order.status === "cancelled") return fail(409, "L'ordine è annullato");
  }

  // Cliente: indicato o preso dall'ordine
  const partnerId = input.partnerId ?? order?.partnerId;
  if (!partnerId) return fail(400, "Indica il cliente (partnerId) o l'ordine (salesOrderId)");
  if (order && order.partnerId !== partnerId) return fail(400, "Il cliente non è quello dell'ordine");
  const partner = await deps.getPartner(partnerId);
  if (!partner) return fail(404, "Cliente non trovato");

  // Valuta
  const currency = (input.currency ?? order?.currency ?? "EUR").toUpperCase();
  if (order && order.currency.toUpperCase() !== currency) return fail(400, "La valuta non è quella dell'ordine");

  // Date
  const issueDate = input.issueDate ?? opts.today;
  const dueDate = input.dueDate ?? addDays(issueDate, input.paymentTermsDays ?? 30);
  if (dueDate < issueDate) return fail(400, "La scadenza non può precedere la data della fattura");

  // Riferimenti delle righe
  const orderItemIds = uniq(input.lines.map((l) => l.salesOrderItemId));
  const milestoneIds = uniq(input.lines.map((l) => l.milestoneId));
  if (orderItemIds.length > 0 && !order) {
    return fail(400, "Per fatturare righe d'ordine indica l'ordine (salesOrderId)");
  }
  const orderItems = orderItemIds.length ? await deps.getSalesOrderItems(orderItemIds) : [];
  const itemById = new Map(orderItems.map((i) => [i.id, i]));
  const missingItems = orderItemIds.filter((id) => !itemById.has(id));
  if (missingItems.length) return fail(404, "Righe d'ordine non trovate", { salesOrderItemIds: missingItems });
  const foreign = orderItems.filter((i) => i.salesOrderId !== order?.id).map((i) => i.id);
  if (foreign.length) return fail(400, "Righe di un altro ordine", { salesOrderItemIds: foreign });

  const milestones = milestoneIds.length ? await deps.getMilestones(milestoneIds) : [];
  const milestoneById = new Map(milestones.map((m) => [m.id, m]));
  const missingMilestones = milestoneIds.filter((id) => !milestoneById.has(id));
  if (missingMilestones.length) return fail(404, "Milestone non trovate", { milestoneIds: missingMilestones });
  if (input.projectId) {
    const other = milestones.filter((m) => m.projectId !== input.projectId).map((m) => m.id);
    if (other.length) return fail(400, "Milestone di un altro progetto", { milestoneIds: other });
  }
  const otherCurrency = milestones.filter((m) => m.budgetAmount !== null && m.currency.toUpperCase() !== currency);
  if (otherCurrency.length) {
    return fail(400, "Milestone in un'altra valuta", { milestoneIds: otherCurrency.map((m) => m.id) });
  }

  const projectIds = uniq([input.projectId, ...input.lines.map((l) => l.projectId)]);
  if (projectIds.length) {
    const found = new Set(await deps.getProjectIds(projectIds));
    const missingProjects = projectIds.filter((id) => !found.has(id));
    if (missingProjects.length) return fail(404, "Progetti non trovati", { projectIds: missingProjects });
  }

  // Righe
  const defaultVat = resolveVatRate(partner.vatRate, await deps.getOrganizationVatRate());
  const lines: PlannedLine[] = [];
  const requested = new Map<string, BillingCap>();
  let subtotal = 0;
  let tax = 0;
  for (let index = 0; index < input.lines.length; index++) {
    const line = input.lines[index];
    const n = index + 1;
    if (line.salesOrderItemId && line.milestoneId) {
      return fail(400, `Riga ${n}: una riga fattura una riga d'ordine oppure una milestone, non entrambe`);
    }
    const item = line.salesOrderItemId ? itemById.get(line.salesOrderItemId) : undefined;
    const milestone = line.milestoneId ? milestoneById.get(line.milestoneId) : undefined;

    // Senza quantità e prezzo: tutta la riga d'ordine, oppure il budget della milestone.
    let quantity = line.quantity;
    let unitPrice = line.unitPrice;
    if (quantity === undefined && unitPrice === undefined) {
      if (item) {
        quantity = Number(item.quantity);
        unitPrice = Number(item.unitPrice);
      } else if (milestone && milestone.budgetAmount !== null) {
        quantity = 1;
        unitPrice = Number(milestone.budgetAmount);
      }
    }
    if (quantity === undefined) quantity = 1;
    if (unitPrice === undefined) return fail(400, `Riga ${n}: manca il prezzo (unitPrice)`);

    const description = line.description ?? item?.description ?? (milestone ? `Milestone: ${milestone.name}` : undefined);
    if (!description) return fail(400, `Riga ${n}: manca la descrizione`);

    const vatRate = line.vatRate ?? defaultVat;
    const net = lineNetCents(quantity, unitPrice);
    const vat = lineVatCents(net, vatRate);
    if (net <= 0) return fail(400, `Riga ${n}: importo nullo`);
    subtotal += net;
    tax += vat;

    if (item) {
      const key = `i:${item.id}`;
      const cap = requested.get(key) ?? { kind: "salesOrderItem" as const, id: item.id, limitCents: toCents(item.lineTotal), requestedCents: 0 };
      cap.requestedCents += net;
      requested.set(key, cap);
    }
    if (milestone && milestone.budgetAmount !== null) {
      const key = `m:${milestone.id}`;
      const cap = requested.get(key) ?? { kind: "milestone" as const, id: milestone.id, limitCents: toCents(milestone.budgetAmount), requestedCents: 0 };
      cap.requestedCents += net;
      requested.set(key, cap);
    }

    lines.push({
      lineNumber: n,
      description,
      quantity: quantity.toFixed(2),
      unitPrice: fromCents(Math.round(unitPrice * 100)),
      vatRate: vatRate.toFixed(2),
      lineTotal: fromCents(net),
      taxAmount: fromCents(vat),
      salesOrderItemId: item?.id ?? null,
      milestoneId: milestone?.id ?? null,
      projectId: line.projectId ?? milestone?.projectId ?? item?.projectId ?? input.projectId ?? null,
    });
  }

  // Tetti: niente doppia fatturazione della stessa riga d'ordine o milestone.
  const caps = Array.from(requested.values());
  if (caps.length) {
    const invoiced = await deps.getInvoicedCents(
      { salesOrderItemIds: orderItemIds, milestoneIds },
      opts.excludeInvoiceId,
    );
    const over = findOverInvoiced(caps, invoiced);
    if (over.length) return overInvoicedFailure(over);
  }

  return {
    ok: true,
    value: {
      partnerId,
      salesOrderId: order?.id ?? null,
      projectId: input.projectId ?? null,
      issueDate,
      dueDate,
      currency,
      description: input.description ?? null,
      notes: input.notes ?? null,
      externalReference: input.externalReference ?? null,
      subtotal: fromCents(subtotal),
      taxAmount: fromCents(tax),
      totalAmount: fromCents(subtotal + tax),
      lines,
      caps,
    },
  };
}

// ---------- Stati ----------

export interface InvoiceState {
  status: InvoiceStatus;
  issueDate: string;
  dueDate: string;
  totalAmount: string;
  paidAmount: string;
}

/** Stato mostrato: un'emessa non saldata con scadenza passata è «overdue». */
export function effectiveStatus(invoice: InvoiceState, today: string): InvoiceStatus {
  if (invoice.status === "issued" && invoice.dueDate < today && toCents(invoice.paidAmount) < toCents(invoice.totalAmount)) {
    return "overdue";
  }
  return invoice.status;
}

export function residualCents(invoice: Pick<InvoiceState, "totalAmount" | "paidAmount">): number {
  return Math.max(0, toCents(invoice.totalAmount) - toCents(invoice.paidAmount));
}

/** Fattura per la risposta: stato effettivo e residuo da incassare. */
export function presentInvoice<T extends InvoiceState>(invoice: T, today: string) {
  return {
    ...invoice,
    storedStatus: invoice.status,
    status: effectiveStatus(invoice, today),
    residualAmount: invoice.status === "cancelled" || invoice.status === "draft" ? "0.00" : fromCents(residualCents(invoice)),
  };
}

const issueSchema = z.object({
  confirm: z.literal(true, { errorMap: () => ({ message: "serve la conferma esplicita (confirm: true)" }) }),
  invoiceNumber: z.string().trim().min(1).max(50).optional(),
  issueDate: isoDate.optional(),
  dueDate: isoDate.optional(),
  externalReference: optionalText(100),
});

export interface IssueDecision {
  /** Numero dal gestionale fiscale; assente = progressivo assegnato da The Hub Up. */
  invoiceNumber: string | null;
  fiscalYear: number;
  issueDate: string;
  dueDate: string;
  externalReference: string | null | undefined;
}

/** Emissione: solo da bozza, con almeno una riga e un totale positivo, e con la conferma dell'utente. */
export function decideIssue(
  invoice: InvoiceState & { lineCount: number },
  body: unknown,
): Result<IssueDecision> {
  const parsed = issueSchema.safeParse(body ?? {});
  if (!parsed.success) return fail(400, "Emissione non confermata o dati non validi", { details: parsed.error.errors });
  if (invoice.status !== "draft") return fail(409, "Si emettono solo le fatture in bozza", { status: invoice.status });
  if (invoice.lineCount === 0 || toCents(invoice.totalAmount) <= 0) return fail(409, "La fattura non ha righe o importo");
  const issueDate = parsed.data.issueDate ?? invoice.issueDate;
  // La scadenza segue la data di emissione se questa cambia e la scadenza non è indicata.
  const dueDate = parsed.data.dueDate
    ?? (parsed.data.issueDate ? addDays(issueDate, Math.max(0, daysBetween(invoice.issueDate, invoice.dueDate))) : invoice.dueDate);
  if (dueDate < issueDate) return fail(400, "La scadenza non può precedere la data della fattura");
  return {
    ok: true,
    value: {
      invoiceNumber: parsed.data.invoiceNumber ?? null,
      fiscalYear: Number(issueDate.slice(0, 4)),
      issueDate,
      dueDate,
      externalReference: parsed.data.externalReference,
    },
  };
}

/** Numero progressivo per organizzazione e anno: FT-2026-001. */
export function formatInvoiceNumber(fiscalYear: number, sequence: number): string {
  return `FT-${fiscalYear}-${String(sequence).padStart(3, "0")}`;
}

/** Annullamento: solo emesse senza incassi (le bozze si eliminano). */
export function decideCancel(invoice: InvoiceState): Result<null> {
  if (invoice.status === "draft") return fail(409, "Le bozze si eliminano, non si annullano");
  if (invoice.status === "cancelled") return fail(409, "La fattura è già annullata");
  if (toCents(invoice.paidAmount) > 0) return fail(409, "La fattura ha incassi: elimina prima gli incassi");
  return { ok: true, value: null };
}

const paymentSchema = z.object({
  amount: z.coerce.number().positive("importo positivo").max(1_000_000_000),
  paymentDate: isoDate.optional(),
  method: optionalText(50),
  reference: optionalText(100),
  notes: optionalText(2000),
});

export interface PaymentDecision {
  amount: string;
  paymentDate: string;
  method: string | null;
  reference: string | null;
  notes: string | null;
  invoice: { paidAmount: string; status: "issued" | "paid"; paidAt: string | null };
}

/** Incasso: solo su fatture emesse e non saldate, mai oltre il residuo. */
export function decidePayment(
  invoice: InvoiceState & { paidAt?: string | null },
  body: unknown,
  today: string,
): Result<PaymentDecision> {
  const parsed = paymentSchema.safeParse(body ?? {});
  if (!parsed.success) return fail(400, "Incasso non valido", { details: parsed.error.errors });
  if (invoice.status === "draft") return fail(409, "La fattura è ancora in bozza: va emessa prima di registrare incassi");
  if (invoice.status === "cancelled") return fail(409, "La fattura è annullata");
  if (invoice.status === "paid") return fail(409, "La fattura è già saldata");
  const amount = toCents(parsed.data.amount);
  const residual = residualCents(invoice);
  if (amount <= 0) return fail(400, "Importo nullo");
  if (amount > residual) return fail(409, "Importo oltre il residuo da incassare", { residualAmount: fromCents(residual) });
  const paymentDate = parsed.data.paymentDate ?? today;
  if (paymentDate < invoice.issueDate) return fail(400, "L'incasso non può precedere la data della fattura");
  const paid = toCents(invoice.paidAmount) + amount;
  const settled = paid >= toCents(invoice.totalAmount);
  return {
    ok: true,
    value: {
      amount: fromCents(amount),
      paymentDate,
      method: parsed.data.method ?? null,
      reference: parsed.data.reference ?? null,
      notes: parsed.data.notes ?? null,
      invoice: { paidAmount: fromCents(paid), status: settled ? "paid" : "issued", paidAt: settled ? paymentDate : null },
    },
  };
}

/** Stato della fattura dopo aver tolto un incasso. */
export function decidePaymentRemoval(
  invoice: InvoiceState,
  payment: { amount: string },
  remainingPayments: Array<{ paymentDate: string }>,
): Result<{ paidAmount: string; status: "issued" | "paid"; paidAt: string | null }> {
  if (invoice.status === "cancelled" || invoice.status === "draft") return fail(409, "Fattura non emessa o annullata");
  const paid = Math.max(0, toCents(invoice.paidAmount) - toCents(payment.amount));
  const settled = paid >= toCents(invoice.totalAmount) && paid > 0;
  const dates = remainingPayments.map((p) => p.paymentDate).sort();
  const lastDate = dates.length ? dates[dates.length - 1] : null;
  return { ok: true, value: { paidAmount: fromCents(paid), status: settled ? "paid" : "issued", paidAt: settled ? lastDate : null } };
}

// ---------- Stato dell'ordine derivato ----------

export type BillingStatus = "none" | "partial" | "invoiced" | "paid";

export interface OrderBilling {
  orderTotal: string;
  invoicedAmount: string;
  paidAmount: string;
  toInvoiceAmount: string;
  toCollectAmount: string;
  billingStatus: BillingStatus;
  status: SalesOrderStatus;
}

const INVOICE_DERIVED: SalesOrderStatus[] = ["invoiced", "paid"];

/**
 * Stato dell'ordine da fatturato e incassato (fatture emesse, saldate o scadute; non bozze né annullate):
 * fatturato tutto e incassato tutto = paid; fatturato tutto = invoiced; altrimenti torna «accepted» se era
 * invoiced/paid, oppure resta com'è. Un ordine annullato resta annullato.
 */
export function deriveSalesOrderBilling(
  order: { status: SalesOrderStatus; total: string },
  invoices: Array<{ status: InvoiceStatus; totalAmount: string; paidAmount: string }>,
): OrderBilling {
  const active = invoices.filter((i) => i.status !== "draft" && i.status !== "cancelled");
  const orderTotal = toCents(order.total);
  const invoiced = active.reduce((s, i) => s + toCents(i.totalAmount), 0);
  const paid = active.reduce((s, i) => s + toCents(i.paidAmount), 0);

  let billingStatus: BillingStatus = "none";
  if (invoiced > 0) {
    if (orderTotal > 0 && invoiced >= orderTotal) billingStatus = paid >= invoiced ? "paid" : "invoiced";
    else billingStatus = "partial";
  }

  let status = order.status;
  if (status !== "cancelled") {
    if (billingStatus === "paid" || billingStatus === "invoiced") status = billingStatus;
    else if (INVOICE_DERIVED.includes(status)) status = "accepted";
  }

  return {
    orderTotal: fromCents(orderTotal),
    invoicedAmount: fromCents(invoiced),
    paidAmount: fromCents(paid),
    toInvoiceAmount: fromCents(Math.max(0, orderTotal - invoiced)),
    toCollectAmount: fromCents(Math.max(0, invoiced - paid)),
    billingStatus,
    status,
  };
}

/**
 * Cambio manuale dello stato dell'ordine: invoiced e paid derivano dalle fatture e non si impostano a mano; con
 * fatture attive non si esce a mano da invoiced/paid e non si annulla l'ordine (prima si annullano le fatture).
 * Restituisce il messaggio d'errore o null se il cambio è ammesso.
 */
export function manualOrderStatusError(
  current: SalesOrderStatus,
  requested: unknown,
  hasActiveInvoices: boolean,
): string | null {
  if (requested === undefined || requested === current) return null;
  if (typeof requested === "string" && INVOICE_DERIVED.includes(requested as SalesOrderStatus)) {
    return "Gli stati «fatturato» e «pagato» derivano dalle fatture attive e dagli incassi";
  }
  if (hasActiveInvoices && (INVOICE_DERIVED.includes(current) || requested === "cancelled")) {
    return "L'ordine ha fatture emesse: annullale prima di cambiarne lo stato";
  }
  return null;
}

// ---------- Scadenzario e fatturato ----------

export type AgingBucket = "not_due" | "1_30" | "31_60" | "61_90" | "over_90";

export function agingBucket(daysOverdue: number): AgingBucket {
  if (daysOverdue <= 0) return "not_due";
  if (daysOverdue <= 30) return "1_30";
  if (daysOverdue <= 60) return "31_60";
  if (daysOverdue <= 90) return "61_90";
  return "over_90";
}

/** Scadenzario: fatture emesse con un residuo, per scadenza, con giorni di ritardo e fasce. */
export function buildSchedule<T extends InvoiceState & { id: string; currency: string }>(invoices: T[], today: string) {
  const items = invoices
    .filter((i) => i.status === "issued" && residualCents(i) > 0)
    .sort((a, b) => (a.dueDate === b.dueDate ? a.issueDate.localeCompare(b.issueDate) : a.dueDate.localeCompare(b.dueDate)))
    .map((i) => {
      const daysOverdue = Math.max(0, daysBetween(i.dueDate, today));
      return { ...presentInvoice(i, today), daysOverdue, bucket: agingBucket(daysOverdue) };
    });

  // Totali per valuta e fascia: valute diverse non si sommano.
  const totals: Record<string, Record<AgingBucket | "total", string>> = {};
  const cents: Record<string, Record<AgingBucket | "total", number>> = {};
  for (const item of items) {
    const c = (cents[item.currency] ??= { not_due: 0, "1_30": 0, "31_60": 0, "61_90": 0, over_90: 0, total: 0 });
    const residual = residualCents(item);
    c[item.bucket] += residual;
    c.total += residual;
  }
  for (const [currency, c] of Object.entries(cents)) {
    totals[currency] = Object.fromEntries(Object.entries(c).map(([k, v]) => [k, fromCents(v)])) as Record<AgingBucket | "total", string>;
  }
  return { asOf: today, items, totals };
}

export interface RevenueInvoice extends InvoiceState {
  id: string;
  partnerId: string;
  projectId: string | null;
  currency: string;
  subtotal: string;
  lines: Array<{ projectId: string | null; lineTotal: string; taxAmount: string }>;
}

export interface RevenueRow {
  key: string | null;
  currency: string;
  invoiceCount: number;
  netAmount: string;
  totalAmount: string;
  paidAmount: string;
  residualAmount: string;
}

/**
 * Fatturato reale (emesse, saldate o scadute; non bozze né annullate) per cliente o per progetto, nel periodo
 * della data fattura. Per progetto si sommano le righe; l'incassato si ripartisce in proporzione al lordo della riga.
 */
export function buildRevenue(
  invoices: RevenueInvoice[],
  groupBy: "partner" | "project",
  range: { from?: string; to?: string } = {},
): RevenueRow[] {
  const rows = new Map<string, { key: string | null; currency: string; ids: Set<string>; net: number; gross: number; paid: number }>();
  const add = (key: string | null, currency: string, id: string, net: number, gross: number, paid: number) => {
    const k = `${key ?? ""}|${currency}`;
    const row = rows.get(k) ?? { key, currency, ids: new Set<string>(), net: 0, gross: 0, paid: 0 };
    row.ids.add(id);
    row.net += net;
    row.gross += gross;
    row.paid += paid;
    rows.set(k, row);
  };

  for (const inv of invoices) {
    if (inv.status === "draft" || inv.status === "cancelled") continue;
    if (range.from && inv.issueDate < range.from) continue;
    if (range.to && inv.issueDate > range.to) continue;
    const total = toCents(inv.totalAmount);
    const paid = Math.min(toCents(inv.paidAmount), total);
    if (groupBy === "partner") {
      add(inv.partnerId, inv.currency, inv.id, toCents(inv.subtotal), total, paid);
      continue;
    }
    // Per progetto: ripartizione dell'incassato al centesimo, l'ultima riga prende il resto.
    let allocated = 0;
    inv.lines.forEach((line, index) => {
      const gross = toCents(line.lineTotal) + toCents(line.taxAmount);
      const share = index === inv.lines.length - 1 ? paid - allocated : total > 0 ? Math.round((paid * gross) / total) : 0;
      allocated += share;
      add(line.projectId ?? inv.projectId, inv.currency, inv.id, toCents(line.lineTotal), gross, share);
    });
  }

  return Array.from(rows.values())
    .sort((a, b) => b.net - a.net)
    .map((r) => ({
      key: r.key,
      currency: r.currency,
      invoiceCount: r.ids.size,
      netAmount: fromCents(r.net),
      totalAmount: fromCents(r.gross),
      paidAmount: fromCents(r.paid),
      residualAmount: fromCents(Math.max(0, r.gross - r.paid)),
    }));
}
