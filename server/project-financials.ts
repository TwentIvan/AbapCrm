// Marginalità di progetto: budget, consuntivo e stima a finire (voce 414 del piano).
//
// Ricavi
// - Ordinato: righe d'ordine del progetto negli ordini inviati, accettati, fatturati o incassati (le bozze a parte).
// - Ore valorizzate: ore fatturabili alla tariffa congelata sull'ora (voce 413) — o, per le ore mai congelate, alla
//   tariffa dell'accordo valido oggi. Le ore rifiutate dal cliente (approvalStatus "rejected") restano fuori dal ricavo
//   (ma nel costo, perché sono state lavorate); approvate e da approvare (bozza o inviate) sono esposte a parte.
// - Consuntivato = max(ore valorizzate, fatturato) per progetto (correzione t36, punto 1). Le ore possono essere
//   fatturate anche con righe da preventivo o libere, che non portano i riferimenti alle ore: sommare ore valorizzate
//   e fatturato «non da timesheet» conterebbe due volte quelle ore. Il massimo non conta mai due volte lo stesso
//   importo: finché le ore non sono fatturate vale il loro valore, quando il fatturato le supera vale il fatturato.
//   Limite noto: su un progetto con milestone a corpo e, in più, ore fatturabili non ancora fatturate, il consuntivato
//   è sottostimato (vale il maggiore dei due, non la somma). `actualSource` dice quale dei due è stato preso.
// Costi
// - Interno: ore chiuse (fatturabili o no) al costo orario congelato o, se mancante, a quello attuale della risorsa.
// - Esterno: fatture fornitori del progetto (consuntivo) e, per la stima a finire, il residuo non ancora fatturato
//   degli ordini di acquisto approvati, inviati o ricevuti.
// Stima a finire: ore residue dei task (stessa regola di end-to-complete-calculator) al costo e alla tariffa medi
// consuntivati, più il residuo degli ordini di acquisto.
// Budget: projects.budget, altrimenti la somma dei budget delle milestone. Consumo = costo consuntivo / budget,
// confrontato con l'avanzamento (dalle ore residue dei task, altrimenti projects.progress).
// Importi in centesimi interi, nella valuta del progetto (EUR): le righe in altre valute restano fuori, con un avviso.
// Questo modulo non tocca il database.

import { fromCents, toCents } from "./customer-invoices";
import { isClosedEntry } from "./time-billing";

export const PROJECT_CURRENCY = "EUR";

const ORDERED_STATUSES = new Set(["sent", "accepted", "invoiced", "paid"]);
const INVOICED_STATUSES = new Set(["issued", "paid", "overdue"]);
const PURCHASE_ORDER_ACTIVE = new Set(["approved", "sent", "received"]);
const VENDOR_INVOICE_ACTIVE = new Set(["received", "approved", "paid"]);

export type FinancialProject = {
  id: string;
  name: string;
  budget: string | null;
  progress: number | null;
  isBillable: boolean;
};

export type FinancialTask = {
  estimatedEffort: number | null;
  completionPercentage: number | null;
  effectiveRemainingHours: number | null;
};

/** Ora del progetto con tariffa e costo già risolti (congelati, oppure attuali se `ratesFrozen` è false). */
export type FinancialHour = {
  duration: number | null;
  /** Stato di approvazione del cliente: draft, submitted, approved, rejected. */
  approvalStatus: string;
  isRunning: boolean;
  isBillable: boolean;
  billRate: string | null;
  billRateCurrency: string | null;
  costRate: string | null;
  ratesFrozen: boolean;
};

export type FinancialOrderLine = { lineTotal: string; orderStatus: string; currency: string };
/** `fromTimesheet`: la riga fattura una riga d'ordine nata da ore (già contate nel valore delle ore). */
export type FinancialInvoiceLine = { lineTotal: string; invoiceStatus: string; currency: string; fromTimesheet: boolean };
export type FinancialPurchaseOrder = { id: string; status: string; totalAmount: string; taxAmount: string | null; currency: string };
export type FinancialVendorInvoice = { status: string; subtotal: string; currency: string; purchaseOrderId: string | null };
export type FinancialMilestone = { budgetAmount: string | null; status: string };

