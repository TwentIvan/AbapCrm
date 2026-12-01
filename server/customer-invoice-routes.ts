import type { Express, Response } from "express";
import type { CustomerInvoice, CustomerInvoiceItem, CustomerPayment } from "@shared/schema";
import { ORGANIZATION_REQUIRED_MESSAGE, readOrganizationId } from "./organization-context";
import {
  buildRevenue,
  buildSchedule,
  deriveSalesOrderBilling,
  isIsoDate,
  planDraftInvoice,
  presentInvoice,
  todayIso,
  type InvoicePlan,
  type InvoiceRefDeps,
  type InvoiceStatus,
  type Result,
  type RevenueInvoice,
  type SalesOrderStatus,
} from "./customer-invoices";

/** Perimetro della richiesta: utente e organizzazione (X-Organization-Id già verificata dai middleware). */
export interface InvoiceScope { userId: string; organizationId: string }

export interface InvoiceDetail { invoice: CustomerInvoice; items: CustomerInvoiceItem[]; payments: CustomerPayment[] }

export interface InvoiceListFilters { status?: InvoiceStatus; partnerId?: string; projectId?: string; salesOrderId?: string }

/**
 * Accesso ai dati, sempre dentro l'organizzazione. Le scritture che dipendono dallo stato (emissione, incassi,
 * annullamento, modifica della bozza) bloccano la fattura in transazione e decidono con le regole di
 * `customer-invoices.ts`; `undefined` = fattura non trovata nell'organizzazione.
 */
export interface CustomerInvoiceStore {
  refs(scope: InvoiceScope): InvoiceRefDeps;
  list(scope: InvoiceScope, filters: InvoiceListFilters): Promise<CustomerInvoice[]>;
  get(scope: InvoiceScope, id: string): Promise<InvoiceDetail | undefined>;
  createDraft(scope: InvoiceScope, plan: InvoicePlan): Promise<Result<InvoiceDetail>>;
  replaceDraft(scope: InvoiceScope, id: string, plan: InvoicePlan): Promise<Result<InvoiceDetail> | undefined>;
  deleteDraft(scope: InvoiceScope, id: string): Promise<Result<null> | undefined>;
  issue(scope: InvoiceScope, id: string, body: unknown): Promise<Result<CustomerInvoice> | undefined>;
  cancel(scope: InvoiceScope, id: string): Promise<Result<CustomerInvoice> | undefined>;
  addPayment(scope: InvoiceScope, id: string, body: unknown, today: string): Promise<Result<{ invoice: CustomerInvoice; payment: CustomerPayment }> | undefined>;
  deletePayment(scope: InvoiceScope, id: string, paymentId: string): Promise<Result<CustomerInvoice> | undefined>;
  /** Fatture non in bozza né annullate, con le righe (per scadenzario e fatturato). */
  listActiveWithLines(scope: InvoiceScope): Promise<RevenueInvoice[]>;
  getSalesOrderWithInvoices(scope: InvoiceScope, orderId: string): Promise<
    | { order: { id: string; status: SalesOrderStatus; total: string; currency: string }; invoices: CustomerInvoice[] }
    | undefined
  >;
}

