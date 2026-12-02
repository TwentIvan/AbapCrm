import { describe, it, expect, vi } from "vitest";
import {
  planTimesheetOrder,
  matchRateAgreement,
  isAgreementValidAt,
  romeDay,
  resolveVatRate,
  sortByPriority,
  type RateAgreementLike,
  type TimeEntryLike,
  type TimesheetOrderDeps,
  type AlreadyOrdered,
} from "./timesheet-order";

const PARTNER = "11111111-1111-4111-8111-111111111111";
const USER = "22222222-2222-4222-8222-222222222222";
const P1 = "33333333-3333-4333-8333-333333333333";
const P2 = "44444444-4444-4444-8444-444444444444";
const T1 = "55555555-5555-4555-8555-555555555551"; // P1, development
const T2 = "55555555-5555-4555-8555-555555555552"; // P1, development
const T3 = "55555555-5555-4555-8555-555555555553"; // P1, analysis
const T4 = "55555555-5555-4555-8555-555555555554"; // P2, development
const HR = "66666666-6666-4666-8666-666666666666";
const E = (n: number) => `77777777-7777-4777-8777-${String(n).padStart(12, "0")}`;

const entry = (n: number, over: Partial<TimeEntryLike> = {}): TimeEntryLike => ({
  id: E(n),
  userId: USER,
  taskId: T1,
  startTime: new Date(`2026-11-${String(n).padStart(2, "0")}T09:00:00Z`),
  duration: 60,
  isRunning: false,
  salesOrderItemId: null,
  isBillable: true,
  approvalStatus: "approved",
  billRate: null,
  billRateCurrency: null,
  rateAgreementId: null,
  ratePartnerId: null,
  ...over,
});

const agreement = (id: string, rate: string, values: Record<string, string>, over: Partial<RateAgreementLike> = {}): RateAgreementLike => ({
  id,
  name: `Accordo ${id}`,
  groupingFields: Object.keys(values),
  groupingValues: JSON.stringify(values),
  hourlyRate: rate,
  currency: "EUR",
  priority: 1,
  isActive: true,
  validFrom: new Date("2026-01-01T00:00:00Z"),
  validTo: null,
  ...over,
});

function deps(over: Partial<TimesheetOrderDeps> & { entries?: TimeEntryLike[]; agreements?: RateAgreementLike[] } = {}): TimesheetOrderDeps {
  const entries = over.entries ?? [entry(1)];
  return {
    getPartner: async (id) => (id === PARTNER ? { id, vatRate: null } : undefined),
    getOrganizationVatRate: async () => "22.00",
    getTimeEntries: async (ids) => entries.filter((e) => ids.includes(e.id)),
    getTasks: async (ids) =>
      [
        { id: T1, title: "Interfaccia ordini", projectId: P1, taskType: "development" },
        { id: T2, title: "Report vendite", projectId: P1, taskType: "development" },
        { id: T3, title: "Analisi requisiti", projectId: P1, taskType: "analysis" },
        { id: T4, title: "Migrazione", projectId: P2, taskType: "development" },
      ].filter((t) => ids.includes(t.id)),
    getProjects: async (ids) => [{ id: P1, name: "Alfa" }, { id: P2, name: "Beta" }].filter((p) => ids.includes(p.id)),
    getHumanResourceId: async () => undefined,
    getRateAgreements: async () => over.agreements ?? [agreement("a-partner", "80", { partnerId: PARTNER })],
    findOrderedInItems: async () => [],
    ...over,
  };
}

describe("matchRateAgreement (regola di /api/rate-agreements/resolve)", () => {
  const generic = agreement("generic", "70", { partnerId: PARTNER });
  const specific = agreement("specific", "95", { partnerId: PARTNER, projectId: P1 });

  it("vince l'accordo con più campi coincidenti", () => {
    expect(matchRateAgreement([generic, specific], { partnerId: PARTNER, projectId: P1 })?.id).toBe("specific");
    expect(matchRateAgreement([generic, specific], { partnerId: PARTNER, projectId: P2 })?.id).toBe("generic");
  });

  it("un campo dell'accordo diverso dal contesto lo esclude", () => {
    expect(matchRateAgreement([specific], { partnerId: PARTNER, projectId: P2 })).toBeUndefined();
  });

  it("a parità di campi vale l'ordine per priorità", () => {
    const low = agreement("low", "60", { partnerId: PARTNER }, { priority: 1 });
    const high = agreement("high", "90", { partnerId: PARTNER }, { priority: 5 });
    expect(matchRateAgreement(sortByPriority([low, high]), { partnerId: PARTNER })?.id).toBe("high");
  });

  it("ignora gli accordi con groupingValues non leggibili", () => {
    const broken = { ...generic, id: "broken", groupingValues: "{" };
    expect(matchRateAgreement([broken, generic], { partnerId: PARTNER })?.id).toBe("generic");
  });
});