export type ProjectFinancialsInput = {
  project: FinancialProject;
  tasks: FinancialTask[];
  hours: FinancialHour[];
  orderLines: FinancialOrderLine[];
  invoiceLines: FinancialInvoiceLine[];
  purchaseOrders: FinancialPurchaseOrder[];
  vendorInvoices: FinancialVendorInvoice[];
  milestones: FinancialMilestone[];
};

export type FinancialWarningCode =
  | "budget_ahead_of_progress"
  | "forecast_over_budget"
  | "negative_margin"
  | "negative_forecast_margin"
  | "unpriced_hours"
  | "uncosted_hours"
  | "current_rates"
  | "other_currency"
  | "rejected_hours"
  | "no_budget";

export type FinancialWarning = { code: FinancialWarningCode; message: string };

export type ProjectFinancials = {
  projectId: string;
  projectName: string;
  currency: string;
  revenue: {
    /** Righe d'ordine negli ordini non in bozza né annullati. */
    ordered: string;
    orderedDraft: string;
    /** Ore fatturabili valorizzate, senza le rifiutate. */
    hoursValue: string;
    /** Di cui ore approvate dal cliente. */
    hoursValueApproved: string;
    /** Di cui ore da approvare (bozza o inviate). */
    hoursValuePending: string;
    /** Fatturato non da ore (milestone, righe a corpo o libere): informativo, è già dentro `invoiced`. */
    fixedInvoiced: string;
    /** Consuntivato = max(hoursValue, invoiced): vedi l'intestazione del modulo. */
    actual: string;
    actualSource: "hours" | "invoiced";
    /** Tutte le righe fatturate del progetto (fatture emesse, incassate o scadute). */
    invoiced: string;
  };
  cost: {
    internal: string;
    /** Fatture fornitori. */
    externalInvoiced: string;
    /** Residuo degli ordini di acquisto attivi non ancora fatturato. */
    externalCommitted: string;
    purchaseOrdersDraft: string;
    /** Consuntivo = internal + externalInvoiced. */
    actual: string;
  };
  margin: { amount: string; percent: number | null };
  hours: {
    total: number;
    /** Ore fatturabili, senza le rifiutate. */
    billable: number;
    approvedBillable: number;
    /** Ore fatturabili in bozza o inviate al cliente, non ancora approvate. */
    pendingBillable: number;
    /** Ore fatturabili rifiutate dal cliente: fuori dal ricavo. */
    rejectedBillable: number;
    unpricedBillable: number;
    uncosted: number;
    /** Ore valorizzate alle tariffe e ai costi attuali perché mai congelate. */
    atCurrentRates: number;
    estimated: number;
    remaining: number;
  };
  budget: {
    amount: string | null;
    source: "project" | "milestones" | null;
    /** Costo consuntivo / budget, in percentuale (1 decimale). */
    consumedPercent: number | null;
    progressPercent: number;
    progressSource: "tasks" | "project";
    /** Vero se il budget consumato supera l'avanzamento. */
    aheadOfProgress: boolean;
  };
  forecast: {
    remainingHours: number;
    averageCostRate: string | null;
    averageBillRate: string | null;
    costToComplete: string;
    revenueToComplete: string;
    estimatedTotalCost: string;
    estimatedTotalRevenue: string;
    estimatedMargin: string;
    estimatedMarginPercent: number | null;
    /** Budget − costo stimato a finire (negativo = sforamento). */
    budgetVariance: string | null;
  };
  warnings: FinancialWarning[];
};

const round1 = (n: number) => Math.round(n * 10) / 10;
const round2 = (n: number) => Math.round(n * 100) / 100;
const hoursOf = (minutes: number) => round2(minutes / 60);
const sameCurrency = (currency: string | null | undefined) => (currency || PROJECT_CURRENCY).toUpperCase() === PROJECT_CURRENCY;

