import { describe, it, expect } from "vitest";
import {
  toCents,
  fromCents,
  lineNetCents,
  lineVatCents,
  isIsoDate,
  todayIso,
  planDraftInvoice,
  findOverInvoiced,
  effectiveStatus,
  presentInvoice,
  decideIssue,
  decideCancel,
  decidePayment,
  decidePaymentRemoval,
  deriveSalesOrderBilling,
  manualOrderStatusError,
  formatInvoiceNumber,
  agingBucket,
  buildSchedule,
  buildRevenue,
  type InvoiceRefDeps,
  type InvoiceState,
  type RevenueInvoice,
} from "./customer-invoices";

const PARTNER = "11111111-1111-4111-8111-111111111111";
const OTHER_PARTNER = "11111111-1111-4111-8111-111111111112";
const ORDER = "22222222-2222-4222-8222-222222222222";
const ITEM1 = "33333333-3333-4333-8333-333333333331";
const ITEM2 = "33333333-3333-4333-8333-333333333332";
const FOREIGN_ITEM = "33333333-3333-4333-8333-333333333339";
const PROJECT = "44444444-4444-4444-8444-444444444441";
const OTHER_PROJECT = "44444444-4444-4444-8444-444444444442";
const MS1 = "55555555-5555-4555-8555-555555555551";
const MS_NO_BUDGET = "55555555-5555-4555-8555-555555555552";
const UNKNOWN = "99999999-9999-4999-8999-999999999999";
const TODAY = "2026-12-01";

function deps(over: Partial<InvoiceRefDeps> & { invoicedItems?: Record<string, number>; invoicedMilestones?: Record<string, number> } = {}): InvoiceRefDeps {
  return {
    getPartner: async (id) => (id === PARTNER || id === OTHER_PARTNER ? { id, vatRate: null } : undefined),
    getOrganizationVatRate: async () => "22.00",
    getSalesOrder: async (id) => (id === ORDER ? { id, partnerId: PARTNER, currency: "EUR", status: "accepted" } : undefined),
    getSalesOrderItems: async (ids) =>
      [
        { id: ITEM1, salesOrderId: ORDER, description: "Sviluppo interfaccia", quantity: "10.00", unitPrice: "80.00", lineTotal: "800.00", projectId: PROJECT },
        { id: ITEM2, salesOrderId: ORDER, description: "Analisi", quantity: "5.00", unitPrice: "100.00", lineTotal: "500.00", projectId: null },
        { id: FOREIGN_ITEM, salesOrderId: UNKNOWN, description: "Altro ordine", quantity: "1.00", unitPrice: "1.00", lineTotal: "1.00", projectId: null },
      ].filter((i) => ids.includes(i.id)),
    getMilestones: async (ids) =>
      [
        { id: MS1, projectId: PROJECT, name: "Go-live", budgetAmount: "3000.00", currency: "EUR" },
        { id: MS_NO_BUDGET, projectId: PROJECT, name: "Formazione", budgetAmount: null, currency: "EUR" },
      ].filter((m) => ids.includes(m.id)),
    getProjectIds: async (ids) => ids.filter((id) => id === PROJECT || id === OTHER_PROJECT),
    getInvoicedCents: async () => ({ salesOrderItems: over.invoicedItems ?? {}, milestones: over.invoicedMilestones ?? {} }),
    ...over,
  };
}

const plan = (body: unknown, d: InvoiceRefDeps = deps()) => planDraftInvoice(body, d, { today: TODAY });

describe("importi e date", () => {
  it("centesimi interi senza errori di virgola mobile", () => {
    expect(toCents("0.10") + toCents("0.20")).toBe(30);
    expect(toCents(null)).toBe(0);
    expect(toCents("abc")).toBe(0);
    expect(fromCents(12345)).toBe("123.45");
    expect(fromCents(5)).toBe("0.05");
    expect(fromCents(-250)).toBe("-2.50");
  });

  it("imponibile e IVA di riga arrotondati al centesimo", () => {
    expect(lineNetCents(1.5, 33.33)).toBe(5000); // 49.995 → 50.00
    expect(lineNetCents(3, 0.1)).toBe(30);
    expect(lineVatCents(10000, 22)).toBe(2200);
    expect(lineVatCents(333, 22)).toBe(73); // 0.7326
  });

  it("date di calendario valide e oggi nel fuso italiano", () => {
    expect(isIsoDate("2026-02-28")).toBe(true);
    expect(isIsoDate("2026-02-30")).toBe(false);
    expect(isIsoDate("01/12/2026")).toBe(false);
    expect(todayIso(new Date("2026-11-30T23:30:00Z"))).toBe("2026-12-01");
  });
});

