// Route della voce 415: assenze, festività dell'organizzazione, allocazioni previsionali, resource planner e
// «quando posso iniziare». Tutto nel perimetro dell'organizzazione della richiesta (X-Organization-Id): riferimenti
// di altre organizzazioni → 404, input non validi → 400, conflitti (assenze sovrapposte, festività doppie,
// trattative perse) → 409. Il planner è una vista di squadra: filtro per organizzazione, non per utente.

import type { Express, Response } from "express";
import { ORGANIZATION_REQUIRED_MESSAGE, readOrganizationId } from "./organization-context";
import {
  ALLOCATION_STATUSES,
  SCENARIOS,
  addDays,
  computeResourcePlanner,
  findEarliestStart,
  isDayKey,
  isUuid,
  italianNationalHolidays,
  rangesOverlap,
  toDayKey,
  validateAllocation,
  validateHoliday,
  validateTimeOff,
  type AllocationValue,
  type DayKey,
  type Granularity,
  type HolidayValue,
  type PlanningInput,
  type Scenario,
  type TimeOffValue,
} from "./resource-planning";

export type TimeOffRow = TimeOffValue & { id: string; organizationId: string };
export type HolidayRow = HolidayValue & { id: string; organizationId: string };
export type AllocationRow = AllocationValue & { id: string; organizationId: string };

export interface TimeOffFilter {
  humanResourceId?: string;
  from?: DayKey;
  to?: DayKey;
}

export interface AllocationFilter {
  humanResourceId?: string;
  projectId?: string;
  dealId?: string;
  status?: string;
  from?: DayKey;
  to?: DayKey;
}

export interface ResourcePlanningStore {
  /** Risorse attive, disponibilità, assenze, festività, task aperti e allocazioni delle organizzazioni. */
  loadPlanningInput(organizationIds: string[]): Promise<PlanningInput>;
  resourceExists(organizationId: string, id: string): Promise<boolean>;
  projectExists(organizationId: string, id: string): Promise<boolean>;
  findDeal(organizationId: string, id: string): Promise<{ stage: string } | null>;

  listTimeOff(organizationId: string, filter: TimeOffFilter): Promise<TimeOffRow[]>;
  getTimeOff(organizationId: string, id: string): Promise<TimeOffRow | null>;
  createTimeOff(organizationId: string, userId: string, value: TimeOffValue): Promise<TimeOffRow>;
  updateTimeOff(organizationId: string, id: string, value: TimeOffValue): Promise<TimeOffRow | null>;
  deleteTimeOff(organizationId: string, id: string): Promise<boolean>;

  listHolidays(organizationId: string): Promise<HolidayRow[]>;
  getHoliday(organizationId: string, id: string): Promise<HolidayRow | null>;
  createHoliday(organizationId: string, userId: string, value: HolidayValue): Promise<HolidayRow>;
  updateHoliday(organizationId: string, id: string, value: HolidayValue): Promise<HolidayRow | null>;
  deleteHoliday(organizationId: string, id: string): Promise<boolean>;

  listAllocations(organizationId: string, filter: AllocationFilter): Promise<AllocationRow[]>;
  getAllocation(organizationId: string, id: string): Promise<AllocationRow | null>;
  createAllocation(organizationId: string, userId: string, value: AllocationValue): Promise<AllocationRow>;
  updateAllocation(organizationId: string, id: string, value: AllocationValue): Promise<AllocationRow | null>;
  deleteAllocation(organizationId: string, id: string): Promise<boolean>;
}

export interface ResourcePlanningRouteOptions {
  now?: () => Date;
  isOrganizationMember(userId: string, organizationId: string): Promise<boolean>;
  /** Organizzazioni del planner (quella della richiesta, più quelle gestite o tutte da Personal). */
  resolvePlannerOrganizationIds(req: any): Promise<string[]>;
}

const GRANULARITIES: readonly Granularity[] = ["day", "week", "month"];
const MAX_PLANNER_DAYS = 3 * 366;

