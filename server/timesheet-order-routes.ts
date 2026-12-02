// Route dell'ordine di vendita dalle ore (voce 411): POST /api/sales-orders/from-timesheet.
// Tariffa dall'accordo tariffario valido per ogni ora, righe per progetto, tipo di lavoro e accordo, IVA del partner
// o dell'organizzazione, nessuna ora in due ordini.
// 400 input non valido o senza organizzazione, 404 partner o ore fuori perimetro, 409 ore già ordinate o non
// approvate, 422 tariffa non risolvibile. Un eventuale hourlyRate nel corpo è ignorato: il prezzo viene solo dagli
// accordi. La risposta 201 riporta le ore non fatturabili escluse (excludedTimeEntryIds) per il messaggio del client.
// Il database è dietro le dipendenze, così la route si prova senza.

import type { Express } from "express";
import { ORGANIZATION_REQUIRED_MESSAGE, readOrganizationId } from "./organization-context";
import { planTimesheetOrder, TimeEntriesAlreadyOrderedError, type TimesheetOrderDeps, type TimesheetOrderPlan } from "./timesheet-order";

export interface TimesheetOrderScope { userId: string; organizationId: string }

export interface TimesheetOrderRouteDeps {
  /** Letture per il piano dell'ordine, nel perimetro utente + organizzazione della richiesta. */
  planDeps(scope: TimesheetOrderScope): TimesheetOrderDeps;
  /** Scrive ordine e righe e collega le ore; TimeEntriesAlreadyOrderedError se nel frattempo sono state ordinate. */
  createOrder(plan: TimesheetOrderPlan, scope: TimesheetOrderScope): Promise<{ order: object; items: unknown[] }>;
}

export function registerTimesheetOrderRoutes(app: Express, deps: TimesheetOrderRouteDeps): void {
  app.post("/api/sales-orders/from-timesheet", async (req: any, res) => {
    if (!req.isAuthenticated?.() || !req.user) return res.sendStatus(401);
    const organizationId = readOrganizationId(req);
    if (!organizationId) return res.status(400).json({ error: ORGANIZATION_REQUIRED_MESSAGE, code: "organization_required" });
    const scope: TimesheetOrderScope = { userId: req.user.id, organizationId };
    try {
      const result = await planTimesheetOrder(req.body ?? {}, deps.planDeps(scope));
      if (!result.ok) return res.status(result.status).json(result.body);

      const { order, items } = await deps.createOrder(result.plan, scope);
      res.status(201).json({
        ...order,
        items,
        vatRate: result.plan.vatRate,
        // Punto 17 della revisione t36: il client mostra quante ore non fatturabili sono rimaste fuori.
        excludedTimeEntryIds: result.plan.excludedTimeEntryIds,
      });
    } catch (error) {
      if (error instanceof TimeEntriesAlreadyOrderedError) {
        return res.status(409).json({
          error: "Alcune ore sono già in un ordine",
          alreadyOrdered: error.timeEntryIds.map((timeEntryId) => ({ timeEntryId, salesOrderItemId: null, salesOrderId: null })),
        });
      }
      console.error("Sales order conversion error:", error);
      res.status(500).json({ error: "Impossibile creare l'ordine dalle ore" });
    }
  });
}