const toNumber = (value: string | number | null | undefined): number | null => {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

/** Ore residue e stimate dei task: override manuale, altrimenti stima × (1 − completamento). */
export function remainingWork(tasks: readonly FinancialTask[]): { estimated: number; remaining: number } {
  let estimated = 0;
  let remaining = 0;
  for (const task of tasks) {
    const est = Math.max(0, task.estimatedEffort ?? 0);
    const pct = Math.min(100, Math.max(0, task.completionPercentage ?? 0));
    const rem = task.effectiveRemainingHours ?? est * (1 - pct / 100);
    estimated += est;
    remaining += Math.max(0, rem);
  }
  return { estimated: round2(estimated), remaining: round2(remaining) };
}

const percentOf = (part: number, whole: number) => (whole > 0 ? round1((part / whole) * 100) : null);

/** Margine, consumo del budget e stima a finire di un progetto. */
export function computeProjectFinancials(input: ProjectFinancialsInput): ProjectFinancials {
  const warnings: FinancialWarning[] = [];
  let otherCurrency = 0;

  // Ore: valore, costo e fatturabilità.
  let totalMin = 0;
  let billableMin = 0;
  let approvedMin = 0;
  let pendingMin = 0;
  let rejectedMin = 0;
  let pricedBillableMin = 0;
  let unpricedMin = 0;
  let costedMin = 0;
  let uncostedMin = 0;
  let currentRatesMin = 0;
  let hoursValue = 0;
  let hoursValueApproved = 0;
  let internal = 0;
  for (const h of input.hours) {
    if (!isClosedEntry(h)) continue;
    const minutes = h.duration!;
    totalMin += minutes;
    if (!h.ratesFrozen) currentRatesMin += minutes;
    const cost = toNumber(h.costRate);
    if (cost !== null && cost >= 0) {
      internal += Math.round((cost * minutes * 100) / 60);
      costedMin += minutes;
    } else uncostedMin += minutes;
    if (!h.isBillable) continue;
    if (h.approvalStatus === "rejected") {
      rejectedMin += minutes;
      continue;
    }
    billableMin += minutes;
    const approved = h.approvalStatus === "approved";
    if (approved) approvedMin += minutes;
    else pendingMin += minutes;
    const rate = toNumber(h.billRate);
    if (rate === null || rate < 0) {
      unpricedMin += minutes;
    } else if (!sameCurrency(h.billRateCurrency)) {
      unpricedMin += minutes;
      otherCurrency++;
    } else {
      const value = Math.round((rate * minutes * 100) / 60);
      hoursValue += value;
      if (approved) hoursValueApproved += value;
      pricedBillableMin += minutes;
    }
  }

  // Ricavi da ordini e fatture.
  let ordered = 0;
  let orderedDraft = 0;
  for (const line of input.orderLines) {
    if (!sameCurrency(line.currency)) {
      if (line.orderStatus !== "cancelled") otherCurrency++;
      continue;
    }
    if (ORDERED_STATUSES.has(line.orderStatus)) ordered += toCents(line.lineTotal);
    else if (line.orderStatus === "draft") orderedDraft += toCents(line.lineTotal);
  }
  let invoiced = 0;
  let fixedInvoiced = 0;
  for (const line of input.invoiceLines) {
    if (!INVOICED_STATUSES.has(line.invoiceStatus)) continue;
    if (!sameCurrency(line.currency)) {
      otherCurrency++;
      continue;
    }
    const cents = toCents(line.lineTotal);
    invoiced += cents;
    if (!line.fromTimesheet) fixedInvoiced += cents;
  }

  // Costi esterni: fatture fornitori e residuo degli ordini di acquisto.
  let externalInvoiced = 0;
  const invoicedByPo = new Map<string, number>();
  for (const inv of input.vendorInvoices) {
    if (!VENDOR_INVOICE_ACTIVE.has(inv.status)) continue;
    if (!sameCurrency(inv.currency)) {
      otherCurrency++;
      continue;
    }
    const cents = toCents(inv.subtotal);
    externalInvoiced += cents;
    if (inv.purchaseOrderId) invoicedByPo.set(inv.purchaseOrderId, (invoicedByPo.get(inv.purchaseOrderId) ?? 0) + cents);
  }
  let externalCommitted = 0;
  let purchaseOrdersDraft = 0;
  for (const po of input.purchaseOrders) {
    if (po.status === "cancelled") continue;
    if (!sameCurrency(po.currency)) {
      otherCurrency++;
      continue;
    }
    const net = Math.max(0, toCents(po.totalAmount) - toCents(po.taxAmount));
    if (po.status === "draft") purchaseOrdersDraft += net;
    else if (PURCHASE_ORDER_ACTIVE.has(po.status)) externalCommitted += Math.max(0, net - (invoicedByPo.get(po.id) ?? 0));
  }

  // Niente doppio conteggio delle ore fatturate con righe da preventivo o libere (t36, punto 1).
  const actualSource: "hours" | "invoiced" = invoiced > hoursValue ? "invoiced" : "hours";
  const actualRevenue = Math.max(hoursValue, invoiced);
  const actualCost = internal + externalInvoiced;
  const margin = actualRevenue - actualCost;

  // Budget e avanzamento.
  const projectBudget = toNumber(input.project.budget);
  const milestoneBudgets = input.milestones
    .filter((m) => m.status !== "cancelled")
    .map((m) => toNumber(m.budgetAmount))
    .filter((n): n is number => n !== null);
  let budget: number | null = null;
  let budgetSource: "project" | "milestones" | null = null;
  if (projectBudget !== null && projectBudget > 0) {
    budget = toCents(projectBudget);
    budgetSource = "project";
  } else if (milestoneBudgets.length && milestoneBudgets.some((n) => n > 0)) {
    budget = toCents(milestoneBudgets.reduce((a, b) => a + b, 0));
    budgetSource = "milestones";
  }
  const work = remainingWork(input.tasks);
  const progressFromTasks = work.estimated > 0;
  const progressPercent = progressFromTasks
    ? round1(Math.min(100, Math.max(0, (1 - work.remaining / work.estimated) * 100)))
    : Math.min(100, Math.max(0, input.project.progress ?? 0));
  const consumedPercent = budget !== null ? percentOf(actualCost, budget) : null;
  const aheadOfProgress = consumedPercent !== null && consumedPercent > progressPercent;

  // Stima a finire: ore residue ai valori medi consuntivati.
  const averageCostRate = costedMin > 0 ? internal / (costedMin / 60) : null; // centesimi l'ora
  const averageBillRate = pricedBillableMin > 0 ? hoursValue / (pricedBillableMin / 60) : null;
  const billableShare = totalMin > 0 ? billableMin / totalMin : input.project.isBillable ? 1 : 0;
  const costToComplete = Math.round(work.remaining * (averageCostRate ?? 0)) + externalCommitted;
  const revenueToComplete = Math.round(work.remaining * billableShare * (averageBillRate ?? 0));
  const estimatedTotalCost = actualCost + costToComplete;
  const estimatedTotalRevenue = Math.max(ordered, actualRevenue + revenueToComplete);
  const estimatedMargin = estimatedTotalRevenue - estimatedTotalCost;

  if (aheadOfProgress) {
    warnings.push({
      code: "budget_ahead_of_progress",
      message: `Budget consumato al ${consumedPercent}% con avanzamento al ${progressPercent}%`,
    });
  }
  if (budget !== null && estimatedTotalCost > budget) {
    warnings.push({ code: "forecast_over_budget", message: `Costo stimato a finire oltre il budget di ${fromCents(estimatedTotalCost - budget)} ${PROJECT_CURRENCY}` });
  }
  if (budget === null) warnings.push({ code: "no_budget", message: "Il progetto non ha un budget (né sul progetto né sulle milestone)" });
  if (margin < 0) warnings.push({ code: "negative_margin", message: "Margine consuntivo negativo" });
  if (estimatedMargin < 0) warnings.push({ code: "negative_forecast_margin", message: "Margine stimato a finire negativo" });
  if (unpricedMin > 0) {
    warnings.push({ code: "unpriced_hours", message: `${hoursOf(unpricedMin)} ore fatturabili senza tariffa: non valorizzate nel ricavo` });
  }
  if (uncostedMin > 0) {
    warnings.push({ code: "uncosted_hours", message: `${hoursOf(uncostedMin)} ore senza costo orario della risorsa: escluse dal costo interno` });
  }
  if (currentRatesMin > 0) {
    warnings.push({ code: "current_rates", message: `${hoursOf(currentRatesMin)} ore senza tariffa congelata: valorizzate con tariffe e costi attuali` });
  }
  if (rejectedMin > 0) {
    warnings.push({ code: "rejected_hours", message: `${hoursOf(rejectedMin)} ore fatturabili rifiutate dal cliente: escluse dal ricavo` });
  }
  if (otherCurrency > 0) {
    warnings.push({ code: "other_currency", message: `${otherCurrency} importi in valuta diversa da ${PROJECT_CURRENCY} esclusi dal calcolo` });
  }

  return {
    projectId: input.project.id,
    projectName: input.project.name,
    currency: PROJECT_CURRENCY,
    revenue: {
      ordered: fromCents(ordered),
      orderedDraft: fromCents(orderedDraft),
      hoursValue: fromCents(hoursValue),
      hoursValueApproved: fromCents(hoursValueApproved),
      hoursValuePending: fromCents(hoursValue - hoursValueApproved),
      fixedInvoiced: fromCents(fixedInvoiced),
      actual: fromCents(actualRevenue),
      actualSource,
      invoiced: fromCents(invoiced),
    },
    cost: {
      internal: fromCents(internal),
      externalInvoiced: fromCents(externalInvoiced),
      externalCommitted: fromCents(externalCommitted),
      purchaseOrdersDraft: fromCents(purchaseOrdersDraft),
      actual: fromCents(actualCost),
    },
    margin: { amount: fromCents(margin), percent: actualRevenue > 0 ? percentOf(margin, actualRevenue) : null },
    hours: {
      total: hoursOf(totalMin),
      billable: hoursOf(billableMin),
      approvedBillable: hoursOf(approvedMin),
      pendingBillable: hoursOf(pendingMin),
      rejectedBillable: hoursOf(rejectedMin),
      unpricedBillable: hoursOf(unpricedMin),
      uncosted: hoursOf(uncostedMin),
      atCurrentRates: hoursOf(currentRatesMin),
      estimated: work.estimated,
      remaining: work.remaining,
    },
    budget: {
      amount: budget !== null ? fromCents(budget) : null,
      source: budgetSource,
      consumedPercent,
      progressPercent,
      progressSource: progressFromTasks ? "tasks" : "project",
      aheadOfProgress,
    },
    forecast: {
      remainingHours: work.remaining,
      averageCostRate: averageCostRate !== null ? fromCents(averageCostRate) : null,
      averageBillRate: averageBillRate !== null ? fromCents(averageBillRate) : null,
      costToComplete: fromCents(costToComplete),
      revenueToComplete: fromCents(revenueToComplete),
      estimatedTotalCost: fromCents(estimatedTotalCost),
      estimatedTotalRevenue: fromCents(estimatedTotalRevenue),
      estimatedMargin: fromCents(estimatedMargin),
      estimatedMarginPercent: estimatedTotalRevenue > 0 ? percentOf(estimatedMargin, estimatedTotalRevenue) : null,
      budgetVariance: budget !== null ? fromCents(budget - estimatedTotalCost) : null,
    },
    warnings,
  };
}

/** Sintesi per l'elenco dei progetti. */
export type ProjectFinancialsSummary = {
  projectId: string;
  currency: string;
  revenue: string;
  cost: string;
  margin: string;
  marginPercent: number | null;
  estimatedMargin: string;
  budgetConsumedPercent: number | null;
  progressPercent: number;
  aheadOfProgress: boolean;
  warnings: FinancialWarningCode[];
};

export function summarizeProjectFinancials(f: ProjectFinancials): ProjectFinancialsSummary {
  return {
    projectId: f.projectId,
    currency: f.currency,
    revenue: f.revenue.actual,
    cost: f.cost.actual,
    margin: f.margin.amount,
    marginPercent: f.margin.percent,
    estimatedMargin: f.forecast.estimatedMargin,
    budgetConsumedPercent: f.budget.consumedPercent,
    progressPercent: f.budget.progressPercent,
    aheadOfProgress: f.budget.aheadOfProgress,
    warnings: f.warnings.map((w) => w.code),
  };
}