describe("bozza di fattura", () => {
  it("righe d'ordine senza quantità e prezzo: tutta la riga, IVA dell'organizzazione, scadenza a 30 giorni", async () => {
    const r = await plan({ salesOrderId: ORDER, lines: [{ salesOrderItemId: ITEM1 }, { salesOrderItemId: ITEM2 }] });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.partnerId).toBe(PARTNER);
    expect(r.value.issueDate).toBe(TODAY);
    expect(r.value.dueDate).toBe("2026-12-31");
    expect(r.value.subtotal).toBe("1300.00");
    expect(r.value.taxAmount).toBe("286.00");
    expect(r.value.totalAmount).toBe("1586.00");
    expect(r.value.lines[0]).toMatchObject({ description: "Sviluppo interfaccia", quantity: "10.00", unitPrice: "80.00", vatRate: "22.00", projectId: PROJECT });
    expect(r.value.lines[1].projectId).toBeNull();
  });

  it("acconto parziale su una riga d'ordine e aliquota del partner", async () => {
    const d = deps({ getPartner: async (id) => ({ id, vatRate: "0.00" }) });
    const r = await plan({ salesOrderId: ORDER, lines: [{ salesOrderItemId: ITEM1, quantity: 1, unitPrice: 400, description: "Acconto 50%" }] }, d);
    expect(r.ok && r.value.lines[0]).toMatchObject({ lineTotal: "400.00", taxAmount: "0.00", description: "Acconto 50%" });
  });

  it("milestone a corpo: senza prezzo fattura il budget, con il progetto della milestone", async () => {
    const r = await plan({ partnerId: PARTNER, lines: [{ milestoneId: MS1 }] });
    expect(r.ok && r.value.lines[0]).toMatchObject({ description: "Milestone: Go-live", lineTotal: "3000.00", projectId: PROJECT, milestoneId: MS1 });
  });

  it("riga libera con prezzo e progetto", async () => {
    const r = await plan({ partnerId: PARTNER, projectId: PROJECT, lines: [{ description: "Trasferta", unitPrice: 120.5 }] });
    expect(r.ok && r.value.lines[0]).toMatchObject({ quantity: "1.00", lineTotal: "120.50", projectId: PROJECT });
  });

  it("400: senza cliente né ordine, senza righe, prezzo o descrizione mancanti, scadenza prima della data", async () => {
    expect((await plan({ lines: [{ description: "x", unitPrice: 1 }] })).ok).toBe(false);
    expect(await plan({ partnerId: PARTNER, lines: [] })).toMatchObject({ ok: false, status: 400 });
    expect(await plan({ partnerId: PARTNER, lines: [{ description: "x" }] })).toMatchObject({ ok: false, status: 400 });
    expect(await plan({ partnerId: PARTNER, lines: [{ unitPrice: 10 }] })).toMatchObject({ ok: false, status: 400 });
    expect(await plan({ partnerId: PARTNER, issueDate: "2026-12-10", dueDate: "2026-12-01", lines: [{ description: "x", unitPrice: 1 }] }))
      .toMatchObject({ ok: false, status: 400 });
    expect(await plan({ partnerId: PARTNER, lines: [{ description: "x", unitPrice: 0 }] })).toMatchObject({ ok: false, status: 400 });
  });

  it("400: incoerenze tra cliente, ordine, righe, milestone e valuta", async () => {
    expect(await plan({ partnerId: OTHER_PARTNER, salesOrderId: ORDER, lines: [{ salesOrderItemId: ITEM1 }] }))
      .toMatchObject({ ok: false, status: 400 });
    expect(await plan({ partnerId: PARTNER, lines: [{ salesOrderItemId: ITEM1 }] })).toMatchObject({ ok: false, status: 400 });
    expect(await plan({ salesOrderId: ORDER, lines: [{ salesOrderItemId: FOREIGN_ITEM }] })).toMatchObject({ ok: false, status: 400 });
    expect(await plan({ salesOrderId: ORDER, lines: [{ salesOrderItemId: ITEM1, milestoneId: MS1 }] })).toMatchObject({ ok: false, status: 400 });
    expect(await plan({ partnerId: PARTNER, projectId: OTHER_PROJECT, lines: [{ milestoneId: MS1 }] })).toMatchObject({ ok: false, status: 400 });
    expect(await plan({ salesOrderId: ORDER, currency: "USD", lines: [{ salesOrderItemId: ITEM1 }] })).toMatchObject({ ok: false, status: 400 });
    expect(await plan({ partnerId: PARTNER, currency: "USD", lines: [{ milestoneId: MS1 }] })).toMatchObject({ ok: false, status: 400 });
  });

  it("404: cliente, ordine, righe, milestone e progetti fuori organizzazione", async () => {
    expect(await plan({ partnerId: UNKNOWN, lines: [{ description: "x", unitPrice: 1 }] })).toMatchObject({ ok: false, status: 404 });
    expect(await plan({ salesOrderId: UNKNOWN, lines: [{ description: "x", unitPrice: 1 }] })).toMatchObject({ ok: false, status: 404 });
    const missingItem = await plan({ salesOrderId: ORDER, lines: [{ salesOrderItemId: UNKNOWN }] });
    expect(missingItem).toMatchObject({ ok: false, status: 404, body: { salesOrderItemIds: [UNKNOWN] } });
    expect(await plan({ partnerId: PARTNER, lines: [{ milestoneId: UNKNOWN, unitPrice: 1 }] })).toMatchObject({ ok: false, status: 404 });
    expect(await plan({ partnerId: PARTNER, projectId: UNKNOWN, lines: [{ description: "x", unitPrice: 1 }] }))
      .toMatchObject({ ok: false, status: 404, body: { projectIds: [UNKNOWN] } });
  });

  it("409: ordine annullato", async () => {
    const d = deps({ getSalesOrder: async (id) => ({ id, partnerId: PARTNER, currency: "EUR", status: "cancelled" }) });
    expect(await plan({ salesOrderId: ORDER, lines: [{ salesOrderItemId: ITEM1 }] }, d)).toMatchObject({ ok: false, status: 409 });
  });

  it("409: niente doppia fatturazione di riga d'ordine o milestone", async () => {
    const already = deps({ invoicedItems: { [ITEM1]: 50000 } });
    const r = await plan({ salesOrderId: ORDER, lines: [{ salesOrderItemId: ITEM1, unitPrice: 400 }] }, already);
    expect(r).toMatchObject({
      ok: false,
      status: 409,
      body: { overInvoiced: [{ kind: "salesOrderItem", id: ITEM1, limit: "800.00", alreadyInvoiced: "500.00", requested: "400.00" }] },
    });
    // Il residuo esatto passa
    expect((await plan({ salesOrderId: ORDER, lines: [{ salesOrderItemId: ITEM1, unitPrice: 300 }] }, already)).ok).toBe(true);
    // Due righe sulla stessa milestone si sommano
    const twice = await plan({ partnerId: PARTNER, lines: [{ milestoneId: MS1, unitPrice: 2000 }, { milestoneId: MS1, unitPrice: 1500 }] });
    expect(twice).toMatchObject({ ok: false, status: 409 });
    // Milestone senza budget: nessun tetto
    expect((await plan({ partnerId: PARTNER, lines: [{ milestoneId: MS_NO_BUDGET, unitPrice: 99999 }] })).ok).toBe(true);
  });

  it("findOverInvoiced: solo i tetti superati", () => {
    const over = findOverInvoiced(
      [
        { kind: "salesOrderItem", id: ITEM1, limitCents: 80000, requestedCents: 30000 },
        { kind: "milestone", id: MS1, limitCents: 300000, requestedCents: 300001 },
      ],
      { salesOrderItems: { [ITEM1]: 50000 }, milestones: {} },
    );
    expect(over).toEqual([{ kind: "milestone", id: MS1, limit: "3000.00", alreadyInvoiced: "0.00", requested: "3000.01" }]);
  });
});