const STATUSES: InvoiceStatus[] = ["draft", "issued", "paid", "overdue", "cancelled"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface CustomerInvoiceRouteOptions {
  now?: () => Date;
  /**
   * Appartenenza dell'utente all'organizzazione della richiesta. Serve perché l'ereditarietà dell'organizzazione
   * dal padre (POST con salesOrderId, projectId, partnerId…) può cambiare X-Organization-Id senza verificarla.
   */
  isOrganizationMember(userId: string, organizationId: string): Promise<boolean>;
}

function send<T>(res: Response, result: Result<T> | undefined, ok: (value: T) => unknown, okStatus = 200) {
  if (!result) return res.status(404).json({ error: "Fattura non trovata" });
  if (!result.ok) return res.status(result.status).json(result.body);
  return res.status(okStatus).json(ok(result.value));
}

const optionalUuidQuery = (value: unknown): string | undefined | null => {
  if (value === undefined || value === "") return undefined;
  return typeof value === "string" && UUID.test(value) ? value : null;
};

export function registerCustomerInvoiceRoutes(
  app: Express,
  store: CustomerInvoiceStore,
  opts: CustomerInvoiceRouteOptions,
): void {
  const today = () => todayIso(opts.now ? opts.now() : new Date());
  const fail500 = (res: Response, what: string, error: unknown) => {
    console.error(`[customer-invoices] ${what}:`, error instanceof Error ? error.message : error);
    res.status(500).json({ error: "Errore interno sulle fatture" });
  };

  // Utente e organizzazione della richiesta: 401 senza utente, 400 senza organizzazione, 404 se non ne è membro.
  async function scopeOf(req: any, res: Response): Promise<InvoiceScope | null> {
    if (!req.isAuthenticated?.() || !req.user) {
      res.sendStatus(401);
      return null;
    }
    const organizationId = readOrganizationId(req);
    if (!organizationId) {
      res.status(400).json({ error: ORGANIZATION_REQUIRED_MESSAGE, code: "organization_required" });
      return null;
    }
    let member = false;
    try {
      member = await opts.isOrganizationMember(req.user.id, organizationId);
    } catch (error) {
      fail500(res, "verifica dell'organizzazione", error);
      return null;
    }
    if (!member) {
      res.status(404).json({ error: "Organizzazione non trovata" });
      return null;
    }
    return { userId: req.user.id, organizationId };
  }

  const detail = (d: InvoiceDetail) => ({ ...presentInvoice(d.invoice, today()), items: d.items, payments: d.payments });

  // ---------- Letture (aperte anche ai token API) ----------

  app.get("/api/customer-invoices", async (req: any, res) => {
    const scope = await scopeOf(req, res);
    if (!scope) return;
    const { status } = req.query;
    if (status !== undefined && !STATUSES.includes(status)) return res.status(400).json({ error: "Stato non valido" });
    const filters: InvoiceListFilters = {};
    for (const key of ["partnerId", "projectId", "salesOrderId"] as const) {
      const value = optionalUuidQuery(req.query[key]);
      if (value === null) return res.status(400).json({ error: `${key} non valido` });
      if (value) filters[key] = value;
    }
    try {
      // «overdue» non è salvato: si filtra dopo il calcolo dello stato effettivo.
      const rows = await store.list(scope, status === "overdue" ? { ...filters, status: "issued" } : { ...filters, status });
      const shown = rows.map((r) => presentInvoice(r, today()));
      res.json(status ? shown.filter((r) => r.status === status) : shown);
    } catch (error) {
      fail500(res, "elenco", error);
    }
  });

  // Scadenzario: fatture emesse con un residuo, per scadenza e fascia di ritardo.
  app.get("/api/customer-invoices/schedule", async (req: any, res) => {
    const scope = await scopeOf(req, res);
    if (!scope) return;
    const asOf = req.query.asOf;
    if (asOf !== undefined && !isIsoDate(asOf)) return res.status(400).json({ error: "asOf non valida (YYYY-MM-DD)" });
    try {
      res.json(buildSchedule(await store.listActiveWithLines(scope), asOf ?? today()));
    } catch (error) {
      fail500(res, "scadenzario", error);
    }
  });

  // Fatturato reale per cliente o per progetto nel periodo (data fattura).
  app.get("/api/customer-invoices/revenue", async (req: any, res) => {
    const scope = await scopeOf(req, res);
    if (!scope) return;
    const groupBy = req.query.groupBy ?? "partner";
    if (groupBy !== "partner" && groupBy !== "project") return res.status(400).json({ error: "groupBy: partner o project" });
    const { from, to } = req.query;
    if ((from !== undefined && !isIsoDate(from)) || (to !== undefined && !isIsoDate(to))) {
      return res.status(400).json({ error: "from e to nel formato YYYY-MM-DD" });
    }
    try {
      res.json({ groupBy, from: from ?? null, to: to ?? null, rows: buildRevenue(await store.listActiveWithLines(scope), groupBy, { from, to }) });
    } catch (error) {
      fail500(res, "fatturato", error);
    }
  });

  app.get("/api/customer-invoices/:id", async (req: any, res) => {
    const scope = await scopeOf(req, res);
    if (!scope) return;
    if (!UUID.test(req.params.id)) return res.status(404).json({ error: "Fattura non trovata" });
    try {
      const found = await store.get(scope, req.params.id);
      if (!found) return res.status(404).json({ error: "Fattura non trovata" });
      res.json(detail(found));
    } catch (error) {
      fail500(res, "dettaglio", error);
    }
  });

  // Fatturato e incassato di un ordine, con lo stato derivato.
  app.get("/api/sales-orders/:id/billing", async (req: any, res) => {
    const scope = await scopeOf(req, res);
    if (!scope) return;
    if (!UUID.test(req.params.id)) return res.status(404).json({ error: "Ordine non trovato" });
    try {
      const found = await store.getSalesOrderWithInvoices(scope, req.params.id);
      if (!found) return res.status(404).json({ error: "Ordine non trovato" });
      const shown = found.invoices.map((i) => presentInvoice(i, today()));
      res.json({
        salesOrderId: found.order.id,
        currency: found.order.currency,
        ...deriveSalesOrderBilling(found.order, shown),
        invoices: shown,
      });
    } catch (error) {
      fail500(res, "fatturazione dell'ordine", error);
    }
  });

  // ---------- Bozze (anche da token: un agente può prepararle) ----------

  app.post("/api/customer-invoices", async (req: any, res) => {
    const scope = await scopeOf(req, res);
    if (!scope) return;
    try {
      const planned = await planDraftInvoice(req.body, store.refs(scope), { today: today() });
      if (!planned.ok) return res.status(planned.status).json(planned.body);
      send(res, await store.createDraft(scope, planned.value), detail, 201);
    } catch (error) {
      fail500(res, "creazione", error);
    }
  });

  // Sostituzione completa della bozza (testata e righe).
  app.put("/api/customer-invoices/:id", async (req: any, res) => {
    const scope = await scopeOf(req, res);
    if (!scope) return;
    if (!UUID.test(req.params.id)) return res.status(404).json({ error: "Fattura non trovata" });
    try {
      const planned = await planDraftInvoice(req.body, store.refs(scope), { today: today(), excludeInvoiceId: req.params.id });
      if (!planned.ok) return res.status(planned.status).json(planned.body);
      send(res, await store.replaceDraft(scope, req.params.id, planned.value), detail);
    } catch (error) {
      fail500(res, "modifica", error);
    }
  });

  app.delete("/api/customer-invoices/:id", async (req: any, res) => {
    const scope = await scopeOf(req, res);
    if (!scope) return;
    if (!UUID.test(req.params.id)) return res.status(404).json({ error: "Fattura non trovata" });
    try {
      const result = await store.deleteDraft(scope, req.params.id);
      if (result?.ok) return res.sendStatus(204);
      send(res, result, () => null);
    } catch (error) {
      fail500(res, "eliminazione", error);
    }
  });

  // ---------- Emissione, annullamento e incassi ----------

  // Emissione: solo l'utente in sessione, con conferma esplicita (con un token la blocca già il middleware).
  app.post("/api/customer-invoices/:id/issue", async (req: any, res) => {
    const scope = await scopeOf(req, res);
    if (!scope) return;
    if (req.apiToken) return res.status(403).json({ error: "L'emissione richiede la conferma dell'utente" });
    if (!UUID.test(req.params.id)) return res.status(404).json({ error: "Fattura non trovata" });
    try {
      send(res, await store.issue(scope, req.params.id, req.body), (inv) => presentInvoice(inv, today()));
    } catch (error) {
      fail500(res, "emissione", error);
    }
  });

  app.post("/api/customer-invoices/:id/cancel", async (req: any, res) => {
    const scope = await scopeOf(req, res);
    if (!scope) return;
    if (!UUID.test(req.params.id)) return res.status(404).json({ error: "Fattura non trovata" });
    try {
      send(res, await store.cancel(scope, req.params.id), (inv) => presentInvoice(inv, today()));
    } catch (error) {
      fail500(res, "annullamento", error);
    }
  });

  app.post("/api/customer-invoices/:id/payments", async (req: any, res) => {
    const scope = await scopeOf(req, res);
    if (!scope) return;
    if (!UUID.test(req.params.id)) return res.status(404).json({ error: "Fattura non trovata" });
    try {
      send(
        res,
        await store.addPayment(scope, req.params.id, req.body, today()),
        ({ invoice, payment }) => ({ payment, invoice: presentInvoice(invoice, today()) }),
        201,
      );
    } catch (error) {
      fail500(res, "incasso", error);
    }
  });

  app.delete("/api/customer-invoices/:id/payments/:paymentId", async (req: any, res) => {
    const scope = await scopeOf(req, res);
    if (!scope) return;
    if (!UUID.test(req.params.id) || !UUID.test(req.params.paymentId)) return res.status(404).json({ error: "Incasso non trovato" });
    try {
      send(res, await store.deletePayment(scope, req.params.id, req.params.paymentId), (inv) => presentInvoice(inv, today()));
    } catch (error) {
      fail500(res, "eliminazione dell'incasso", error);
    }
  });
}