describe("isAgreementValidAt", () => {
  const a = agreement("a", "80", { partnerId: PARTNER }, {
    validFrom: new Date("2026-06-01T00:00:00Z"),
    validTo: new Date("2026-06-30T00:00:00Z"), // come lo salva il modulo: la data scelta a mezzanotte UTC
  });
  it("considera attivazione e periodo di validità alla data dell'ora", () => {
    expect(isAgreementValidAt(a, new Date("2026-06-15T10:00:00Z"))).toBe(true);
    expect(isAgreementValidAt(a, new Date("2026-05-31T10:00:00Z"))).toBe(false);
    expect(isAgreementValidAt(a, new Date("2026-07-01T10:00:00Z"))).toBe(false);
    expect(isAgreementValidAt({ ...a, isActive: false }, new Date("2026-06-15T10:00:00Z"))).toBe(false);
  });

  it("confronta i giorni di calendario a Roma con validTo incluso (punto 5 t36)", () => {
    // validTo salvato alla mezzanotte del 30 giugno (ora di Roma, UTC+2): vale tutto il 30 giugno.
    const june = agreement("j", "80", { partnerId: PARTNER }, {
      validFrom: new Date("2026-06-01T15:00:00+02:00"),
      validTo: new Date("2026-06-30T00:00:00+02:00"),
    });
    expect(isAgreementValidAt(june, new Date("2026-06-30T10:00:00+02:00"))).toBe(true);
    expect(isAgreementValidAt(june, new Date("2026-06-30T23:59:00+02:00"))).toBe(true); // 21:59 UTC
    expect(isAgreementValidAt(june, new Date("2026-07-01T00:30:00+02:00"))).toBe(false); // 22:30 UTC del 30
    // validFrom a metà giornata: vale anche per le ore della mattina dello stesso giorno.
    expect(isAgreementValidAt(june, new Date("2026-06-01T09:00:00+02:00"))).toBe(true);
    expect(isAgreementValidAt(june, new Date("2026-05-31T23:30:00+02:00"))).toBe(false);
    // Inverno (UTC+1): l'ora delle 00:30 del 1° gennaio a Roma è il 31 dicembre in UTC.
    const year = agreement("y", "80", { partnerId: PARTNER }, {
      validFrom: new Date("2026-01-01T00:00:00+01:00"),
      validTo: new Date("2026-12-31T00:00:00+01:00"),
    });
    expect(isAgreementValidAt(year, new Date("2026-01-01T00:30:00+01:00"))).toBe(true);
    expect(isAgreementValidAt(year, new Date("2025-12-31T23:30:00+01:00"))).toBe(false);
    expect(isAgreementValidAt(year, new Date("2026-12-31T23:30:00+01:00"))).toBe(true);
    expect(isAgreementValidAt(year, new Date("2027-01-01T00:10:00+01:00"))).toBe(false);
  });

  it("romeDay restituisce il giorno di calendario nel fuso di Roma", () => {
    expect(romeDay(new Date("2026-06-30T22:30:00Z"))).toBe("2026-07-01");
    expect(romeDay(new Date("2026-12-31T22:59:00Z"))).toBe("2026-12-31");
    expect(romeDay("2026-12-31T23:00:00Z")).toBe("2027-01-01");
  });
});

describe("resolveVatRate", () => {
  it("usa l'aliquota del partner se c'è, altrimenti quella dell'organizzazione", () => {
    expect(resolveVatRate(null, "22.00")).toBe(22);
    expect(resolveVatRate("0.00", "22.00")).toBe(0);
    expect(resolveVatRate("10", "22.00")).toBe(10);
    expect(resolveVatRate(undefined, "4.00")).toBe(4);
    expect(resolveVatRate(null, null)).toBe(22);
  });
});