class HttpError extends Error {
  constructor(readonly status: number, message: string, readonly extra: Record<string, unknown> = {}) {
    super(message);
  }
}

const isUniqueViolation = (error: unknown) => (error as { code?: string } | null)?.code === "23505";

function queryString(v: unknown): string | undefined {
  return typeof v === "string" && v.trim() ? v.trim() : undefined;
}

function queryDay(v: unknown, name: string): DayKey | undefined {
  const s = queryString(v);
  if (s === undefined) return undefined;
  if (!isDayKey(s)) throw new HttpError(400, `${name} non valida (YYYY-MM-DD)`);
  return s;
}

function queryScenario(v: unknown): Scenario {
  const s = queryString(v) ?? "weighted";
  if (!SCENARIOS.includes(s as Scenario)) throw new HttpError(400, `Scenario non valido (${SCENARIOS.join(", ")})`);
  return s as Scenario;
}

export function registerResourcePlanningRoutes(app: Express, store: ResourcePlanningStore, opts: ResourcePlanningRouteOptions): void {
  const now = () => (opts.now ? opts.now() : new Date());

  const fail = (res: Response, what: string, error: unknown) => {
    if (error instanceof HttpError) return res.status(error.status).json({ error: error.message, ...error.extra });
    const status = (error as { status?: number } | null)?.status;
    if (status === 400) return res.status(400).json({ error: (error as Error).message, code: (error as any).code });
    console.error(`[resource-planning] ${what}:`, error instanceof Error ? error.message : error);
    return res.status(500).json({ error: "Errore interno della pianificazione delle risorse" });
  };

  async function organizationOf(req: any, res: Response): Promise<string | null> {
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
      fail(res, "verifica dell'organizzazione", error);
      return null;
    }
    if (!member) {
      res.status(404).json({ error: "Organizzazione non trovata" });
      return null;
    }
    return organizationId;
  }

  async function plannerOrganizations(req: any, res: Response): Promise<string[] | null> {
    if (!req.isAuthenticated?.() || !req.user) {
      res.sendStatus(401);
      return null;
    }
    try {
      return await opts.resolvePlannerOrganizationIds(req);
    } catch (error) {
      fail(res, "organizzazioni del planner", error);
      return null;
    }
  }

  const notFound = (id: string | undefined): id is string => !id || !isUuid(id);

  // ---------------------------------------------------------------------------------------------------------
  // Resource planner (vista di squadra) e «quando posso iniziare»

  app.get("/api/resource-planner", async (req: any, res) => {
    const organizationIds = await plannerOrganizations(req, res);
    if (!organizationIds) return;
    try {
      const start = queryDay(req.query.startDate, "startDate");
      const end = queryDay(req.query.endDate, "endDate");
      if (!start || !end) throw new HttpError(400, "startDate and endDate are required");
      if (end <= start) throw new HttpError(400, "endDate deve seguire startDate");
      if (end > addDays(start, MAX_PLANNER_DAYS)) throw new HttpError(400, "Intervallo troppo ampio (massimo tre anni)");
      const granularity = (queryString(req.query.granularity) ?? "week") as Granularity;
      if (!GRANULARITIES.includes(granularity)) throw new HttpError(400, "granularity non valida (day, week, month)");
      const scenario = queryScenario(req.query.scenario);
      const input = await store.loadPlanningInput(organizationIds);
      res.json(computeResourcePlanner(input, { start, end, granularity, scenario }));
    } catch (error) {
      fail(res, "resource planner", error);
    }
  });

  app.get("/api/resource-planner/earliest-start", async (req: any, res) => {
    const organizationIds = await plannerOrganizations(req, res);
    if (!organizationIds) return;
    try {
      const hoursPerWeek = Number(req.query.hoursPerWeek);
      if (!Number.isFinite(hoursPerWeek) || hoursPerWeek <= 0 || hoursPerWeek > 168) {
        throw new HttpError(400, "hoursPerWeek obbligatorio (ore settimanali, tra 0 e 168)");
      }
      const weeks = Number(req.query.weeks ?? 1);
      if (!Number.isInteger(weeks) || weeks < 1 || weeks > 52) throw new HttpError(400, "weeks tra 1 e 52");
      const from = queryDay(req.query.from, "from") ?? toDayKey(now())!;
      const role = queryString(req.query.role) ?? null;
      const resourceId = queryString(req.query.resourceId);
      if (resourceId !== undefined && !isUuid(resourceId)) throw new HttpError(404, "Risorsa non trovata");
      const scenario = queryScenario(req.query.scenario);
      const input = await store.loadPlanningInput(organizationIds);
      if (resourceId && !input.resources.some((r) => r.id === resourceId)) throw new HttpError(404, "Risorsa non trovata");
      res.json(findEarliestStart(input, { from, hoursPerWeek, weeks, scenario, role, resourceIds: resourceId ? [resourceId] : null }));
    } catch (error) {
      fail(res, "prima data disponibile", error);
    }
  });

  // ---------------------------------------------------------------------------------------------------------
  // Assenze

  async function checkTimeOff(organizationId: string, value: TimeOffValue, excludeId?: string) {
    if (!(await store.resourceExists(organizationId, value.humanResourceId))) throw new HttpError(404, "Risorsa non trovata");
    const existing = await store.listTimeOff(organizationId, { humanResourceId: value.humanResourceId });
    const clash = existing.find((t) => t.id !== excludeId && rangesOverlap(t, value));
    if (clash) throw new HttpError(409, "La risorsa ha già un'assenza in quel periodo", { conflictId: clash.id });
  }

  app.get("/api/resource-time-off", async (req: any, res) => {
    const organizationId = await organizationOf(req, res);
    if (!organizationId) return;
    try {
      const humanResourceId = queryString(req.query.humanResourceId);
      if (humanResourceId !== undefined && !isUuid(humanResourceId)) throw new HttpError(400, "humanResourceId non valido");
      const filter = { humanResourceId, from: queryDay(req.query.from, "from"), to: queryDay(req.query.to, "to") };
      res.json(await store.listTimeOff(organizationId, filter));
    } catch (error) {
      fail(res, "elenco delle assenze", error);
    }
  });

  app.post("/api/resource-time-off", async (req: any, res) => {
    const organizationId = await organizationOf(req, res);
    if (!organizationId) return;
    const v = validateTimeOff(req.body);
    if (!v.ok) return res.status(400).json({ error: v.error });
    try {
      await checkTimeOff(organizationId, v.value);
      res.status(201).json(await store.createTimeOff(organizationId, req.user.id, v.value));
    } catch (error) {
      fail(res, "creazione dell'assenza", error);
    }
  });

  app.put("/api/resource-time-off/:id", async (req: any, res) => {
    const organizationId = await organizationOf(req, res);
    if (!organizationId) return;
    if (notFound(req.params.id)) return res.status(404).json({ error: "Assenza non trovata" });
    try {
      const current = await store.getTimeOff(organizationId, req.params.id);
      if (!current) return res.status(404).json({ error: "Assenza non trovata" });
      const { id: _id, organizationId: _org, ...rest } = current;
      const v = validateTimeOff({ ...rest, ...(req.body ?? {}) });
      if (!v.ok) return res.status(400).json({ error: v.error });
      await checkTimeOff(organizationId, v.value, current.id);
      const updated = await store.updateTimeOff(organizationId, current.id, v.value);
      if (!updated) return res.status(404).json({ error: "Assenza non trovata" });
      res.json(updated);
    } catch (error) {
      fail(res, "modifica dell'assenza", error);
    }
  });

  app.delete("/api/resource-time-off/:id", async (req: any, res) => {
    const organizationId = await organizationOf(req, res);
    if (!organizationId) return;
    if (notFound(req.params.id)) return res.status(404).json({ error: "Assenza non trovata" });
    try {
      if (!(await store.deleteTimeOff(organizationId, req.params.id))) return res.status(404).json({ error: "Assenza non trovata" });
      res.status(204).send();
    } catch (error) {
      fail(res, "eliminazione dell'assenza", error);
    }
  });

  // ---------------------------------------------------------------------------------------------------------
  // Festività dell'organizzazione

  async function checkHoliday(organizationId: string, value: HolidayValue, excludeId?: string) {
    const existing = await store.listHolidays(organizationId);
    const clash = existing.find((h) => h.id !== excludeId && h.date === value.date);
    if (clash) throw new HttpError(409, "Esiste già una festività in quella data", { conflictId: clash.id });
  }

  app.get("/api/organization-holidays", async (req: any, res) => {
    const organizationId = await organizationOf(req, res);
    if (!organizationId) return;
    try {
      const rows = await store.listHolidays(organizationId);
      rows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
      res.json(rows);
    } catch (error) {
      fail(res, "elenco delle festività", error);
    }
  });

  app.post("/api/organization-holidays", async (req: any, res) => {
    const organizationId = await organizationOf(req, res);
    if (!organizationId) return;
    const v = validateHoliday(req.body);
    if (!v.ok) return res.status(400).json({ error: v.error });
    try {
      await checkHoliday(organizationId, v.value);
      res.status(201).json(await store.createHoliday(organizationId, req.user.id, v.value));
    } catch (error) {
      if (isUniqueViolation(error)) return res.status(409).json({ error: "Esiste già una festività in quella data" });
      fail(res, "creazione della festività", error);
    }
  });

  // Festività nazionali italiane dell'anno: aggiunge solo quelle che mancano (le ricorrenti valgono per ogni anno).
  app.post("/api/organization-holidays/national", async (req: any, res) => {
    const organizationId = await organizationOf(req, res);
    if (!organizationId) return;
    const year = Number(req.body?.year);
    if (!Number.isInteger(year) || year < 2000 || year > 2100) return res.status(400).json({ error: "Anno non valido (2000-2100)" });
    try {
      const existing = await store.listHolidays(organizationId);
      const created: HolidayRow[] = [];
      for (const h of italianNationalHolidays(year)) {
        const md = h.date.slice(5);
        const present = existing.some((e) => e.date === h.date || (h.recurring && e.recurring && e.date.slice(5) === md));
        if (present) continue;
        created.push(await store.createHoliday(organizationId, req.user.id, h));
      }
      res.status(201).json({ created, skipped: italianNationalHolidays(year).length - created.length });
    } catch (error) {
      if (isUniqueViolation(error)) return res.status(409).json({ error: "Festività già presenti" });
      fail(res, "festività nazionali", error);
    }
  });

  app.put("/api/organization-holidays/:id", async (req: any, res) => {
    const organizationId = await organizationOf(req, res);
    if (!organizationId) return;
    if (notFound(req.params.id)) return res.status(404).json({ error: "Festività non trovata" });
    try {
      const current = await store.getHoliday(organizationId, req.params.id);
      if (!current) return res.status(404).json({ error: "Festività non trovata" });
      const v = validateHoliday({ date: current.date, name: current.name, recurring: current.recurring, ...(req.body ?? {}) });
      if (!v.ok) return res.status(400).json({ error: v.error });
      await checkHoliday(organizationId, v.value, current.id);
      const updated = await store.updateHoliday(organizationId, current.id, v.value);
      if (!updated) return res.status(404).json({ error: "Festività non trovata" });
      res.json(updated);
    } catch (error) {
      if (isUniqueViolation(error)) return res.status(409).json({ error: "Esiste già una festività in quella data" });
      fail(res, "modifica della festività", error);
    }
  });

  app.delete("/api/organization-holidays/:id", async (req: any, res) => {
    const organizationId = await organizationOf(req, res);
    if (!organizationId) return;
    if (notFound(req.params.id)) return res.status(404).json({ error: "Festività non trovata" });
    try {
      if (!(await store.deleteHoliday(organizationId, req.params.id))) return res.status(404).json({ error: "Festività non trovata" });
      res.status(204).send();
    } catch (error) {
      fail(res, "eliminazione della festività", error);
    }
  });

  // ---------------------------------------------------------------------------------------------------------
  // Allocazioni previsionali

  async function checkAllocation(organizationId: string, value: AllocationValue) {
    if (value.humanResourceId && !(await store.resourceExists(organizationId, value.humanResourceId))) {
      throw new HttpError(404, "Risorsa non trovata");
    }
    if (value.projectId && !(await store.projectExists(organizationId, value.projectId))) throw new HttpError(404, "Progetto non trovato");
    if (value.dealId) {
      const deal = await store.findDeal(organizationId, value.dealId);
      if (!deal) throw new HttpError(404, "Trattativa non trovata");
      if (deal.stage === "lost") throw new HttpError(409, "La trattativa è persa: non si prenotano risorse");
    }
  }

  app.get("/api/resource-allocations", async (req: any, res) => {
    const organizationId = await organizationOf(req, res);
    if (!organizationId) return;
    try {
      const filter: AllocationFilter = {};
      for (const key of ["humanResourceId", "projectId", "dealId"] as const) {
        const v = queryString(req.query[key]);
        if (v !== undefined && !isUuid(v)) throw new HttpError(400, `${key} non valido`);
        filter[key] = v;
      }
      const status = queryString(req.query.status);
      if (status !== undefined && !ALLOCATION_STATUSES.includes(status as any)) throw new HttpError(400, "Stato non valido (tentative o confirmed)");
      filter.status = status;
      filter.from = queryDay(req.query.from, "from");
      filter.to = queryDay(req.query.to, "to");
      res.json(await store.listAllocations(organizationId, filter));
    } catch (error) {
      fail(res, "elenco delle allocazioni", error);
    }
  });

  app.post("/api/resource-allocations", async (req: any, res) => {
    const organizationId = await organizationOf(req, res);
    if (!organizationId) return;
    const v = validateAllocation(req.body);
    if (!v.ok) return res.status(400).json({ error: v.error });
    try {
      await checkAllocation(organizationId, v.value);
      res.status(201).json(await store.createAllocation(organizationId, req.user.id, v.value));
    } catch (error) {
      fail(res, "creazione dell'allocazione", error);
    }
  });

  app.put("/api/resource-allocations/:id", async (req: any, res) => {
    const organizationId = await organizationOf(req, res);
    if (!organizationId) return;
    if (notFound(req.params.id)) return res.status(404).json({ error: "Allocazione non trovata" });
    try {
      const current = await store.getAllocation(organizationId, req.params.id);
      if (!current) return res.status(404).json({ error: "Allocazione non trovata" });
      const { id: _id, organizationId: _org, ...rest } = current;
      const v = validateAllocation({ ...rest, ...(req.body ?? {}) });
      if (!v.ok) return res.status(400).json({ error: v.error });
      await checkAllocation(organizationId, v.value);
      const updated = await store.updateAllocation(organizationId, current.id, v.value);
      if (!updated) return res.status(404).json({ error: "Allocazione non trovata" });
      res.json(updated);
    } catch (error) {
      fail(res, "modifica dell'allocazione", error);
    }
  });

  app.delete("/api/resource-allocations/:id", async (req: any, res) => {
    const organizationId = await organizationOf(req, res);
    if (!organizationId) return;
    if (notFound(req.params.id)) return res.status(404).json({ error: "Allocazione non trovata" });
    try {
      if (!(await store.deleteAllocation(organizationId, req.params.id))) return res.status(404).json({ error: "Allocazione non trovata" });
      res.status(204).send();
    } catch (error) {
      fail(res, "eliminazione dell'allocazione", error);
    }
  });
}
