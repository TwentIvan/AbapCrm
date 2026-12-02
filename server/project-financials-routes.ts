// Route della voce 414: marginalità di progetto in sola lettura, nel perimetro dell'organizzazione della richiesta
// (X-Organization-Id), aperte ai token API. Progetto di un'altra organizzazione → 404.

import type { Express, Response } from "express";
import { ORGANIZATION_REQUIRED_MESSAGE, readOrganizationId } from "./organization-context";
import { computeProjectFinancials, summarizeProjectFinancials, type ProjectFinancialsInput } from "./project-financials";

export interface ProjectFinancialsStore {
  /**
   * Dati per il calcolo dei progetti dell'organizzazione: del solo progetto indicato (array vuoto se non è
   * dell'organizzazione) o di tutti. Le ore mai congelate arrivano già valorizzate con tariffe e costi attuali.
   */
  load(organizationId: string, projectId: string | undefined, now: Date): Promise<ProjectFinancialsInput[]>;
}

export interface ProjectFinancialsRouteOptions {
  now?: () => Date;
  isOrganizationMember(userId: string, organizationId: string): Promise<boolean>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function registerProjectFinancialsRoutes(app: Express, store: ProjectFinancialsStore, opts: ProjectFinancialsRouteOptions): void {
  const now = () => (opts.now ? opts.now() : new Date());
  const fail500 = (res: Response, what: string, error: unknown) => {
    console.error(`[project-financials] ${what}:`, error instanceof Error ? error.message : error);
    res.status(500).json({ error: "Errore interno nel calcolo della marginalità" });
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
      fail500(res, "verifica dell'organizzazione", error);
      return null;
    }
    if (!member) {
      res.status(404).json({ error: "Organizzazione non trovata" });
      return null;
    }
    return organizationId;
  }

  // Sintesi per l'elenco dei progetti: margine, consumo del budget e avvisi di ogni progetto dell'organizzazione.
  // Registrata prima di /api/projects/:id.
  app.get("/api/projects/batch-financials", async (req: any, res) => {
    const organizationId = await organizationOf(req, res);
    if (!organizationId) return;
    try {
      const inputs = await store.load(organizationId, undefined, now());
      const out: Record<string, ReturnType<typeof summarizeProjectFinancials>> = {};
      for (const input of inputs) out[input.project.id] = summarizeProjectFinancials(computeProjectFinancials(input));
      res.json(out);
    } catch (error) {
      fail500(res, "sintesi dei progetti", error);
    }
  });

  // Economia del progetto: ricavi ordinati e consuntivati, costi interni ed esterni, margine, budget e stima a finire.
  app.get("/api/projects/:id/financials", async (req: any, res) => {
    const organizationId = await organizationOf(req, res);
    if (!organizationId) return;
    if (!UUID.test(req.params.id)) return res.status(404).json({ error: "Progetto non trovato" });
    try {
      const [input] = await store.load(organizationId, req.params.id, now());
      if (!input || input.project.id !== req.params.id) return res.status(404).json({ error: "Progetto non trovato" });
      res.json(computeProjectFinancials(input));
    } catch (error) {
      fail500(res, "economia del progetto", error);
    }
  });
}