describe("planTimesheetOrder", () => {
  it("400 senza ore, con id non validi o partner non valido", async () => {
    expect((await planTimesheetOrder({ timeEntryIds: [], partnerId: PARTNER }, deps())).ok).toBe(false);
    const bad = await planTimesheetOrder({ timeEntryIds: ["x"], partnerId: PARTNER }, deps());
    expect(bad).toMatchObject({ ok: false, status: 400, body: { invalidTimeEntryIds: ["x"] } });
    expect(await planTimesheetOrder({ timeEntryIds: [E(1)] }, deps())).toMatchObject({ ok: false, status: 400 });
  });

  it("404 se il partner non è dell'organizzazione, prima di leggere le ore", async () => {
    const getTimeEntries = vi.fn(async () => []);
    const r = await planTimesheetOrder(
      { timeEntryIds: [E(1)], partnerId: "99999999-9999-4999-8999-999999999999" },
      deps({ getTimeEntries }),
    );
    expect(r).toMatchObject({ ok: false, status: 404 });
    expect(getTimeEntries).not.toHaveBeenCalled();
  });

  it("404 con l'elenco delle ore fuori perimetro", async () => {
    const r = await planTimesheetOrder({ timeEntryIds: [E(1), E(2)], partnerId: PARTNER }, deps());
    expect(r).toMatchObject({ ok: false, status: 404, body: { missingTimeEntryIds: [E(2)] } });
  });

  it("400 per ore in corso o senza durata", async () => {
    const r = await planTimesheetOrder(
      { timeEntryIds: [E(1), E(2)], partnerId: PARTNER },
      deps({ entries: [entry(1, { isRunning: true }), entry(2, { duration: null })] }),
    );
    expect(r).toMatchObject({ ok: false, status: 400, body: { timeEntryIds: [E(1), E(2)] } });
  });

  it("409 con l'elenco delle ore già ordinate (collegamento sull'ora o righe precedenti)", async () => {
    const legacy: AlreadyOrdered = { timeEntryId: E(2), salesOrderItemId: "item-old", salesOrderId: "order-old" };
    const r = await planTimesheetOrder(
      { timeEntryIds: [E(1), E(2), E(3)], partnerId: PARTNER },
      deps({
        entries: [entry(1, { salesOrderItemId: "item-new" }), entry(2), entry(3)],
        findOrderedInItems: async () => [legacy],
      }),
    );
    expect(r).toMatchObject({
      ok: false,
      status: 409,
      body: {
        alreadyOrdered: [
          { timeEntryId: E(1), salesOrderItemId: "item-new", salesOrderId: null },
          legacy,
        ],
      },
    });
  });

  it("422 senza accordo tariffario risolvibile, invece della tariffa fissa di 50 €/h", async () => {
    const r = await planTimesheetOrder(
      { timeEntryIds: [E(1)], partnerId: PARTNER, hourlyRate: "50" } as any,
      deps({ agreements: [agreement("other", "80", { partnerId: "88888888-8888-4888-8888-888888888888" })] }),
    );
    expect(r).toMatchObject({ ok: false, status: 422, body: { unresolved: [{ timeEntryId: E(1), projectId: P1, taskType: "development" }] } });
  });

  it("422 se l'accordo non è valido alla data dell'ora", async () => {
    const r = await planTimesheetOrder(
      { timeEntryIds: [E(1)], partnerId: PARTNER },
      deps({ agreements: [agreement("future", "80", { partnerId: PARTNER }, { validFrom: new Date("2026-12-01T00:00:00Z") })] }),
    );
    expect(r).toMatchObject({ ok: false, status: 422 });
  });

  it("422 se le ore ricadono in accordi con valute diverse", async () => {
    const r = await planTimesheetOrder(
      { timeEntryIds: [E(1), E(2)], partnerId: PARTNER },
      deps({
        entries: [entry(1, { taskId: T1 }), entry(2, { taskId: T4 })],
        agreements: [
          agreement("eur", "80", { partnerId: PARTNER, projectId: P1 }),
          agreement("chf", "90", { partnerId: PARTNER, projectId: P2 }, { currency: "CHF" }),
        ],
      }),
    );
    expect(r).toMatchObject({ ok: false, status: 422, body: { currencies: ["EUR", "CHF"] } });
  });

  it("raggruppa per progetto e tipo di lavoro con la tariffa risolta per ogni ora", async () => {
    const entries = [
      entry(3, { taskId: T1, duration: 90 }),
      entry(1, { taskId: T2, duration: 30 }),
      entry(2, { taskId: T3, duration: 120 }),
      entry(4, { taskId: T4, duration: 45 }),
    ];
    const r = await planTimesheetOrder(
      { timeEntryIds: entries.map((e) => e.id), partnerId: PARTNER, description: "Novembre" },
      deps({
        entries,
        agreements: [
          agreement("partner", "80", { partnerId: PARTNER }),
          agreement("alfa-analysis", "100", { partnerId: PARTNER, projectId: P1, taskType: "analysis" }),
        ],
      }),
    );
    if (!r.ok) throw new Error(JSON.stringify(r));
    const { plan } = r;
    expect(plan.lines.map((l) => [l.description, l.quantity, l.unitPrice, l.lineTotal, l.timeEntryIds])).toEqual([
      ["Alfa · Analisi (02/11/2026)", "2.00", "100.00", "200.00", [E(2)]],
      ["Alfa · Sviluppo (01/11/2026 – 03/11/2026)", "2.00", "80.00", "160.00", [E(1), E(3)]],
      ["Beta · Sviluppo (04/11/2026)", "0.75", "80.00", "60.00", [E(4)]],
    ]);
    expect(plan.lines.map((l) => l.lineNumber)).toEqual([1, 2, 3]);
    expect(plan.lines[0]).toMatchObject({ projectId: P1, taskId: T3, rateAgreementId: "alfa-analysis" });
    expect(plan.lines[1]).toMatchObject({ projectId: P1, taskId: null, rateAgreementId: "partner" });
    expect(plan).toMatchObject({ description: "Novembre", currency: "EUR", vatRate: 22, subtotal: "420.00", taxes: "92.40", total: "512.40" });
  });

  it("separa nella stessa riga di progetto/tipo le ore con tariffe diverse (es. per risorsa)", async () => {
    const entries = [entry(1, { userId: USER }), entry(2, { userId: "other-user" })];
    const r = await planTimesheetOrder(
      { timeEntryIds: entries.map((e) => e.id), partnerId: PARTNER },
      deps({
        entries,
        getHumanResourceId: async (userId) => (userId === USER ? HR : undefined),
        agreements: [
          agreement("partner", "80", { partnerId: PARTNER }),
          agreement("senior", "120", { partnerId: PARTNER, humanResourceId: HR }),
        ],
      }),
    );
    if (!r.ok) throw new Error(JSON.stringify(r));
    expect(r.plan.lines.map((l) => [l.unitPrice, l.humanResourceId, l.timeEntryIds])).toEqual([
      ["120.00", HR, [E(1)]],
      ["80.00", null, [E(2)]],
    ]);
  });

  it("applica l'aliquota del partner al posto di quella dell'organizzazione", async () => {
    const r = await planTimesheetOrder(
      { timeEntryIds: [E(1)], partnerId: PARTNER },
      deps({ getPartner: async (id) => ({ id, vatRate: "0.00" }), getOrganizationVatRate: async () => "22.00" }),
    );
    expect(r).toMatchObject({ ok: true, plan: { vatRate: 0, subtotal: "80.00", taxes: "0.00", total: "80.00" } });
  });

  it("usa l'aliquota dell'organizzazione e ignora gli id ripetuti", async () => {
    const r = await planTimesheetOrder(
      { timeEntryIds: [E(1), E(1)], partnerId: PARTNER },
      deps({ getOrganizationVatRate: async () => "10.00" }),
    );
    expect(r).toMatchObject({ ok: true, plan: { vatRate: 10, taxes: "8.00", description: "Servizi a ore" } });
    if (r.ok) expect(r.plan.lines[0].timeEntryIds).toEqual([E(1)]);
  });
});

