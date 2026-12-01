// Etichette e messaggi dell'approvazione delle ore e del tasso di fatturabilità (voce 413).

export const APPROVAL_LABELS: Record<string, string> = {
  draft: "Bozza",
  submitted: "In approvazione",
  approved: "Approvata",
  rejected: "Rifiutata",
};

export const APPROVAL_COLORS: Record<string, string> = {
  draft: "bg-muted text-foreground",
  submitted: "bg-warning/10 text-warning",
  approved: "bg-success/10 text-success",
  rejected: "bg-destructive/10 text-destructive",
};

/** Messaggio leggibile da un errore di apiRequest («409: {"error": "..."}»). */
export function apiErrorMessage(error: unknown, fallback: string): string {
  const message = error instanceof Error ? error.message : "";
  const match = /^\d{3}: ([\s\S]*)$/.exec(message);
  if (!match) return message || fallback;
  try {
    const body = JSON.parse(match[1]);
    return typeof body?.error === "string" ? body.error : fallback;
  } catch {
    return match[1] || fallback;
  }
}

type EntryLike = {
  id: string;
  duration: number | null;
  isRunning: boolean;
  isBillable?: boolean;
  approvalStatus?: string;
  billRate?: string | null;
  billRateCurrency?: string | null;
};

/** Ore fatturabili / totali e valore alla tariffa congelata per le ore chiuse indicate. */
export function billabilityOf(entries: readonly EntryLike[]) {
  let total = 0;
  let billable = 0;
  let approved = 0;
  let valueCents = 0;
  let unpriced = 0;
  const currencies = new Set<string>();
  for (const e of entries) {
    if (e.isRunning || !e.duration || e.duration <= 0) continue;
    total += e.duration;
    if (e.isBillable === false) continue;
    billable += e.duration;
    if (e.approvalStatus === "approved") approved += e.duration;
    const rate = e.billRate != null ? Number(e.billRate) : NaN;
    if (Number.isFinite(rate)) {
      valueCents += Math.round((rate * e.duration * 100) / 60);
      currencies.add(e.billRateCurrency || "EUR");
    } else unpriced += e.duration;
  }
  return {
    totalMinutes: total,
    billableMinutes: billable,
    approvedBillableMinutes: approved,
    rate: total > 0 ? billable / total : null,
    value: valueCents / 100,
    currency: currencies.size === 1 ? Array.from(currencies)[0] : currencies.size > 1 ? "valute diverse" : "EUR",
    unpricedMinutes: unpriced,
  };
}

export const formatMinutes = (minutes: number) => `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;
