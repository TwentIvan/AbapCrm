import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Sidebar from "@/components/layout/sidebar";
import Header from "@/components/layout/header";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { getQueryFn } from "@/lib/queryClient";
import {
  AGING_LABELS,
  INVOICE_STATUS_COLORS,
  INVOICE_STATUS_LABELS,
  formatDate,
  formatMoney,
  invoiceApi,
  type CustomerInvoiceRow,
  type InvoiceLine,
  type InvoiceStatus,
} from "@/lib/customer-invoices";
import type { Partner, Project, ProjectMilestone, SalesOrder, SalesOrderItem } from "@shared/schema";
import { Plus, Trash2 } from "lucide-react";

const LIST_KEY = ["/api/customer-invoices"];

function useLookups() {
  const { data: partners = [] } = useQuery<Partner[]>({ queryKey: ["/api/partners"], queryFn: getQueryFn({ on401: "throw" }) });
  const { data: projects = [] } = useQuery<Project[]>({ queryKey: ["/api/projects"], queryFn: getQueryFn({ on401: "throw" }) });
  const { data: orders = [] } = useQuery<SalesOrder[]>({ queryKey: ["/api/sales-orders"], queryFn: getQueryFn({ on401: "throw" }) });
  const partnerName = (id: string | null | undefined) => partners.find((p) => p.id === id)?.name ?? "-";
  const projectName = (id: string | null | undefined) => projects.find((p) => p.id === id)?.name ?? "-";
  const orderNumber = (id: string | null | undefined) => orders.find((o) => o.id === id)?.orderNumber ?? "-";
  return { partners, projects, orders, partnerName, projectName, orderNumber };
}

function StatusBadge({ status }: { status: InvoiceStatus }) {
  return <Badge className={INVOICE_STATUS_COLORS[status]}>{INVOICE_STATUS_LABELS[status]}</Badge>;
}

const invalidateAll = (qc: ReturnType<typeof useQueryClient>) => {
  qc.invalidateQueries({ queryKey: LIST_KEY });
  qc.invalidateQueries({ queryKey: ["/api/customer-invoices/schedule"] });
  qc.invalidateQueries({ queryKey: ["/api/customer-invoices/revenue"] });
  qc.invalidateQueries({ queryKey: ["/api/sales-orders"] });
};

// ---------- Bozza ----------

type DraftLine = InvoiceLine & { key: number };

