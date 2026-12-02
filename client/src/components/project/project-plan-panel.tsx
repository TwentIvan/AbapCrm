// Scheda «Piano» del progetto (voce 416): dipendenze tra task, task bloccati, sequenza e baseline con lo scostamento
// di date e ore rispetto al piano concordato.
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { useOrganization } from "@/contexts/organization-context";
import { useToast } from "@/hooks/use-toast";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { AlertTriangle, ArrowRight, Camera, Link2, Lock, Trash2 } from "lucide-react";
import {
  VARIANCE_STATUS_LABELS,
  formatDay,
  formatDayDelta,
  formatHoursDelta,
  formatLag,
  planErrorMessage,
  planQueryKey,
  planUrl,
  type ProjectPlan,
} from "@/lib/project-plan";

interface SalesOrderOption {
  id: string;
  orderNumber: string;
  organizationId?: string;
  status?: string;
}

const NO_ORDER = "__none__";

function Stat({ label, value, hint, alert }: { label: string; value: string; hint?: string; alert?: boolean }) {
  return (
    <div className="rounded-md border p-3" title={hint}>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={`text-lg font-semibold tabular-nums ${alert ? "text-destructive" : ""}`}>{value}</div>
    </div>
  );
}

export default function ProjectPlanPanel({ projectId }: { projectId: string }) {
  const { currentOrganizationId } = useOrganization();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [baselineId, setBaselineId] = useState<string | null>(null);
  const [dep, setDep] = useState({ predecessorTaskId: "", successorTaskId: "", lagDays: "0" });
  const [baselineForm, setBaselineForm] = useState({ name: "", note: "", salesOrderId: NO_ORDER });

  const { data: plan, isLoading, error } = useQuery<ProjectPlan>({
    queryKey: planQueryKey(projectId, baselineId),
    queryFn: async () => (await apiRequest("GET", planUrl(projectId, baselineId))).json(),
    enabled: !!projectId && !!currentOrganizationId,
  });
  const { data: orders = [] } = useQuery<SalesOrderOption[]>({
    queryKey: ["/api/sales-orders"],
    enabled: !!currentOrganizationId,
  });
  const orgOrders = orders.filter((o) => !o.organizationId || o.organizationId === currentOrganizationId);

  const titles = useMemo(() => new Map((plan?.schedule.tasks ?? []).map((t) => [t.taskId, t.title])), [plan]);
  const title = (id: string) => titles.get(id) ?? "Task";

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ["/api/projects", projectId, "plan"] });
  };
  const onError = (what: string) => (e: unknown) => toast({ title: what, description: planErrorMessage(e), variant: "destructive" });

  const addDependency = useMutation({
    mutationFn: () => apiRequest("POST", "/api/task-dependencies", { ...dep, lagDays: Number(dep.lagDays || 0) }),
    onSuccess: () => {
      invalidate();
      setDep({ predecessorTaskId: "", successorTaskId: "", lagDays: "0" });
      toast({ title: "Dipendenza aggiunta" });
    },
    onError: onError("Dipendenza non aggiunta"),
  });
  const removeDependency = useMutation({
    mutationFn: (id: string) => apiRequest("DELETE", `/api/task-dependencies/${id}`),
    onSuccess: invalidate,
    onError: onError("Eliminazione non riuscita"),
  });
  const createBaseline = useMutation({
    mutationFn: () =>
      apiRequest("POST", `/api/projects/${projectId}/baselines`, {
        name: baselineForm.name,
        note: baselineForm.note,
        salesOrderId: baselineForm.salesOrderId === NO_ORDER ? null : baselineForm.salesOrderId,
      }),
    onSuccess: () => {
      setBaselineId(null);
      invalidate();
      setBaselineForm({ name: "", note: "", salesOrderId: NO_ORDER });
      toast({ title: "Baseline salvata", description: "Il piano attuale è il riferimento per lo scostamento." });
    },
    onError: onError("Baseline non salvata"),
  });
  const removeBaseline = useMutation({
    mutationFn: (id: string) => apiRequest("DELETE", `/api/projects/${projectId}/baselines/${id}`),
    onSuccess: () => {
      setBaselineId(null);
      invalidate();
    },
    onError: onError("Eliminazione non riuscita"),
  });

  if (isLoading) return <Skeleton className="h-64 w-full" />;
  if (error || !plan) {
    return <p className="text-sm text-muted-foreground" data-testid="text-plan-error">Piano del progetto non disponibile.</p>;
  }

  const { schedule, variance } = plan;
  const blocked = schedule.tasks.filter((t) => t.blocked);
  const violations = schedule.tasks.filter((t) => t.violatesSequence);
  const taskOptions = schedule.tasks;

  return (
    <div className="space-y-4" data-testid="panel-project-plan">
      <div className="grid gap-3 md:grid-cols-4">
        <Stat label="Fine pianificata" value={formatDay(schedule.plannedEnd)} hint="La scadenza più tarda dei task" />
        <Stat
          label="Fine prevista dalla sequenza"
          value={formatDay(schedule.forecastEnd)}
          hint="Con i task spostati dopo i loro predecessori"
          alert={schedule.shiftDays > 0}
        />
        <Stat label="Task bloccati" value={String(schedule.blockedCount)} hint="Con almeno un predecessore non completato" />
        <Stat
          label="Rispetto alla baseline"
          value={variance ? formatDayDelta(variance.endDeltaDays) : "—"}
          hint={variance ? `Ore: ${formatHoursDelta(variance.hoursDelta)}` : "Nessuna baseline salvata"}
          alert={!!variance && (variance.endDeltaDays ?? 0) > 0}
        />
      </div>

      {violations.length > 0 && (
        <div className="rounded-md border border-destructive/40 bg-destructive/5 p-3 space-y-1" data-testid="plan-violations">
          {violations.map((t) => (
            <p key={t.taskId} className="flex items-center gap-2 text-sm text-destructive">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              «{t.title}» inizia il {formatDay(t.plannedStart)} ma i predecessori lo consentono dal {formatDay(t.earliestStart)}
              {" "}(fine prevista {formatDay(t.forecastEnd)}, {formatDayDelta(t.shiftDays)}).
            </p>
          ))}
        </div>
      )}

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base flex items-center gap-2"><Link2 className="h-4 w-4" /> Dipendenze tra task</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid gap-2 md:grid-cols-[1fr_auto_1fr_8rem_auto] items-end">
            <div className="space-y-1">
              <Label className="text-xs">Prima finisce</Label>
              <Select value={dep.predecessorTaskId} onValueChange={(v) => setDep({ ...dep, predecessorTaskId: v })}>
                <SelectTrigger data-testid="select-dependency-predecessor"><SelectValue placeholder="Task predecessore" /></SelectTrigger>
                <SelectContent>
                  {taskOptions.map((t) => <SelectItem key={t.taskId} value={t.taskId}>{t.title}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <ArrowRight className="h-4 w-4 mb-3 text-muted-foreground" />
            <div className="space-y-1">
              <Label className="text-xs">Poi inizia</Label>
              <Select value={dep.successorTaskId} onValueChange={(v) => setDep({ ...dep, successorTaskId: v })}>
                <SelectTrigger data-testid="select-dependency-successor"><SelectValue placeholder="Task successore" /></SelectTrigger>
                <SelectContent>
                  {taskOptions.filter((t) => t.taskId !== dep.predecessorTaskId).map((t) => (
                    <SelectItem key={t.taskId} value={t.taskId}>{t.title}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs" title="Giorni di calendario dopo la fine del predecessore; negativo = anticipo">Ritardo (gg)</Label>
              <Input
                type="number"
                step={1}
                min={-365}
                max={365}
                value={dep.lagDays}
                onChange={(e) => setDep({ ...dep, lagDays: e.target.value })}
                data-testid="input-dependency-lag"
              />
            </div>
            <Button
              onClick={() => addDependency.mutate()}
              disabled={!dep.predecessorTaskId || !dep.successorTaskId || addDependency.isPending}
              data-testid="button-add-dependency"
            >
              Collega
            </Button>
          </div>

          {plan.dependencies.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nessuna dipendenza: i task non hanno un ordine di esecuzione.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Predecessore</TableHead>
                  <TableHead>Successore</TableHead>
                  <TableHead>Ritardo</TableHead>
                  <TableHead className="w-10" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {plan.dependencies.map((d) => (
                  <TableRow key={d.id} data-testid={`row-dependency-${d.id}`}>
                    <TableCell>{title(d.predecessorTaskId)}</TableCell>
                    <TableCell>{title(d.successorTaskId)}</TableCell>
                    <TableCell className="text-muted-foreground">{formatLag(d.lagDays)}</TableCell>
                    <TableCell>
                      <Button variant="ghost" size="icon" onClick={() => removeDependency.mutate(d.id)} title="Elimina la dipendenza">
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}

          {blocked.length > 0 && (
            <div className="space-y-1" data-testid="plan-blocked">
              <div className="text-sm font-medium flex items-center gap-2"><Lock className="h-4 w-4 text-orange-500" /> Task bloccati</div>
              {blocked.map((t) => (
                <p key={t.taskId} className="text-sm text-muted-foreground">
                  «{t.title}» aspetta {t.blockedBy.map((id) => `«${title(id)}»`).join(", ")}
                </p>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base flex items-center gap-2"><Camera className="h-4 w-4" /> Baseline del piano</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-sm text-muted-foreground">
            La baseline fotografa date e stime di milestone e task, di solito all'ordine del cliente: lo scostamento si misura
            sulla fine prevista dalla sequenza e sulle ore stimate.
          </p>
          <div className="grid gap-2 md:grid-cols-[1fr_1fr_1fr_auto] items-end">
            <div className="space-y-1">
              <Label className="text-xs">Nome</Label>
              <Input
                value={baselineForm.name}
                placeholder="Predefinito: ordine o data"
                onChange={(e) => setBaselineForm({ ...baselineForm, name: e.target.value })}
                data-testid="input-baseline-name"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Ordine del cliente</Label>
              <Select value={baselineForm.salesOrderId} onValueChange={(v) => setBaselineForm({ ...baselineForm, salesOrderId: v })}>
                <SelectTrigger data-testid="select-baseline-order"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_ORDER}>Nessun ordine</SelectItem>
                  {orgOrders.map((o) => <SelectItem key={o.id} value={o.id}>{o.orderNumber}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Nota</Label>
              <Input value={baselineForm.note} onChange={(e) => setBaselineForm({ ...baselineForm, note: e.target.value })} />
            </div>
            <Button onClick={() => createBaseline.mutate()} disabled={createBaseline.isPending} data-testid="button-create-baseline">
              Salva baseline
            </Button>
          </div>

          {plan.baselines.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <Label className="text-xs">Confronta con</Label>
              <Select value={plan.baseline?.id ?? ""} onValueChange={(v) => setBaselineId(v)}>
                <SelectTrigger className="w-80" data-testid="select-baseline"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {plan.baselines.map((b) => (
                    <SelectItem key={b.id} value={b.id}>
                      {b.name} · {formatDay(b.capturedAt.slice(0, 10))}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {plan.baseline && (
                <Button variant="ghost" size="sm" onClick={() => removeBaseline.mutate(plan.baseline!.id)} title="Elimina questa baseline">
                  <Trash2 className="h-4 w-4 mr-1" /> Elimina
                </Button>
              )}
              {plan.baseline?.note && <span className="text-xs text-muted-foreground">{plan.baseline.note}</span>}
            </div>
          )}

          {variance && (
            <>
              <div className="grid gap-3 md:grid-cols-4">
                <Stat label="Fine in baseline" value={formatDay(variance.baselineEnd)} />
                <Stat label="Fine prevista" value={formatDay(variance.forecastEnd)} alert={(variance.endDeltaDays ?? 0) > 0} />
                <Stat label="Ore in baseline → oggi" value={`${variance.baselineHours} → ${variance.currentHours}`} />
                <Stat label="Scostamento ore" value={formatHoursDelta(variance.hoursDelta)} alert={variance.hoursDelta > 0} />
              </div>
              <Table data-testid="table-plan-variance">
                <TableHeader>
                  <TableRow>
                    <TableHead>Voce</TableHead>
                    <TableHead>Baseline</TableHead>
                    <TableHead>Oggi (fine prevista)</TableHead>
                    <TableHead>Δ fine</TableHead>
                    <TableHead>Ore</TableHead>
                    <TableHead>Δ ore</TableHead>
                    <TableHead>Stato</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {variance.items.map((i) => (
                    <TableRow key={`${i.kind}:${i.id}`} className={i.kind === "milestone" ? "font-medium" : ""}>
                      <TableCell className={i.kind === "task" ? "pl-6" : ""}>{i.name}</TableCell>
                      <TableCell className="text-muted-foreground whitespace-nowrap">{formatDay(i.baselineStart)} – {formatDay(i.baselineEnd)}</TableCell>
                      <TableCell className="whitespace-nowrap">{formatDay(i.currentStart)} – {formatDay(i.forecastEnd)}</TableCell>
                      <TableCell className={i.late ? "text-destructive" : ""}>{formatDayDelta(i.endDeltaDays)}</TableCell>
                      <TableCell className="tabular-nums">{i.baselineHours ?? "—"} → {i.currentHours ?? "—"}</TableCell>
                      <TableCell className={(i.hoursDelta ?? 0) > 0 ? "text-destructive" : ""}>{formatHoursDelta(i.hoursDelta)}</TableCell>
                      <TableCell>
                        <Badge variant={i.status === "unchanged" ? "secondary" : "outline"}>{VARIANCE_STATUS_LABELS[i.status]}</Badge>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