const invoice = (over: Partial<InvoiceState> = {}): InvoiceState => ({
  status: "issued",
  issueDate: "2026-11-01",
  dueDate: "2026-11-30",
  totalAmount: "1220.00",
  paidAmount: "0.00",
  ...over,
});

describe("stati della fattura", () => {
  it("scaduta solo se emessa, non saldata e oltre la scadenza", () => {
    expect(effectiveStatus(invoice(), TODAY)).toBe("overdue");
    expect(effectiveStatus(invoice({ dueDate: TODAY }), TODAY)).toBe("issued");
    expect(effectiveStatus(invoice({ status: "draft" }), TODAY)).toBe("draft");
    expect(effectiveStatus(invoice({ status: "paid", paidAmount: "1220.00" }), TODAY)).toBe("paid");
    const shown = presentInvoice(invoice({ paidAmount: "200.00" }), TODAY);
    expect(shown).toMatchObject({ status: "overdue", storedStatus: "issued", residualAmount: "1020.00" });
    expect(presentInvoice(invoice({ status: "draft" }), TODAY).residualAmount).toBe("0.00");
  });

  it("emissione: serve confirm true, solo da bozza con importo", () => {
    const draft = { ...invoice({ status: "draft" }), lineCount: 2 };
    expect(decideIssue(draft, {})).toMatchObject({ ok: false, status: 400 });
    expect(decideIssue(draft, { confirm: "true" })).toMatchObject({ ok: false, status: 400 });
    expect(decideIssue({ ...draft, status: "issued" }, { confirm: true })).toMatchObject({ ok: false, status: 409 });
    expect(decideIssue({ ...draft, lineCount: 0 }, { confirm: true })).toMatchObject({ ok: false, status: 409 });
    expect(decideIssue(draft, { confirm: true })).toEqual({
      ok: true,
      value: { invoiceNumber: null, fiscalYear: 2026, issueDate: "2026-11-01", dueDate: "2026-11-30", externalReference: undefined },
    });
  });

  it("emissione con numero del gestionale e nuova data: la scadenza si sposta degli stessi giorni", () => {
    const draft = { ...invoice({ status: "draft" }), lineCount: 1 };
    const r = decideIssue(draft, { confirm: true, invoiceNumber: "125/A", issueDate: "2027-01-05", externalReference: "FE-125" });
    expect(r).toEqual({
      ok: true,
      value: { invoiceNumber: "125/A", fiscalYear: 2027, issueDate: "2027-01-05", dueDate: "2027-02-03", externalReference: "FE-125" },
    });
    expect(decideIssue(draft, { confirm: true, dueDate: "2026-10-01" })).toMatchObject({ ok: false, status: 400 });
  });

  it("numero progressivo per anno", () => {
    expect(formatInvoiceNumber(2026, 7)).toBe("FT-2026-007");
    expect(formatInvoiceNumber(2026, 1234)).toBe("FT-2026-1234");
  });

  it("annullamento solo di emesse senza incassi", () => {
    expect(decideCancel(invoice()).ok).toBe(true);
    expect(decideCancel(invoice({ status: "draft" }))).toMatchObject({ ok: false, status: 409 });
    expect(decideCancel(invoice({ status: "cancelled" }))).toMatchObject({ ok: false, status: 409 });
    expect(decideCancel(invoice({ paidAmount: "1.00" }))).toMatchObject({ ok: false, status: 409 });
  });
});