function DraftDialog({
  open,
  onOpenChange,
  invoice,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  invoice?: CustomerInvoiceRow;
}) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const { partners, projects, orders } = useLookups();
  const { data: milestones = [] } = useQuery<ProjectMilestone[]>({
    queryKey: ["/api/project-milestones"],
    queryFn: getQueryFn({ on401: "throw" }),
    enabled: open,
  });

  const [partnerId, setPartnerId] = useState(invoice?.partnerId ?? "");
  const [salesOrderId, setSalesOrderId] = useState(invoice?.salesOrderId ?? "");
  const [projectId, setProjectId] = useState(invoice?.projectId ?? "");
  const [issueDate, setIssueDate] = useState(invoice?.issueDate ?? "");
  const [dueDate, setDueDate] = useState(invoice?.dueDate ?? "");
  const [description, setDescription] = useState(invoice?.description ?? "");
  const [notes, setNotes] = useState(invoice?.notes ?? "");
  const [lines, setLines] = useState<DraftLine[]>(
    (invoice?.items ?? []).map((l, i) => ({ ...l, key: i })),
  );
  const [nextKey, setNextKey] = useState(1000);
  const [milestoneToAdd, setMilestoneToAdd] = useState("");

  const partnerOrders = orders.filter((o) => o.partnerId === partnerId && o.status !== "cancelled");

  const addLine = (line: InvoiceLine) => {
    setLines((current) => [...current, { ...line, key: nextKey }]);
    setNextKey((k) => k + 1);
  };

  const addOrderLines = async () => {
    if (!salesOrderId) return;
    try {
      const items = await invoiceApi<SalesOrderItem[]>("GET", `/api/sales-orders/${salesOrderId}/items`);
      const present = new Set(lines.map((l) => l.salesOrderItemId));
      let key = nextKey;
      const added = items
        .filter((i) => !present.has(i.id))
        .map((i) => ({
          key: key++,
          description: i.description,
          quantity: String(i.quantity),
          unitPrice: String(i.unitPrice),
          salesOrderItemId: i.id,
          projectId: i.projectId,
        }));
      setNextKey(key);
      setLines((current) => [...current, ...added]);
    } catch (error) {
      toast({ title: "Righe dell'ordine non caricate", description: (error as Error).message, variant: "destructive" });
    }
  };

  const addMilestone = () => {
    const m = milestones.find((x) => x.id === milestoneToAdd);
    if (!m) return;
    addLine({ description: `Milestone: ${m.name}`, quantity: "1", unitPrice: m.budgetAmount ?? "", milestoneId: m.id, projectId: m.projectId });
    setMilestoneToAdd("");
  };

  const updateLine = (key: number, patch: Partial<InvoiceLine>) =>
    setLines((current) => current.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  const total = lines.reduce((s, l) => s + (Number(l.quantity) || 0) * (Number(l.unitPrice) || 0), 0);

  const save = useMutation({
    mutationFn: () => {
      const body = {
        partnerId: partnerId || undefined,
        salesOrderId: salesOrderId || null,
        projectId: projectId || null,
        issueDate: issueDate || undefined,
        dueDate: dueDate || undefined,
        description: description || null,
        notes: notes || null,
        lines: lines.map((l) => ({
          description: l.description || undefined,
          quantity: l.quantity === "" ? undefined : l.quantity,
          unitPrice: l.unitPrice === "" ? undefined : l.unitPrice,
          vatRate: l.vatRate === undefined || l.vatRate === "" ? undefined : l.vatRate,
          salesOrderItemId: l.salesOrderItemId ?? null,
          milestoneId: l.milestoneId ?? null,
          projectId: l.projectId ?? null,
        })),
      };
      return invoice
        ? invoiceApi("PUT", `/api/customer-invoices/${invoice.id}`, body)
        : invoiceApi("POST", "/api/customer-invoices", body);
    },
    onSuccess: () => {
      invalidateAll(qc);
      qc.invalidateQueries({ queryKey: ["/api/customer-invoices", invoice?.id] });
      toast({ title: invoice ? "Bozza aggiornata" : "Bozza creata", description: "La fattura si emette dal dettaglio, con conferma." });
      onOpenChange(false);
    },
    onError: (error: Error) => toast({ title: "Bozza non salvata", description: error.message, variant: "destructive" }),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{invoice ? "Modifica bozza" : "Nuova fattura attiva"}</DialogTitle>
          <DialogDescription>
            Registra la fattura emessa dal gestionale fiscale. Collega le righe all'ordine o alle milestone per non fatturare due volte.
          </DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-2 gap-4">
          <div className="space-y-1">
            <Label>Cliente</Label>
            <Select value={partnerId} onValueChange={(v) => { setPartnerId(v); setSalesOrderId(""); }}>
              <SelectTrigger data-testid="select-invoice-partner"><SelectValue placeholder="Scegli il cliente" /></SelectTrigger>
              <SelectContent>
                {partners.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label>Ordine di vendita (facoltativo)</Label>
            <Select value={salesOrderId || "none"} onValueChange={(v) => setSalesOrderId(v === "none" ? "" : v)} disabled={!partnerId}>
              <SelectTrigger data-testid="select-invoice-order"><SelectValue placeholder="Nessun ordine" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Nessun ordine</SelectItem>
                {partnerOrders.map((o) => <SelectItem key={o.id} value={o.id}>{o.orderNumber} · {formatMoney(o.total, o.currency)}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label>Progetto (facoltativo)</Label>
            <Select value={projectId || "none"} onValueChange={(v) => setProjectId(v === "none" ? "" : v)}>
              <SelectTrigger><SelectValue placeholder="Nessun progetto" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Nessun progetto</SelectItem>
                {projects.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <Label>Data fattura</Label>
              <Input type="date" value={issueDate} onChange={(e) => setIssueDate(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label>Scadenza</Label>
              <Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} placeholder="+30 giorni" />
            </div>
          </div>
          <div className="col-span-2 space-y-1">
            <Label>Descrizione</Label>
            <Input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Es. SAL novembre" />
          </div>
        </div>

        <div className="mt-4 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium mr-auto">Righe</span>
            <Button type="button" variant="outline" size="sm" disabled={!salesOrderId} onClick={addOrderLines} data-testid="button-add-order-lines">
              Righe dell'ordine
            </Button>
            <Select value={milestoneToAdd} onValueChange={setMilestoneToAdd}>
              <SelectTrigger className="w-56 h-9"><SelectValue placeholder="Milestone…" /></SelectTrigger>
              <SelectContent>
                {milestones
                  .filter((m) => !projectId || m.projectId === projectId)
                  .map((m) => <SelectItem key={m.id} value={m.id}>{m.name}{m.budgetAmount ? ` · ${formatMoney(m.budgetAmount, m.currency)}` : ""}</SelectItem>)}
              </SelectContent>
            </Select>
            <Button type="button" variant="outline" size="sm" disabled={!milestoneToAdd} onClick={addMilestone}>Aggiungi milestone</Button>
            <Button type="button" variant="outline" size="sm" onClick={() => addLine({ description: "", quantity: "1", unitPrice: "" })}>
              <Plus className="h-4 w-4 mr-1" /> Riga libera
            </Button>
          </div>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Descrizione</TableHead>
                <TableHead className="w-24">Quantità</TableHead>
                <TableHead className="w-32">Prezzo</TableHead>
                <TableHead className="w-24">IVA %</TableHead>
                <TableHead className="w-28">Collegata a</TableHead>
                <TableHead className="w-10" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {lines.length === 0 && (
                <TableRow><TableCell colSpan={6} className="text-muted-foreground text-center">Nessuna riga</TableCell></TableRow>
              )}
              {lines.map((l) => (
                <TableRow key={l.key}>
                  <TableCell><Input value={l.description} onChange={(e) => updateLine(l.key, { description: e.target.value })} /></TableCell>
                  <TableCell><Input type="number" step="0.01" value={l.quantity} onChange={(e) => updateLine(l.key, { quantity: e.target.value })} /></TableCell>
                  <TableCell><Input type="number" step="0.01" value={l.unitPrice} onChange={(e) => updateLine(l.key, { unitPrice: e.target.value })} /></TableCell>
                  <TableCell><Input type="number" step="0.01" placeholder="auto" value={l.vatRate ?? ""} onChange={(e) => updateLine(l.key, { vatRate: e.target.value })} /></TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {l.salesOrderItemId ? "Riga d'ordine" : l.milestoneId ? "Milestone" : "Libera"}
                  </TableCell>
                  <TableCell>
                    <Button type="button" variant="ghost" size="icon" onClick={() => setLines((c) => c.filter((x) => x.key !== l.key))} aria-label="Togli riga">
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <div className="text-right text-sm">Imponibile: <strong>{formatMoney(total)}</strong> (IVA del cliente o dell'organizzazione se non indicata)</div>
          <div className="space-y-1">
            <Label>Note</Label>
            <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Chiudi</Button>
          <Button onClick={() => save.mutate()} disabled={save.isPending || !partnerId || lines.length === 0} data-testid="button-save-invoice-draft">
            {save.isPending ? "Salvataggio…" : "Salva bozza"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ---------- Dettaglio, emissione e incassi ----------

function DetailDialog({ invoiceId, onClose, onEdit }: { invoiceId: string | null; onClose: () => void; onEdit: (inv: CustomerInvoiceRow) => void }) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const { partnerName, orderNumber, projectName } = useLookups();
  const { data: invoice } = useQuery<CustomerInvoiceRow>({
    queryKey: ["/api/customer-invoices", invoiceId],
    queryFn: () => invoiceApi<CustomerInvoiceRow>("GET", `/api/customer-invoices/${invoiceId}`),
    enabled: !!invoiceId,
  });

  const [confirmIssue, setConfirmIssue] = useState(false);
  const [externalNumber, setExternalNumber] = useState("");
  const [issueDate, setIssueDate] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [payment, setPayment] = useState({ amount: "", paymentDate: "", method: "bonifico", reference: "" });

  const refresh = () => {
    invalidateAll(qc);
    qc.invalidateQueries({ queryKey: ["/api/customer-invoices", invoiceId] });
  };
  const onError = (title: string) => (error: Error) => toast({ title, description: error.message, variant: "destructive" });

  const issue = useMutation({
    mutationFn: () => invoiceApi<CustomerInvoiceRow>("POST", `/api/customer-invoices/${invoiceId}/issue`, {
      confirm: true,
      invoiceNumber: externalNumber.trim() || undefined,
      issueDate: issueDate || undefined,
    }),
    onSuccess: (inv) => {
      refresh();
      setConfirmIssue(false);
      toast({ title: "Fattura emessa", description: `Numero ${inv.invoiceNumber}` });
    },
    onError: onError("Fattura non emessa"),
  });
  const remove = useMutation({
    mutationFn: () => invoiceApi("DELETE", `/api/customer-invoices/${invoiceId}`),
    onSuccess: () => { refresh(); onClose(); toast({ title: "Bozza eliminata" }); },
    onError: onError("Bozza non eliminata"),
  });
  const cancel = useMutation({
    mutationFn: () => invoiceApi("POST", `/api/customer-invoices/${invoiceId}/cancel`),
    onSuccess: () => { refresh(); setConfirmCancel(false); toast({ title: "Fattura annullata" }); },
    onError: onError("Fattura non annullata"),
  });
  const addPayment = useMutation({
    mutationFn: () => invoiceApi("POST", `/api/customer-invoices/${invoiceId}/payments`, {
      amount: payment.amount,
      paymentDate: payment.paymentDate || undefined,
      method: payment.method || null,
      reference: payment.reference || null,
    }),
    onSuccess: () => { refresh(); setPayment({ amount: "", paymentDate: "", method: "bonifico", reference: "" }); toast({ title: "Incasso registrato" }); },
    onError: onError("Incasso non registrato"),
  });
  const deletePayment = useMutation({
    mutationFn: (paymentId: string) => invoiceApi("DELETE", `/api/customer-invoices/${invoiceId}/payments/${paymentId}`),
    onSuccess: () => { refresh(); toast({ title: "Incasso eliminato" }); },
    onError: onError("Incasso non eliminato"),
  });

  const collectable = invoice && (invoice.status === "issued" || invoice.status === "overdue");

  return (
    <Dialog open={!!invoiceId} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
        {!invoice ? (
          <div className="p-6 text-muted-foreground">Caricamento…</div>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-3">
                {invoice.invoiceNumber ?? "Bozza"} <StatusBadge status={invoice.status} />
              </DialogTitle>
              <DialogDescription>
                {partnerName(invoice.partnerId)} · ordine {orderNumber(invoice.salesOrderId)} · progetto {projectName(invoice.projectId)}
              </DialogDescription>
            </DialogHeader>

            <div className="grid grid-cols-4 gap-4 text-sm">
              <div><div className="text-muted-foreground">Data</div>{formatDate(invoice.issueDate)}</div>
              <div><div className="text-muted-foreground">Scadenza</div>{formatDate(invoice.dueDate)}</div>
              <div><div className="text-muted-foreground">Totale</div>{formatMoney(invoice.totalAmount, invoice.currency)}</div>
              <div><div className="text-muted-foreground">Da incassare</div>{formatMoney(invoice.residualAmount, invoice.currency)}</div>
            </div>

            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Descrizione</TableHead>
                  <TableHead className="text-right">Q.tà</TableHead>
                  <TableHead className="text-right">Prezzo</TableHead>
                  <TableHead className="text-right">IVA %</TableHead>
                  <TableHead className="text-right">Imponibile</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(invoice.items ?? []).map((l) => (
                  <TableRow key={l.id}>
                    <TableCell>
                      {l.description}
                      <span className="ml-2 text-xs text-muted-foreground">{l.salesOrderItemId ? "riga d'ordine" : l.milestoneId ? "milestone" : ""}</span>
                    </TableCell>
                    <TableCell className="text-right">{l.quantity}</TableCell>
                    <TableCell className="text-right">{formatMoney(l.unitPrice, invoice.currency)}</TableCell>
                    <TableCell className="text-right">{l.vatRate}</TableCell>
                    <TableCell className="text-right">{formatMoney(l.lineTotal, invoice.currency)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <div className="text-right text-sm space-y-0.5">
              <div>Imponibile {formatMoney(invoice.subtotal, invoice.currency)} · IVA {formatMoney(invoice.taxAmount, invoice.currency)}</div>
              <div className="font-semibold">Totale {formatMoney(invoice.totalAmount, invoice.currency)}</div>
            </div>

            {invoice.storedStatus !== "draft" && (
              <div className="space-y-2">
                <div className="font-medium">Incassi</div>
                <Table>
                  <TableBody>
                    {(invoice.payments ?? []).length === 0 && (
                      <TableRow><TableCell className="text-muted-foreground">Nessun incasso</TableCell></TableRow>
                    )}
                    {(invoice.payments ?? []).map((p) => (
                      <TableRow key={p.id}>
                        <TableCell>{formatDate(p.paymentDate)}</TableCell>
                        <TableCell>{formatMoney(p.amount, invoice.currency)}</TableCell>
                        <TableCell>{p.method ?? ""} {p.reference ?? ""}</TableCell>
                        <TableCell className="w-10">
                          <Button variant="ghost" size="icon" onClick={() => deletePayment.mutate(p.id)} aria-label="Elimina incasso">
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
                {collectable && (
                  <div className="flex flex-wrap items-end gap-2">
                    <div className="space-y-1">
                      <Label>Importo</Label>
                      <Input type="number" step="0.01" className="w-32" value={payment.amount} placeholder={invoice.residualAmount}
                        onChange={(e) => setPayment({ ...payment, amount: e.target.value })} data-testid="input-payment-amount" />
                    </div>
                    <div className="space-y-1">
                      <Label>Data</Label>
                      <Input type="date" value={payment.paymentDate} onChange={(e) => setPayment({ ...payment, paymentDate: e.target.value })} />
                    </div>
                    <div className="space-y-1">
                      <Label>Metodo</Label>
                      <Input className="w-28" value={payment.method} onChange={(e) => setPayment({ ...payment, method: e.target.value })} />
                    </div>
                    <div className="space-y-1">
                      <Label>Riferimento (CRO)</Label>
                      <Input className="w-40" value={payment.reference} onChange={(e) => setPayment({ ...payment, reference: e.target.value })} />
                    </div>
                    <Button variant="outline" onClick={() => setPayment({ ...payment, amount: invoice.residualAmount })}>Saldo</Button>
                    <Button onClick={() => addPayment.mutate()} disabled={!payment.amount || addPayment.isPending} data-testid="button-add-payment">
                      Registra incasso
                    </Button>
                  </div>
                )}
              </div>
            )}

            <DialogFooter className="gap-2">
              {invoice.storedStatus === "draft" && (
                <>
                  <Button variant="outline" className="text-destructive" onClick={() => setConfirmDelete(true)}>Elimina bozza</Button>
                  <Button variant="outline" onClick={() => onEdit(invoice)}>Modifica</Button>
                  <Button onClick={() => { setIssueDate(invoice.issueDate); setConfirmIssue(true); }} data-testid="button-issue-invoice">Emetti…</Button>
                </>
              )}
              {collectable && Number(invoice.paidAmount) === 0 && (
                <Button variant="outline" className="text-destructive" onClick={() => setConfirmCancel(true)}>Annulla fattura</Button>
              )}
            </DialogFooter>

            <AlertDialog open={confirmIssue} onOpenChange={setConfirmIssue}>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Emettere la fattura?</AlertDialogTitle>
                  <AlertDialogDescription>
                    Totale {formatMoney(invoice.totalAmount, invoice.currency)} a {partnerName(invoice.partnerId)}. Dopo l'emissione righe e importi
                    non si modificano più: si registrano gli incassi o si annulla la fattura.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label>Numero del gestionale fiscale</Label>
                    <Input value={externalNumber} onChange={(e) => setExternalNumber(e.target.value)} placeholder="vuoto = FT-anno-NNN" />
                  </div>
                  <div className="space-y-1">
                    <Label>Data fattura</Label>
                    <Input type="date" value={issueDate} onChange={(e) => setIssueDate(e.target.value)} />
                  </div>
                </div>
                <AlertDialogFooter>
                  <AlertDialogCancel>Annulla</AlertDialogCancel>
                  <AlertDialogAction onClick={(e) => { e.preventDefault(); issue.mutate(); }} disabled={issue.isPending} data-testid="button-confirm-issue">
                    Conferma emissione
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>

            <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Eliminare la bozza?</AlertDialogTitle>
                  <AlertDialogDescription>Le righe d'ordine e le milestone collegate tornano fatturabili.</AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Annulla</AlertDialogCancel>
                  <AlertDialogAction className="bg-red-600 hover:bg-red-700" onClick={() => remove.mutate()}>Elimina</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>

            <AlertDialog open={confirmCancel} onOpenChange={setConfirmCancel}>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Annullare la fattura {invoice.invoiceNumber}?</AlertDialogTitle>
                  <AlertDialogDescription>
                    Registra qui l'annullamento fatto nel gestionale fiscale (nota di credito). Le righe tornano fatturabili e lo stato dell'ordine si aggiorna.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Indietro</AlertDialogCancel>
                  <AlertDialogAction className="bg-red-600 hover:bg-red-700" onClick={() => cancel.mutate()}>Annulla fattura</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ---------- Scadenzario e fatturato ----------

interface ScheduleResponse {
  asOf: string;
  items: Array<CustomerInvoiceRow & { daysOverdue: number; bucket: string }>;
  totals: Record<string, Record<string, string>>;
}

function ScheduleTab({ onOpen }: { onOpen: (id: string) => void }) {
  const { partnerName } = useLookups();
  const { data } = useQuery<ScheduleResponse>({
    queryKey: ["/api/customer-invoices/schedule"],
    queryFn: () => invoiceApi<ScheduleResponse>("GET", "/api/customer-invoices/schedule"),
  });
  if (!data) return <div className="text-muted-foreground">Caricamento…</div>;
  return (
    <div className="space-y-4">
      {Object.entries(data.totals).map(([currency, t]) => (
        <div key={currency} className="grid grid-cols-6 gap-3">
          {[...Object.keys(AGING_LABELS), "total"].map((k) => (
            <div key={k} className="rounded-md border p-3">
              <div className="text-xs text-muted-foreground">{AGING_LABELS[k] ?? "Totale da incassare"}</div>
              <div className={`font-semibold ${k !== "not_due" && k !== "total" && Number(t[k]) > 0 ? "text-destructive" : ""}`}>
                {formatMoney(t[k], currency)}
              </div>
            </div>
          ))}
        </div>
      ))}
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Scadenza</TableHead>
            <TableHead>Numero</TableHead>
            <TableHead>Cliente</TableHead>
            <TableHead className="text-right">Totale</TableHead>
            <TableHead className="text-right">Da incassare</TableHead>
            <TableHead className="text-right">Giorni di ritardo</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {data.items.length === 0 && <TableRow><TableCell colSpan={6} className="text-muted-foreground text-center">Nessuna fattura da incassare</TableCell></TableRow>}
          {data.items.map((i) => (
            <TableRow key={i.id} className="cursor-pointer" onClick={() => onOpen(i.id)}>
              <TableCell>{formatDate(i.dueDate)}</TableCell>
              <TableCell>{i.invoiceNumber}</TableCell>
              <TableCell>{partnerName(i.partnerId)}</TableCell>
              <TableCell className="text-right">{formatMoney(i.totalAmount, i.currency)}</TableCell>
              <TableCell className="text-right">{formatMoney(i.residualAmount, i.currency)}</TableCell>
              <TableCell className={`text-right ${i.daysOverdue > 0 ? "text-destructive font-medium" : ""}`}>{i.daysOverdue || "-"}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

interface RevenueResponse {
  rows: Array<{ key: string | null; currency: string; invoiceCount: number; netAmount: string; totalAmount: string; paidAmount: string; residualAmount: string }>;
}

function RevenueTab() {
  const { partnerName, projectName } = useLookups();
  const year = new Date().getFullYear();
  const [groupBy, setGroupBy] = useState<"partner" | "project">("partner");
  const [from, setFrom] = useState(`${year}-01-01`);
  const [to, setTo] = useState(`${year}-12-31`);
  const params = new URLSearchParams({ groupBy, ...(from ? { from } : {}), ...(to ? { to } : {}) }).toString();
  const { data } = useQuery<RevenueResponse>({
    queryKey: ["/api/customer-invoices/revenue", params],
    queryFn: () => invoiceApi<RevenueResponse>("GET", `/api/customer-invoices/revenue?${params}`),
  });
  return (
    <div className="space-y-4">
      <div className="flex items-end gap-3">
        <div className="space-y-1">
          <Label>Raggruppa per</Label>
          <Select value={groupBy} onValueChange={(v) => setGroupBy(v as "partner" | "project")}>
            <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="partner">Cliente</SelectItem>
              <SelectItem value="project">Progetto</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1"><Label>Dal</Label><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
        <div className="space-y-1"><Label>Al</Label><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></div>
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{groupBy === "partner" ? "Cliente" : "Progetto"}</TableHead>
            <TableHead className="text-right">Fatture</TableHead>
            <TableHead className="text-right">Imponibile</TableHead>
            <TableHead className="text-right">Totale</TableHead>
            <TableHead className="text-right">Incassato</TableHead>
            <TableHead className="text-right">Da incassare</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {(data?.rows ?? []).length === 0 && <TableRow><TableCell colSpan={6} className="text-muted-foreground text-center">Nessuna fattura nel periodo</TableCell></TableRow>}
          {(data?.rows ?? []).map((r) => (
            <TableRow key={`${r.key}-${r.currency}`}>
              <TableCell>{r.key ? (groupBy === "partner" ? partnerName(r.key) : projectName(r.key)) : "Senza progetto"}</TableCell>
              <TableCell className="text-right">{r.invoiceCount}</TableCell>
              <TableCell className="text-right">{formatMoney(r.netAmount, r.currency)}</TableCell>
              <TableCell className="text-right">{formatMoney(r.totalAmount, r.currency)}</TableCell>
              <TableCell className="text-right">{formatMoney(r.paidAmount, r.currency)}</TableCell>
              <TableCell className="text-right">{formatMoney(r.residualAmount, r.currency)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

// ---------- Pagina ----------

export default function CustomerInvoicesPage() {
  const { partnerName, orderNumber } = useLookups();
  const [statusFilter, setStatusFilter] = useState<InvoiceStatus | "all">("all");
  const [detailId, setDetailId] = useState<string | null>(null);
  const [draftOpen, setDraftOpen] = useState(false);
  const [editing, setEditing] = useState<CustomerInvoiceRow | undefined>(undefined);
  const [draftKey, setDraftKey] = useState(0);

  const { data: invoices = [], isLoading } = useQuery<CustomerInvoiceRow[]>({
    queryKey: LIST_KEY,
    queryFn: () => invoiceApi<CustomerInvoiceRow[]>("GET", "/api/customer-invoices"),
  });
  const shown = useMemo(
    () => (statusFilter === "all" ? invoices : invoices.filter((i) => i.status === statusFilter)),
    [invoices, statusFilter],
  );

  const openDraft = (inv?: CustomerInvoiceRow) => {
    setEditing(inv);
    setDraftKey((k) => k + 1); // stato del modulo pulito a ogni apertura
    setDraftOpen(true);
  };

  return (
    <div className="flex h-screen overflow-hidden">
      <Sidebar />
      <main className="flex-1 overflow-auto">
        <Header title="Fatture attive" subtitle="Fatture ai clienti, incassi e scadenzario" onNewClick={() => openDraft()} />
        <div className="p-6">
          <Tabs defaultValue="invoices">
            <TabsList>
              <TabsTrigger value="invoices">Fatture</TabsTrigger>
              <TabsTrigger value="schedule">Scadenzario</TabsTrigger>
              <TabsTrigger value="revenue">Fatturato</TabsTrigger>
            </TabsList>

            <TabsContent value="invoices" className="space-y-4">
              <div className="flex items-center gap-3">
                <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as InvoiceStatus | "all")}>
                  <SelectTrigger className="w-48"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Tutti gli stati</SelectItem>
                    {(Object.keys(INVOICE_STATUS_LABELS) as InvoiceStatus[]).map((s) => (
                      <SelectItem key={s} value={s}>{INVOICE_STATUS_LABELS[s]}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button className="ml-auto" onClick={() => openDraft()} data-testid="button-new-customer-invoice">
                  <Plus className="h-4 w-4 mr-1" /> Nuova fattura
                </Button>
              </div>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Numero</TableHead>
                    <TableHead>Cliente</TableHead>
                    <TableHead>Ordine</TableHead>
                    <TableHead>Data</TableHead>
                    <TableHead>Scadenza</TableHead>
                    <TableHead className="text-right">Totale</TableHead>
                    <TableHead className="text-right">Da incassare</TableHead>
                    <TableHead>Stato</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {isLoading && <TableRow><TableCell colSpan={8} className="text-muted-foreground">Caricamento…</TableCell></TableRow>}
                  {!isLoading && shown.length === 0 && (
                    <TableRow><TableCell colSpan={8} className="text-muted-foreground text-center">Nessuna fattura</TableCell></TableRow>
                  )}
                  {shown.map((i) => (
                    <TableRow key={i.id} className="cursor-pointer" onClick={() => setDetailId(i.id)} data-testid={`row-customer-invoice-${i.id}`}>
                      <TableCell>{i.invoiceNumber ?? <span className="text-muted-foreground">bozza</span>}</TableCell>
                      <TableCell>{partnerName(i.partnerId)}</TableCell>
                      <TableCell>{i.salesOrderId ? orderNumber(i.salesOrderId) : "-"}</TableCell>
                      <TableCell>{formatDate(i.issueDate)}</TableCell>
                      <TableCell>{formatDate(i.dueDate)}</TableCell>
                      <TableCell className="text-right">{formatMoney(i.totalAmount, i.currency)}</TableCell>
                      <TableCell className="text-right">{formatMoney(i.residualAmount, i.currency)}</TableCell>
                      <TableCell><StatusBadge status={i.status} /></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TabsContent>

            <TabsContent value="schedule"><ScheduleTab onOpen={setDetailId} /></TabsContent>
            <TabsContent value="revenue"><RevenueTab /></TabsContent>
          </Tabs>
        </div>

        <DraftDialog key={draftKey} open={draftOpen} onOpenChange={setDraftOpen} invoice={editing} />
        <DetailDialog
          invoiceId={detailId}
          onClose={() => setDetailId(null)}
          onEdit={(inv) => { setDetailId(null); openDraft(inv); }}
        />
      </main>
    </div>
  );
}
