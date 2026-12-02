import { describe, it, expect } from "vitest";
import {
  computeProjectFinancials,
  remainingWork,
  summarizeProjectFinancials,
  type FinancialHour,
  type ProjectFinancialsInput,
} from "./project-financials";

const hour = (over: Partial<FinancialHour> = {}): FinancialHour => ({
  duration: 60,
  approvalStatus: "approved",
  isRunning: false,
  isBillable: true,
  billRate: "100.00",
  billRateCurrency: "EUR",
  costRate: "40.00",
  ratesFrozen: true,
  ...over,
});

const input = (over: Partial<ProjectFinancialsInput> = {}): ProjectFinancialsInput => ({
  project: { id: "p1", name: "Progetto", budget: "10000.00", progress: 0, isBillable: true },
  tasks: [],
  hours: [],
  orderLines: [],
  invoiceLines: [],
  purchaseOrders: [],
  vendorInvoices: [],
  milestones: [],
  ...over,
});

describe("remainingWork", () => {
  it("override manuale, altrimenti stima × (1 − completamento)", () => {
    expect(remainingWork([
      { estimatedEffort: 10, completionPercentage: 50, effectiveRemainingHours: null },
      { estimatedEffort: 20, completionPercentage: 0, effectiveRemainingHours: 3 },
      { estimatedEffort: null, completionPercentage: 0, effectiveRemainingHours: null },
    ])).toEqual({ estimated: 30, remaining: 8 });
  });
});