describe("planTimesheetOrder: ore fatturabili, approvate e tariffa congelata (voce 413)", () => {
  it("esclude senza errore le ore non fatturabili e le riporta", async () => {
    const entries = [entry(1), entry(2, { isBillable: false, approvalStatus: "draft" })];
    const r = await planTimesheetOrder({ timeEntryIds: entries.map((e) => e.id), partnerId: PARTNER }, deps({ entries }));
    if (!r.ok) throw new Error(JSON.stringify(r));
    expect(r.plan.excludedTimeEntryIds).toEqual([E(2)]);
    expect(r.plan.lines.flatMap((l) => l.timeEntryIds)).toEqual([E(1)]);
    expect(r.plan.subtotal).toBe("80.00");
  });

  it("422 se nessuna ora è fatturabile", async () => {
    const entries = [entry(1, { isBillable: false })];
    const r = await planTimesheetOrder({ timeEntryIds: [E(1)], partnerId: PARTNER }, deps({ entries }));
    expect(r).toMatchObject({ ok: false, status: 422, body: { excludedTimeEntryIds: [E(1)] } });
  });

  it("409 con l'elenco se un'ora fatturabile non è approvata", async () => {
    const entries = [entry(1), entry(2, { approvalStatus: "submitted" }), entry(3, { approvalStatus: "rejected" })];
    const r = await planTimesheetOrder({ timeEntryIds: entries.map((e) => e.id), partnerId: PARTNER }, deps({ entries }));
    expect(r).toMatchObject({
      ok: false,
      status: 409,
      body: { notApproved: [{ timeEntryId: E(2), approvalStatus: "submitted" }, { timeEntryId: E(3), approvalStatus: "rejected" }] },
    });
  });

  it("un'ora non fatturabile e non approvata non blocca l'ordine", async () => {
    const entries = [entry(1), entry(2, { isBillable: false, approvalStatus: "draft" })];
    const r = await planTimesheetOrder({ timeEntryIds: entries.map((e) => e.id), partnerId: PARTNER }, deps({ entries }));
    expect(r.ok).toBe(true);
  });

  it("usa la tariffa congelata per lo stesso cliente anche se l'accordo è cambiato", async () => {
    const entries = [
      entry(1, { billRate: "70.00", billRateCurrency: "EUR", rateAgreementId: "a-partner", ratePartnerId: PARTNER }),
      entry(2, { billRate: "75.00", billRateCurrency: "EUR", rateAgreementId: "a-partner", ratePartnerId: PARTNER }),
    ];
    const r = await planTimesheetOrder({ timeEntryIds: entries.map((e) => e.id), partnerId: PARTNER }, deps({ entries }));
    if (!r.ok) throw new Error(JSON.stringify(r));
    // Oggi l'accordo vale 80: le ore restano a 70 e 75, in due righe distinte.
    expect(r.plan.lines.map((l) => [l.unitPrice, l.timeEntryIds, l.rateAgreementId])).toEqual([
      ["75.00", [E(2)], "a-partner"],
      ["70.00", [E(1)], "a-partner"],
    ]);
    expect(r.plan.lines[0].notes).toContain("congelata");
    expect(r.plan.subtotal).toBe("145.00");
  });

  it("tariffa congelata per un altro cliente: si risolve dall'accordo del cliente dell'ordine", async () => {
    const entries = [entry(1, { billRate: "50.00", billRateCurrency: "EUR", rateAgreementId: "x", ratePartnerId: "other-partner" })];
    const r = await planTimesheetOrder({ timeEntryIds: [E(1)], partnerId: PARTNER }, deps({ entries }));
    expect(r).toMatchObject({ ok: true, plan: { subtotal: "80.00", lines: [{ unitPrice: "80.00", rateAgreementId: "a-partner" }] } });
  });

  it("tariffa congelata di un accordo eliminato: resta valida, senza accordo collegato", async () => {
    const entries = [entry(1, { billRate: "65.00", billRateCurrency: "EUR", rateAgreementId: null, ratePartnerId: PARTNER })];
    const r = await planTimesheetOrder({ timeEntryIds: [E(1)], partnerId: PARTNER }, deps({ entries, agreements: [] }));
    expect(r).toMatchObject({ ok: true, plan: { lines: [{ unitPrice: "65.00", rateAgreementId: null }] } });
  });

  it("la doppia fatturazione si controlla solo sulle ore fatturabili", async () => {
    const entries = [entry(1), entry(2, { isBillable: false, salesOrderItemId: "old-item" })];
    const r = await planTimesheetOrder({ timeEntryIds: entries.map((e) => e.id), partnerId: PARTNER }, deps({ entries }));
    expect(r.ok).toBe(true);
  });
});
