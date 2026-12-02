// Scheda «Economia» del progetto (voce 414): ricavi, costi, margine, budget consumato e stima a finire.
import { useQuery } from "@tanstack/react-query";
import { getQueryFn } from "@/lib/queryClient";
import { useOrganization } from "@/contexts/organization-context";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { AlertTriangle, Info } from "lucide-react";
import {
  ALERT_WARNINGS,
  formatHours,
  formatMoney,
  formatPercent,
  isNegative,
  type ProjectFinancials,
} from "@/lib/project-financials";

function Row({ label, value, hint, negative, strong }: { label: string; value: string; hint?: string; negative?: boolean; strong?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-1" title={hint}>
      <span className={`text-sm ${strong ? "font-medium" : "text-muted-foreground"}`}>{label}</span>
      <span className={`text-sm tabular-nums ${strong ? "font-semibold" : ""} ${negative ? "text-destructive" : ""}`}>{value}</span>
    </div>
  );
}

export default function ProjectFinancialsPanel({ projectId }: { projectId: string }) {
  const { currentOrganizationId } = useOrganization();
  const { data, isLoading, error } = useQuery<ProjectFinancials>({
    queryKey: ["/api/projects", projectId, "financials"],
    queryFn: getQueryFn({ on401: "throw" }),
    enabled: !!projectId && !!currentOrganizationId,
  });

  if (isLoading) return <Skeleton className="h-64 w-full" />;
  if (error || !data) {
    return <p className="text-sm text-muted-foreground" data-testid="text-financials-error">Economia del progetto non disponibile.</p>;
  }

  const c = data.currency;
  const money = (v: string | null) => formatMoney(v, c);
  const alerts = data.warnings.filter((w) => ALERT_WARNINGS.has(w.code));
  const notes = data.warnings.filter((w) => !ALERT_WARNINGS.has(w.code));
  const consumed = data.budget.consumedPercent;

  return (
    <div className="space-y-4" data-testid="panel-project-financials">
      {alerts.length > 0 && (
        <div className="rounded-md border border-destructive/40 bg-destructive/5 p-3 space-y-1" data-testid="financials-alerts">
          {alerts.map((w) => (
            <p key={w.code} className="flex items-center gap-2 text-sm text-destructive">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              {w.message}
            </p>
          ))}
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-3">
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm text-muted-foreground">Margine consuntivo</CardTitle></CardHeader>
          <CardContent>
            <p className={`text-2xl font-semibold tabular-nums ${isNegative(data.margin.amount) ? "text-destructive" : ""}`} data-testid="text-financials-margin">
              {money(data.margin.amount)}
            </p>
            <p className="text-xs text-muted-foreground">{formatPercent(data.margin.percent)} del ricavo consuntivato</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm text-muted-foreground">Budget consumato</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            <p className={`text-2xl font-semibold tabular-nums ${data.budget.aheadOfProgress ? "text-destructive" : ""}`} data-testid="text-financials-consumed">
              {formatPercent(consumed)}
            </p>
            {consumed !== null && <Progress value={Math.min(100, consumed)} className="h-2" />}
            <p className="text-xs text-muted-foreground">
              Avanzamento {formatPercent(data.budget.progressPercent)}
              {data.budget.progressSource === "tasks" ? " (dalle ore residue dei task)" : " (dal progetto)"}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm text-muted-foreground">Margine stimato a finire</CardTitle></CardHeader>
          <CardContent>
            <p className={`text-2xl font-semibold tabular-nums ${isNegative(data.forecast.estimatedMargin) ? "text-destructive" : ""}`} data-testid="text-financials-forecast-margin">
              {money(data.forecast.estimatedMargin)}
            </p>
            <p className="text-xs text-muted-foreground">{formatPercent(data.forecast.estimatedMarginPercent)} del ricavo stimato</p>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-base">Ricavi</CardTitle></CardHeader>
          <CardContent className="divide-y">
            <Row label="Ordinato" value={money(data.revenue.ordered)} hint="Righe d'ordine del progetto negli ordini inviati, accettati, fatturati o incassati" />
            {Number(data.revenue.orderedDraft) > 0 && <Row label="Ordini in bozza" value={money(data.revenue.orderedDraft)} />}
            <Row label="Ore fatturabili valorizzate" value={money(data.revenue.hoursValue)} hint="Ore fatturabili alla tariffa congelata (o attuale se mai congelata), senza le ore rifiutate dal cliente" />
            <Row label="di cui approvate" value={money(data.revenue.hoursValueApproved)} />
            <Row label="di cui da approvare" value={money(data.revenue.hoursValuePending)} hint="Ore in bozza o inviate al cliente, non ancora approvate" />
            <Row label="Fatturato totale" value={money(data.revenue.invoiced)} />
            <Row label="di cui a corpo e milestone" value={money(data.revenue.fixedInvoiced)} hint="Righe fatturate che non vengono da ore del timesheet" />
            <Row
              label="Ricavo consuntivato"
              value={money(data.revenue.actual)}
              strong
              hint={`Il maggiore tra ore valorizzate e fatturato, per non contare due volte le ore fatturate con righe da preventivo o libere (qui: ${data.revenue.actualSource === "invoiced" ? "fatturato" : "ore valorizzate"})`}
            />
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-base">Costi</CardTitle></CardHeader>
          <CardContent className="divide-y">
            <Row label="Costo interno (ore)" value={money(data.cost.internal)} hint="Ore al costo orario della risorsa" />
            <Row label="Fatture fornitori" value={money(data.cost.externalInvoiced)} />
            <Row label="Costo consuntivo" value={money(data.cost.actual)} strong />
            <Row label="Ordini di acquisto da fatturare" value={money(data.cost.externalCommitted)} hint="Residuo degli ordini di acquisto approvati, inviati o ricevuti" />
            {Number(data.cost.purchaseOrdersDraft) > 0 && <Row label="Ordini di acquisto in bozza" value={money(data.cost.purchaseOrdersDraft)} />}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-base">Budget e ore</CardTitle></CardHeader>
          <CardContent className="divide-y">
            <Row
              label={data.budget.source === "milestones" ? "Budget (somma delle milestone)" : "Budget"}
              value={money(data.budget.amount)}
            />
            <Row label="Ore registrate" value={formatHours(data.hours.total)} />
            <Row label="di cui fatturabili" value={formatHours(data.hours.billable)} hint="Senza le ore rifiutate dal cliente" />
            <Row label="fatturabili approvate" value={formatHours(data.hours.approvedBillable)} />
            <Row label="fatturabili da approvare" value={formatHours(data.hours.pendingBillable)} hint="In bozza o inviate al cliente" />
            {data.hours.rejectedBillable > 0 && (
              <Row label="rifiutate dal cliente" value={formatHours(data.hours.rejectedBillable)} hint="Escluse dal ricavo, incluse nel costo" negative />
            )}
            <Row label="Ore stimate dai task" value={formatHours(data.hours.estimated)} />
            <Row label="Ore residue" value={formatHours(data.hours.remaining)} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-base">Stima a finire</CardTitle></CardHeader>
          <CardContent className="divide-y">
            <Row label="Costo orario medio" value={money(data.forecast.averageCostRate)} />
            <Row label="Tariffa media" value={money(data.forecast.averageBillRate)} />
            <Row label="Costo a finire" value={money(data.forecast.costToComplete)} hint="Ore residue al costo medio + ordini di acquisto da fatturare" />
            <Row label="Ricavo a finire" value={money(data.forecast.revenueToComplete)} hint="Ore residue fatturabili alla tariffa media" />
            <Row label="Costo totale stimato" value={money(data.forecast.estimatedTotalCost)} strong />
            <Row label="Ricavo totale stimato" value={money(data.forecast.estimatedTotalRevenue)} strong hint="Almeno l'ordinato" />
            {data.forecast.budgetVariance !== null && (
              <Row label="Scostamento dal budget" value={money(data.forecast.budgetVariance)} negative={isNegative(data.forecast.budgetVariance)} />
            )}
          </CardContent>
        </Card>
      </div>

      {notes.length > 0 && (
        <div className="space-y-1" data-testid="financials-notes">
          {notes.map((w) => (
            <p key={w.code} className="flex items-center gap-2 text-xs text-muted-foreground">
              <Info className="h-3.5 w-3.5 shrink-0" />
              {w.message}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}
