// Marginalità di progetto (voce 414): tipi della risposta di GET /api/projects/:id/financials e
// /api/projects/batch-financials, formattazione ed etichette in italiano.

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

export interface ProjectFinancials {
  projectId: string;
  projectName: string;
  currency: string;
  revenue: {
    ordered: string;
    orderedDraft: string;
    /** Ore fatturabili valorizzate, senza le rifiutate dal cliente. */
    hoursValue: string;
    hoursValueApproved: string;
    hoursValuePending: string;
    fixedInvoiced: string;
    /** max(hoursValue, invoiced): le ore fatturate con righe da preventivo o libere non contano due volte. */
    actual: string;
    actualSource: "hours" | "invoiced";
    invoiced: string;
  };
  cost: { internal: string; externalInvoiced: string; externalCommitted: string; purchaseOrdersDraft: string; actual: string };
  margin: { amount: string; percent: number | null };
  hours: {
    total: number;
    billable: number;
    approvedBillable: number;
    pendingBillable: number;
    rejectedBillable: number;
    unpricedBillable: number;
    uncosted: number;
    atCurrentRates: number;
    estimated: number;
    remaining: number;
  };
  budget: {
    amount: string | null;
    source: "project" | "milestones" | null;
    consumedPercent: number | null;
    progressPercent: number;
    progressSource: "tasks" | "project";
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
    budgetVariance: string | null;
  };
  warnings: Array<{ code: FinancialWarningCode; message: string }>;
}

export interface ProjectFinancialsSummary {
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
}

/** Avvisi che indicano un problema economico (gli altri riguardano la qualità dei dati). */
export const ALERT_WARNINGS: ReadonlySet<FinancialWarningCode> = new Set<FinancialWarningCode>([
  "budget_ahead_of_progress",
  "forecast_over_budget",
  "negative_margin",
  "negative_forecast_margin",
]);

export function formatMoney(value: string | number | null | undefined, currency = "EUR"): string {
  if (value === null || value === undefined || value === "") return "—";
  const n = Number(value);
  if (!Number.isFinite(n)) return "—";
  return new Intl.NumberFormat("it-IT", { style: "currency", currency, maximumFractionDigits: 2 }).format(n);
}

export function formatPercent(value: number | null | undefined): string {
  if (value === null || value === undefined) return "—";
  return `${value.toLocaleString("it-IT", { maximumFractionDigits: 1 })}%`;
}

export function formatHours(value: number): string {
  return `${value.toLocaleString("it-IT", { maximumFractionDigits: 2 })} h`;
}

export const isNegative = (value: string | null | undefined) => value !== null && value !== undefined && Number(value) < 0;
