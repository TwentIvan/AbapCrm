// Route della voce 413: approvazione delle ore (singole o per timesheet) e tasso di fatturabilità.
// Tutto nel perimetro utente + organizzazione della richiesta (X-Organization-Id): ore di un'altra organizzazione → 404.

import type { Express, Response } from "express";
import type { Timesheet } from "@shared/schema";
import { ORGANIZATION_REQUIRED_MESSAGE, readOrganizationId } from "./organization-context";
import {
  decideApproval,
  parseApprovalRequest,
  parseNote,
  parseTimesheetApproval,
  summarizeBillability,
  type ApprovalAction,
  type ApprovalEntry,
  type ApprovalUpdate,
  type BillabilityEntry,
  type Result,
} from "./time-billing";

export interface TimeScope { userId: string; organizationId: string }

export type BillabilityRow = BillabilityEntry & { projectId: string | null; projectName: string | null };

export interface TimesheetApprovalPatch {
  status: "draft" | "approved";
  approvedAt: Date | null;
  approvedByName: string | null;
  approvedByUserId: string | null;
  approvalNote: string | null;
}

export interface TimeApprovalStore {
  /** Ore dell'utente tra quelle indicate, con l'organizzazione di ciascuna (per distinguere il fuori perimetro). */
  getEntries(userId: string, ids: string[]): Promise<Array<ApprovalEntry & { organizationId: string }>>;
  /**
   * Applica i cambi di stato (solo a ore ancora non ordinate e ancora nello stato di partenza `fromStatus`) e, se
   * indicato, aggiorna il timesheet se è ancora nello stato `expectedStatus`, tutto in una transazione.
   * `undefined` se il timesheet non è più dell'utente; ApprovalConflictError (e nessuna modifica) se un'ora o il
   * timesheet sono cambiati dopo la lettura.
   */
  commitApproval(
    scope: TimeScope,
    updates: ApprovalUpdate[],
    timesheet?: { id: string; expectedStatus: string; patch: TimesheetApprovalPatch },
  ): Promise<Timesheet | null | undefined>;
  /** Timesheet dell'utente nell'organizzazione della richiesta. */
  getTimesheet(scope: TimeScope, id: string): Promise<Timesheet | undefined>;
  /** Ore chiuse dell'utente nell'organizzazione, filtrate per data (YYYY-MM-DD, estremi inclusi) e progetto. */
  listForBillability(scope: TimeScope, filters: { from?: string; to?: string; projectId?: string }): Promise<BillabilityRow[]>;
}

/** Ore o timesheet cambiati da un'altra richiesta tra la lettura e la scrittura: la route risponde 409. */
export class ApprovalConflictError extends Error {
  constructor(readonly timeEntryIds: string[], readonly timesheetChanged = false) {
    super("Ore o timesheet cambiati nel frattempo");
    this.name = "ApprovalConflictError";
  }
}

const conflictBody = (error: ApprovalConflictError) => ({
  error: "Le ore o il timesheet sono cambiati nel frattempo: ricarica e riprova",
  changedTimeEntryIds: error.timeEntryIds,
  timesheetChanged: error.timesheetChanged,
});