describe("computeProjectFinancials", () => {
  it("ricavo e costo dalle ore: fatturabili alla tariffa, tutte al costo", () => {
    const f = computeProjectFinancials(input({
      hours: [hour(), hour({ duration: 30 }), hour({ isBillable: false }), hour({ isRunning: true, duration: null })],
    }));
    expect(f.revenue.hoursValue).toBe("150.00");
    expect(f.revenue.actual).toBe("150.00");
    expect(f.cost.internal).toBe("100.00");
    expect(f.cost.actual).toBe("100.00");
    expect(f.margin).toEqual({ amount: "50.00", percent: 33.3 });
    expect(f.hours).toMatchObject({ total: 2.5, billable: 1.5, unpricedBillable: 0, uncosted: 0 });
  });

  it("ordinato senza bozze e annullati; fatturato non da ore nel consuntivato", () => {
    const f = computeProjectFinancials(input({
      orderLines: [
        { lineTotal: "1000.00", orderStatus: "accepted", currency: "EUR" },
        { lineTotal: "500.00", orderStatus: "draft", currency: "EUR" },
        { lineTotal: "700.00", orderStatus: "cancelled", currency: "EUR" },
        { lineTotal: "200.00", orderStatus: "paid", currency: "EUR" },
      ],
      invoiceLines: [
        { lineTotal: "300.00", invoiceStatus: "issued", currency: "EUR", fromTimesheet: false },
        { lineTotal: "400.00", invoiceStatus: "paid", currency: "EUR", fromTimesheet: true },
        { lineTotal: "900.00", invoiceStatus: "draft", currency: "EUR", fromTimesheet: false },
        { lineTotal: "900.00", invoiceStatus: "cancelled", currency: "EUR", fromTimesheet: false },
      ],
      hours: [hour({ duration: 240 })],
    }));
    expect(f.revenue).toMatchObject({ ordered: "1200.00", orderedDraft: "500.00", invoiced: "700.00", fixedInvoiced: "300.00" });
    // max(4 ore × 100, fatturato 700): le ore fatturate non contano due volte.
    expect(f.revenue.actual).toBe("700.00");
  });

  it("t36 punto 1: ore fatturate con righe da preventivo o libere non contano due volte", () => {
    // 10 ore × 100 = 1000, fatturate con una riga libera (non da timesheet) da 1000.
    const f = computeProjectFinancials(input({
      hours: [hour({ duration: 600 })],
      invoiceLines: [{ lineTotal: "1000.00", invoiceStatus: "issued", currency: "EUR", fromTimesheet: false }],
    }));
    expect(f.revenue).toMatchObject({ hoursValue: "1000.00", fixedInvoiced: "1000.00", invoiced: "1000.00", actual: "1000.00" });
    expect(f.margin.amount).toBe("600.00"); // 1000 − 10 h × 40
  });

  it("t36 punto 1: consuntivato = massimo tra ore valorizzate e fatturato", () => {
    // Ore non ancora tutte fatturate: vale il valore delle ore.
    const partial = computeProjectFinancials(input({
      hours: [hour({ duration: 600 })],
      invoiceLines: [{ lineTotal: "400.00", invoiceStatus: "paid", currency: "EUR", fromTimesheet: false }],
    }));
    expect(partial.revenue).toMatchObject({ actual: "1000.00", actualSource: "hours" });
    // Fatturato oltre le ore (preventivo a corpo, ore da timesheet e libere insieme): vale il fatturato.
    const over = computeProjectFinancials(input({
      hours: [hour({ duration: 300 })],
      invoiceLines: [
        { lineTotal: "300.00", invoiceStatus: "issued", currency: "EUR", fromTimesheet: true },
        { lineTotal: "1200.00", invoiceStatus: "issued", currency: "EUR", fromTimesheet: false },
        { lineTotal: "999.00", invoiceStatus: "draft", currency: "EUR", fromTimesheet: false },
      ],
    }));
    expect(over.revenue).toMatchObject({ hoursValue: "500.00", invoiced: "1500.00", actual: "1500.00", actualSource: "invoiced" });
  });

  it("t36 punto 2: ore rifiutate fuori dal ricavo, approvate e da approvare a parte", () => {
    const f = computeProjectFinancials(input({
      hours: [
        hour({ duration: 120, approvalStatus: "approved" }),
        hour({ duration: 60, approvalStatus: "submitted" }),
        hour({ duration: 30, approvalStatus: "draft" }),
        hour({ duration: 240, approvalStatus: "rejected" }),
        hour({ duration: 60, approvalStatus: "rejected", isBillable: false }),
      ],
    }));
    expect(f.revenue).toMatchObject({ hoursValue: "350.00", hoursValueApproved: "200.00", hoursValuePending: "150.00", actual: "350.00" });
    // Le ore rifiutate sono state lavorate: restano nel costo (8.5 h × 40).
    expect(f.cost.internal).toBe("340.00");
    expect(f.hours).toMatchObject({ total: 8.5, billable: 3.5, approvedBillable: 2, pendingBillable: 1.5, rejectedBillable: 4 });
    expect(f.forecast.averageBillRate).toBe("100.00");
    expect(f.warnings.map((w) => w.code)).toContain("rejected_hours");
  });

  it("costi esterni: fatture fornitori a consuntivo, residuo degli ordini di acquisto nella stima", () => {
    const f = computeProjectFinancials(input({
      purchaseOrders: [
        { id: "po1", status: "approved", totalAmount: "1220.00", taxAmount: "220.00", currency: "EUR" },
        { id: "po2", status: "draft", totalAmount: "500.00", taxAmount: "0", currency: "EUR" },
        { id: "po3", status: "cancelled", totalAmount: "800.00", taxAmount: "0", currency: "EUR" },
        { id: "po4", status: "received", totalAmount: "300.00", taxAmount: "0", currency: "EUR" },
      ],
      vendorInvoices: [
        { status: "received", subtotal: "400.00", currency: "EUR", purchaseOrderId: "po1" },
        { status: "paid", subtotal: "350.00", currency: "EUR", purchaseOrderId: "po4" },
        { status: "cancelled", subtotal: "999.00", currency: "EUR", purchaseOrderId: "po1" },
        { status: "approved", subtotal: "100.00", currency: "EUR", purchaseOrderId: null },
      ],
    }));
    expect(f.cost).toMatchObject({
      externalInvoiced: "850.00",
      externalCommitted: "600.00", // po1: 1000 − 400; po4 fatturato oltre l'ordine → 0
      purchaseOrdersDraft: "500.00",
      actual: "850.00",
    });
    expect(f.forecast.costToComplete).toBe("600.00");
    expect(f.forecast.estimatedTotalCost).toBe("1450.00");
  });

  it("budget consumato oltre l'avanzamento: avviso", () => {
    const f = computeProjectFinancials(input({
      project: { id: "p1", name: "P", budget: "1000.00", progress: 0, isBillable: true },
      tasks: [{ estimatedEffort: 100, completionPercentage: 20, effectiveRemainingHours: null }],
      hours: [hour({ duration: 600, costRate: "50.00" })], // 10 h × 50 = 500 → 50% consumato
    }));
    expect(f.budget).toMatchObject({ amount: "1000.00", source: "project", consumedPercent: 50, progressPercent: 20, progressSource: "tasks", aheadOfProgress: true });
    expect(f.warnings.map((w) => w.code)).toContain("budget_ahead_of_progress");
  });

  it("senza budget del progetto usa le milestone non annullate; senza task l'avanzamento del progetto", () => {
    const f = computeProjectFinancials(input({
      project: { id: "p1", name: "P", budget: null, progress: 60, isBillable: true },
      milestones: [
        { budgetAmount: "300.00", status: "planned" },
        { budgetAmount: "700.00", status: "completed" },
        { budgetAmount: "5000.00", status: "cancelled" },
        { budgetAmount: null, status: "planned" },
      ],
      hours: [hour({ duration: 300 })], // costo 200
    }));
    expect(f.budget).toMatchObject({ amount: "1000.00", source: "milestones", consumedPercent: 20, progressPercent: 60, progressSource: "project", aheadOfProgress: false });
    expect(f.warnings.map((w) => w.code)).not.toContain("budget_ahead_of_progress");
  });

  it("senza budget: niente consumo e avviso no_budget", () => {
    const f = computeProjectFinancials(input({ project: { id: "p1", name: "P", budget: null, progress: 0, isBillable: true } }));
    expect(f.budget).toMatchObject({ amount: null, source: null, consumedPercent: null, aheadOfProgress: false });
    expect(f.forecast.budgetVariance).toBeNull();
    expect(f.warnings.map((w) => w.code)).toContain("no_budget");
  });

  it("stima a finire: ore residue al costo e alla tariffa medi, quota fatturabile", () => {
    const f = computeProjectFinancials(input({
      project: { id: "p1", name: "P", budget: "2000.00", progress: 0, isBillable: true },
      tasks: [{ estimatedEffort: 20, completionPercentage: 50, effectiveRemainingHours: null }], // 10 h residue
      hours: [hour({ duration: 480 }), hour({ duration: 120, isBillable: false })], // 10 h, 8 fatturabili
    }));
    expect(f.forecast).toMatchObject({
      remainingHours: 10,
      averageCostRate: "40.00",
      averageBillRate: "100.00",
      costToComplete: "400.00",
      revenueToComplete: "800.00", // 10 h × 80% × 100
      estimatedTotalCost: "800.00",
      estimatedTotalRevenue: "1600.00",
      estimatedMargin: "800.00",
      estimatedMarginPercent: 50,
      budgetVariance: "1200.00",
    });
  });

  it("stima a finire: l'ordinato fa da minimo del ricavo (progetti a corpo)", () => {
    const f = computeProjectFinancials(input({
      orderLines: [{ lineTotal: "5000.00", orderStatus: "accepted", currency: "EUR" }],
      tasks: [{ estimatedEffort: 10, completionPercentage: 0, effectiveRemainingHours: null }],
      hours: [hour({ isBillable: false, duration: 600 })],
    }));
    expect(f.forecast.estimatedTotalRevenue).toBe("5000.00");
    expect(f.forecast.estimatedTotalCost).toBe("800.00");
    expect(f.forecast.estimatedMargin).toBe("4200.00");
  });

  it("avvisi: ore senza tariffa o costo, tariffe attuali, margine negativo, oltre il budget", () => {
    const f = computeProjectFinancials(input({
      project: { id: "p1", name: "P", budget: "50.00", progress: 100, isBillable: true },
      hours: [
        hour({ billRate: null, billRateCurrency: null }),
        hour({ costRate: null, ratesFrozen: false }),
        hour({ billRate: "10.00", costRate: "200.00" }),
      ],
    }));
    const codes = f.warnings.map((w) => w.code);
    expect(codes).toEqual(expect.arrayContaining([
      "unpriced_hours",
      "uncosted_hours",
      "current_rates",
      "negative_margin",
      "forecast_over_budget",
    ]));
    expect(f.hours).toMatchObject({ unpricedBillable: 1, uncosted: 1, atCurrentRates: 1 });
  });

  it("importi in altre valute esclusi con avviso", () => {
    const f = computeProjectFinancials(input({
      hours: [hour({ billRateCurrency: "USD" })],
      orderLines: [{ lineTotal: "100.00", orderStatus: "accepted", currency: "USD" }],
      vendorInvoices: [{ status: "paid", subtotal: "50.00", currency: "CHF", purchaseOrderId: null }],
    }));
    expect(f.revenue.hoursValue).toBe("0.00");
    expect(f.revenue.ordered).toBe("0.00");
    expect(f.cost.externalInvoiced).toBe("0.00");
    expect(f.warnings.find((w) => w.code === "other_currency")?.message).toMatch(/^3 importi/);
  });

  it("progetto vuoto: tutto a zero, margine percentuale nullo", () => {
    const f = computeProjectFinancials(input());
    expect(f.revenue.actual).toBe("0.00");
    expect(f.cost.actual).toBe("0.00");
    expect(f.margin).toEqual({ amount: "0.00", percent: null });
    expect(f.forecast.estimatedMarginPercent).toBeNull();
    expect(f.budget.consumedPercent).toBe(0);
  });

  it("sintesi per l'elenco", () => {
    const s = summarizeProjectFinancials(computeProjectFinancials(input({ hours: [hour()] })));
    expect(s).toMatchObject({ projectId: "p1", revenue: "100.00", cost: "40.00", margin: "60.00", marginPercent: 60, aheadOfProgress: true });
  });
});
