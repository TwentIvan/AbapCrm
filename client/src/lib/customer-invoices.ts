// Fatture attive (voce 412): chiamate alle API, etichette e messaggi d'errore in italiano.
import { getCurrentOrganizationId } from "@/lib/queryClient";

export type InvoiceStatus = "draft" | "issued" | "paid" | "overdue" | "cancelled";

export const INVOICE_STATUS_LABELS: Record<InvoiceStatus, string> = {
  draft: "Bozza",
  issued: "Emessa",
  paid: "Incassata",
  overdue: "Scaduta",
  cancelled: "Annullata",
};

export const INVOICE_STATUS_COLORS: Record<InvoiceStatus, string> = {
  draft: "bg-muted text-foreground",
  issued: "bg-primary/10 text-primary",
  paid: "bg-success/10 text-success",
  overdue: "bg-destructive/10 text-destructive",
  cancelled: "bg-muted text-muted-foreground line-through",
};

export const AGING_LABELS: Record<string, string> = {
  not_due: "Non scadute",
  "1_30": "Scadute da 1–30 giorni",
  "31_60": "Scadute da 31–60 giorni",
  "61_90": "Scadute da 61–90 giorni",
  over_90: "Scadute da oltre 90 giorni",
};

export interface InvoiceLine {
  id?: string;
  description: string;
  quantity: string;
  unitPrice: string;
  vatRate?: string;
  lineTotal?: string;
  taxAmount?: string;
  salesOrderItemId?: string | null;
  milestoneId?: string | null;
  projectId?: string | null;
}

export interface CustomerPaymentRow {
  id: string;
  amount: string;
  paymentDate: string;
  method: string | null;
  reference: string | null;
  notes: string | null;
}

export interface CustomerInvoiceRow {
  id: string;
  partnerId: string;
  salesOrderId: string | null;
  projectId: string | null;
  invoiceNumber: string | null;
  externalReference: string | null;
  status: InvoiceStatus;
  storedStatus: InvoiceStatus;
  issueDate: string;
  dueDate: string;
  subtotal: string;
  taxAmount: string;
  totalAmount: string;
  paidAmount: string;
  residualAmount: string;
  currency: string;
  description: string | null;
  notes: string | null;
  items?: InvoiceLine[];
  payments?: CustomerPaymentRow[];
}

interface ErrorBody {
  error?: string;
  overInvoiced?: Array<{ kind: string; limit: string; alreadyInvoiced: string; requested: string }>;
  residualAmount?: string;
  details?: Array<{ path?: Array<string | number>; message?: string }>;
}

/** Messaggio leggibile per una risposta d'errore delle API delle fatture. */
export function describeInvoiceError(status: number, body: ErrorBody | null | undefined): string {
  const b = body ?? {};
  if (status === 409 && b.overInvoiced?.length) {
    const first = b.overInvoiced[0];
    const what = first.kind === "milestone" ? "il budget della milestone" : "il totale della riga d'ordine";
    return `Oltre ${what}: previsto ${first.limit}, già fatturato ${first.alreadyInvoiced}, richiesto ${first.requested}.`;
  }
  if (status === 409 && b.residualAmount) return `Importo oltre il residuo da incassare (${b.residualAmount}).`;
  if (status === 400 && b.details?.length) {
    const d = b.details[0];
    return `${b.error ?? "Dati non validi"}: ${d.path?.join(".") ?? ""} ${d.message ?? ""}`.trim();
  }
  if (status === 403) return "Operazione riservata all'utente: non è disponibile con un token.";
  return b.error || "Errore sulle fatture";
}

/** Chiamata JSON alle API con l'organizzazione corrente; in caso d'errore lancia un messaggio leggibile. */
export async function invoiceApi<T = unknown>(method: string, url: string, body?: unknown): Promise<T> {
  const orgId = getCurrentOrganizationId();
  const res = await fetch(url, {
    method,
    credentials: "include",
    headers: {
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(orgId ? { "X-Organization-Id": orgId } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(describeInvoiceError(res.status, err));
  }
  return (res.status === 204 ? null : await res.json()) as T;
}

export function formatMoney(value: string | number | null | undefined, currency = "EUR"): string {
  const n = Number(value ?? 0);
  try {
    return new Intl.NumberFormat("it-IT", { style: "currency", currency }).format(Number.isFinite(n) ? n : 0);
  } catch {
    return `${(Number.isFinite(n) ? n : 0).toFixed(2)} ${currency}`;
  }
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return "-";
  const [y, m, d] = iso.slice(0, 10).split("-");
  return d && m && y ? `${d}/${m}/${y}` : iso;
}