describe("incassi", () => {
  it("incasso parziale e poi a saldo", () => {
    const first = decidePayment(invoice(), { amount: "500", paymentDate: "2026-11-20", method: "bonifico" }, TODAY);
    expect(first).toMatchObject({ ok: true, value: { amount: "500.00", method: "bonifico", invoice: { paidAmount: "500.00", status: "issued", paidAt: null } } });
    const second = decidePayment(invoice({ paidAmount: "500.00" }), { amount: 720 }, TODAY);
    expect(second).toMatchObject({ ok: true, value: { paymentDate: TODAY, invoice: { paidAmount: "1220.00", status: "paid", paidAt: TODAY } } });
  });

  it("400 importo o data non validi, 409 oltre il residuo o fattura non incassabile", () => {
    expect(decidePayment(invoice(), { amount: 0 }, TODAY)).toMatchObject({ ok: false, status: 400 });
    expect(decidePayment(invoice(), { amount: "abc" }, TODAY)).toMatchObject({ ok: false, status: 400 });
    expect(decidePayment(invoice(), { amount: 10, paymentDate: "2026-10-01" }, TODAY)).toMatchObject({ ok: false, status: 400 });
    expect(decidePayment(invoice({ paidAmount: "1000.00" }), { amount: 220.01 }, TODAY))
      .toMatchObject({ ok: false, status: 409, body: { residualAmount: "220.00" } });
    expect(decidePayment(invoice({ status: "draft" }), { amount: 1 }, TODAY)).toMatchObject({ ok: false, status: 409 });
    expect(decidePayment(invoice({ status: "cancelled" }), { amount: 1 }, TODAY)).toMatchObject({ ok: false, status: 409 });
    expect(decidePayment(invoice({ status: "paid", paidAmount: "1220.00" }), { amount: 1 }, TODAY)).toMatchObject({ ok: false, status: 409 });
  });

  it("togliere un incasso riapre la fattura saldata", () => {
    const paid = invoice({ status: "paid", paidAmount: "1220.00" });
    expect(decidePaymentRemoval(paid, { amount: "220.00" }, [{ paymentDate: "2026-11-10" }]))
      .toEqual({ ok: true, value: { paidAmount: "1000.00", status: "issued", paidAt: null } });
    expect(decidePaymentRemoval(invoice({ status: "draft" }), { amount: "1" }, [])).toMatchObject({ ok: false, status: 409 });
  });
});