export interface TimeApprovalRouteOptions {
  now?: () => Date;
  isOrganizationMember(userId: string, organizationId: string): Promise<boolean>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function registerTimeApprovalRoutes(app: Express, store: TimeApprovalStore, opts: TimeApprovalRouteOptions): void {
  const now = () => (opts.now ? opts.now() : new Date());
  const fail500 = (res: Response, what: string, error: unknown) => {
    console.error(`[time-approval] ${what}:`, error instanceof Error ? error.message : error);
    res.status(500).json({ error: "Errore interno sull'approvazione delle ore" });
  };

  async function scopeOf(req: any, res: Response): Promise<TimeScope | null> {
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

  /** Ore nel perimetro: 404 con l'elenco se alcune mancano o sono di un'altra organizzazione (se `strict`). */
  async function entriesInScope(scope: TimeScope, ids: string[], strict: boolean): Promise<Result<ApprovalEntry[]>> {
    const rows = await store.getEntries(scope.userId, ids);
    const byId = new Map(rows.map((r) => [r.id, r]));
    const outside = ids.filter((id) => {
      const row = byId.get(id);
      return row ? row.organizationId !== scope.organizationId : strict;
    });
    if (outside.length) {
      return { ok: false, status: 404, body: { error: "Ore non trovate nell'organizzazione", missingTimeEntryIds: outside } };
    }
    return { ok: true, value: rows.filter((r) => r.organizationId === scope.organizationId) };
  }

  // Cambio di stato di approvazione di singole ore (anche per chi registra l'approvazione fuori dal sistema).
  app.post("/api/time-entries/approval", async (req: any, res) => {
    const scope = await scopeOf(req, res);
    if (!scope) return;
    const parsed = parseApprovalRequest(req.body);
    if (!parsed.ok) return res.status(parsed.status).json(parsed.body);
    try {
      const entries = await entriesInScope(scope, parsed.value.timeEntryIds, true);
      if (!entries.ok) return res.status(entries.status).json(entries.body);
      const decision = decideApproval(entries.value, parsed.value.action, now());
      if (!decision.ok) return res.status(decision.status).json(decision.body);
      await store.commitApproval(scope, decision.value);
      res.json({ action: parsed.value.action, updated: decision.value });
    } catch (error) {
      if (error instanceof ApprovalConflictError) return res.status(409).json(conflictBody(error));
      fail500(res, "approvazione delle ore", error);
    }
  });

  // Tasso di fatturabilità e consuntivo delle ore dell'utente nell'organizzazione, in totale e per progetto.
  app.get("/api/time-entries/billability", async (req: any, res) => {
    const scope = await scopeOf(req, res);
    if (!scope) return;
    const filters: { from?: string; to?: string; projectId?: string } = {};
    for (const key of ["from", "to"] as const) {
      const value = req.query[key];
      if (value === undefined || value === "") continue;
      if (typeof value !== "string" || !ISO_DATE.test(value) || Number.isNaN(new Date(value).getTime())) {
        return res.status(400).json({ error: `${key} non valida (YYYY-MM-DD)` });
      }
      filters[key] = value;
    }
    if (filters.from && filters.to && filters.from > filters.to) return res.status(400).json({ error: "from successiva a to" });
    const projectId = req.query.projectId;
    if (projectId !== undefined && projectId !== "") {
      if (typeof projectId !== "string" || !UUID.test(projectId)) return res.status(400).json({ error: "projectId non valido" });
      filters.projectId = projectId;
    }
    try {
      const rows = await store.listForBillability(scope, filters);
      const projects = new Map<string, { projectId: string | null; projectName: string | null; rows: BillabilityRow[] }>();
      for (const row of rows) {
        const key = row.projectId ?? "";
        const group = projects.get(key) ?? { projectId: row.projectId, projectName: row.projectName, rows: [] };
        group.rows.push(row);
        projects.set(key, group);
      }
      res.json({
        ...filters,
        summary: summarizeBillability(rows),
        byProject: Array.from(projects.values())
          .map((g) => ({ projectId: g.projectId, projectName: g.projectName, ...summarizeBillability(g.rows) }))
          .sort((a, b) => b.totalMinutes - a.totalMinutes),
      });
    } catch (error) {
      fail500(res, "tasso di fatturabilità", error);
    }
  });

  // Approvazione del cliente su un timesheet: le ore passano tutte insieme, il timesheet ne conserva la traccia.
  async function timesheetAction(req: any, res: Response, action: Exclude<ApprovalAction, "submit">) {
    const scope = await scopeOf(req, res);
    if (!scope) return;
    if (!UUID.test(req.params.id)) return res.status(404).json({ error: "Timesheet non trovato" });
    try {
      const timesheet = await store.getTimesheet(scope, req.params.id);
      if (!timesheet) return res.status(404).json({ error: "Timesheet non trovato" });

      let patch: TimesheetApprovalPatch;
      if (action === "approve") {
        if (timesheet.status === "approved") return res.status(409).json({ error: "Il timesheet è già approvato" });
        if (timesheet.status === "invoiced") return res.status(409).json({ error: "Il timesheet è già fatturato" });
        const input = parseTimesheetApproval(req.body, now());
        if (!input.ok) return res.status(input.status).json(input.body);
        patch = {
          status: "approved",
          approvedAt: input.value.approvedAt,
          approvedByName: input.value.approvedByName,
          approvedByUserId: scope.userId,
          approvalNote: input.value.note,
        };
      } else {
        if (action === "reject" && timesheet.status === "approved") {
          return res.status(409).json({ error: "Il timesheet è approvato: riaprilo prima di rifiutarlo" });
        }
        if (action === "reopen" && timesheet.status !== "approved") {
          return res.status(409).json({ error: "Si riapre solo un timesheet approvato" });
        }
        const note = parseNote(req.body?.note);
        if (note === false) return res.status(400).json({ error: "Nota non valida (max 2000 caratteri)" });
        patch = { status: "draft", approvedAt: null, approvedByName: null, approvedByUserId: null, approvalNote: note };
      }

      const ids = Array.from(new Set((timesheet.timeEntryIds ?? []).filter((id) => UUID.test(id))));
      // Le ore eliminate dopo la creazione del timesheet si ignorano; quelle di un'altra organizzazione no.
      const entries = ids.length ? await entriesInScope(scope, ids, false) : ({ ok: true, value: [] } as const);
      if (!entries.ok) return res.status(entries.status).json(entries.body);
      if (action === "approve" && !entries.value.length) {
        return res.status(422).json({ error: "Il timesheet non contiene ore da approvare" });
      }
      const decision = decideApproval(entries.value, action, patch.approvedAt ?? now());
      if (!decision.ok) return res.status(decision.status).json(decision.body);
      const saved = await store.commitApproval(scope, decision.value, { id: timesheet.id, expectedStatus: timesheet.status, patch });
      if (!saved) return res.status(404).json({ error: "Timesheet non trovato" });
      res.json({ timesheet: saved, updated: decision.value });
    } catch (error) {
      if (error instanceof ApprovalConflictError) return res.status(409).json(conflictBody(error));
      fail500(res, `timesheet (${action})`, error);
    }
  }

  app.post("/api/timesheets/:id/approve", (req, res) => timesheetAction(req, res, "approve"));
  app.post("/api/timesheets/:id/reject", (req, res) => timesheetAction(req, res, "reject"));
  app.post("/api/timesheets/:id/reopen", (req, res) => timesheetAction(req, res, "reopen"));
}