describe("stato dell'ordine derivato", () => {
  const order = { status: "accepted" as const, total: "1586.00" };

  it("nessuna fattura attiva: resta com'è; bozze e annullate non contano", () => {
    const b = deriveSalesOrderBilling(order, [
      { status: "draft", totalAmount: "1586.00", paidAmount: "0" },
      { status: "cancelled", totalAmount: "1586.00", paidAmount: "0" },
    ]);
    expect(b).toMatchObject({ billingStatus: "none", status: "accepted", invoicedAmount: "0.00", toInvoiceAmount: "1586.00" });
  });

  it("fatturazione a rate: parziale, fatturato, pagato", () => {
    const half = { status: "issued" as const, totalAmount: "793.00", paidAmount: "0.00" };
    expect(deriveSalesOrderBilling(order, [half])).toMatchObject({ billingStatus: "partial", status: "accepted", toInvoiceAmount: "793.00" });
    expect(deriveSalesOrderBilling(order, [half, { ...half, status: "overdue" }]))
      .toMatchObject({ billingStatus: "invoiced", status: "invoiced", toCollectAmount: "1586.00" });
    expect(deriveSalesOrderBilling(order, [
      { status: "paid", totalAmount: "793.00", paidAmount: "793.00" },
      { status: "paid", totalAmount: "793.00", paidAmount: "793.00" },
    ])).toMatchObject({ billingStatus: "paid", status: "paid", toCollectAmount: "0.00" });
  });

  it("annullando la fattura l'ordine torna accettato; un ordine annullato resta annullato", () => {
    expect(deriveSalesOrderBilling({ status: "invoiced", total: "100.00" }, [])).toMatchObject({ status: "accepted" });
    expect(deriveSalesOrderBilling({ status: "cancelled", total: "100.00" }, [{ status: "issued", totalAmount: "100.00", paidAmount: "0" }]))
      .toMatchObject({ status: "cancelled", billingStatus: "invoiced" });
  });

  it("cambio manuale dello stato dell'ordine", () => {
    expect(manualOrderStatusError("accepted", undefined, false)).toBeNull();
    expect(manualOrderStatusError("invoiced", "invoiced", true)).toBeNull();
    expect(manualOrderStatusError("accepted", "sent", false)).toBeNull();
    expect(manualOrderStatusError("accepted", "invoiced", false)).toMatch(/derivano/);
    expect(manualOrderStatusError("accepted", "paid", true)).toMatch(/derivano/);
    expect(manualOrderStatusError("invoiced", "accepted", true)).toMatch(/fatture emesse/);
    expect(manualOrderStatusError("accepted", "cancelled", true)).toMatch(/fatture emesse/);
    expect(manualOrderStatusError("invoiced", "accepted", false)).toBeNull();
  });
});

describe("scadenzario e fatturato", () => {
  it("fasce di ritardo", () => {
    expect([0, 1, 30, 31, 60, 61, 90, 91].map(agingBucket)).toEqual(["not_due", "1_30", "1_30", "31_60", "31_60", "61_90", "61_90", "over_90"]);
  });

  it("scadenzario: solo emesse con residuo, per scadenza, totali per valuta e fascia", () => {
    const rows = [
      { id: "a", currency: "EUR", ...invoice({ dueDate: "2026-12-15", totalAmount: "100.00" }) },
      { id: "b", currency: "EUR", ...invoice({ dueDate: "2026-08-01", totalAmount: "300.00", paidAmount: "100.00" }) },
      { id: "c", currency: "EUR", ...invoice({ status: "paid", totalAmount: "50.00", paidAmount: "50.00" }) },
      { id: "d", currency: "EUR", ...invoice({ status: "draft" }) },
      { id: "e", currency: "USD", ...invoice({ dueDate: "2026-11-21", totalAmount: "10.00" }) },
    ];
    const s = buildSchedule(rows, TODAY);
    expect(s.items.map((i) => [i.id, i.daysOverdue, i.bucket, i.status])).toEqual([
      ["b", 122, "over_90", "overdue"],
      ["e", 10, "1_30", "overdue"],
      ["a", 0, "not_due", "issued"],
    ]);
    expect(s.totals.EUR).toMatchObject({ not_due: "100.00", over_90: "200.00", total: "300.00" });
    expect(s.totals.USD.total).toBe("10.00");
  });

  it("fatturato per cliente e per progetto, con incassato ripartito sulle righe", () => {
    const inv = (over: Partial<RevenueInvoice>): RevenueInvoice => ({
      id: "x",
      partnerId: PARTNER,
      projectId: null,
      currency: "EUR",
      subtotal: "1000.00",
      lines: [],
      ...invoice({ totalAmount: "1220.00" }),
      ...over,
    });
    const invoices = [
      inv({
        id: "1",
        paidAmount: "610.00",
        lines: [
          { projectId: PROJECT, lineTotal: "750.00", taxAmount: "165.00" },
          { projectId: null, lineTotal: "250.00", taxAmount: "55.00" },
        ],
        projectId: OTHER_PROJECT,
      }),
      inv({ id: "2", partnerId: OTHER_PARTNER, issueDate: "2026-06-01", lines: [{ projectId: PROJECT, lineTotal: "1000.00", taxAmount: "220.00" }] }),
      inv({ id: "3", status: "cancelled", lines: [{ projectId: PROJECT, lineTotal: "1000.00", taxAmount: "220.00" }] }),
      inv({ id: "4", status: "draft" }),
    ];

    const byPartner = buildRevenue(invoices, "partner");
    expect(byPartner).toEqual([
      { key: PARTNER, currency: "EUR", invoiceCount: 1, netAmount: "1000.00", totalAmount: "1220.00", paidAmount: "610.00", residualAmount: "610.00" },
      { key: OTHER_PARTNER, currency: "EUR", invoiceCount: 1, netAmount: "1000.00", totalAmount: "1220.00", paidAmount: "0.00", residualAmount: "1220.00" },
    ]);

    const byProject = buildRevenue(invoices, "project");
    expect(byProject.find((r) => r.key === PROJECT)).toMatchObject({ invoiceCount: 2, netAmount: "1750.00", paidAmount: "457.50" });
    // Riga senza progetto: vale il progetto della fattura
    expect(byProject.find((r) => r.key === OTHER_PROJECT)).toMatchObject({ netAmount: "250.00", paidAmount: "152.50" });

    const inRange = buildRevenue(invoices, "partner", { from: "2026-10-01", to: "2026-12-31" });
    expect(inRange.map((r) => r.key)).toEqual([PARTNER]);
  });
});
