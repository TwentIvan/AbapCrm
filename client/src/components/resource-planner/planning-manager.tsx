// Voce 415: gestione di assenze, festività dell'organizzazione, allocazioni previsionali e ricerca della prima
// data utile per un nuovo progetto, dal resource planner.

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useOrganization } from "@/contexts/organization-context";
import { apiRequest, getQueryFn } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { CalendarOff, CalendarPlus, Trash2, CheckCircle2, Search } from "lucide-react";
import {
  ALLOCATION_STATUS_LABELS,
  SCENARIO_LABELS,
  TIME_OFF_LABELS,
  apiErrorMessage,
  formatDay,
  getJson,
  type Allocation,
  type AllocationStatus,
  type EarliestStartResult,
  type Holiday,
  type PlannerScenario,
  type TimeOff,
  type TimeOffType,
} from "@/lib/resource-planning";

export interface PlannerResourceOption {
  id: string;
  name: string;
  role: string;
}

interface NamedEntity {
  id: string;
  name?: string;
  title?: string;
  stage?: string;
  probability?: number;
  isShared?: boolean;
}

export type PlanningTab = "time-off" | "holidays" | "allocations" | "earliest";

const today = () => new Date().toISOString().slice(0, 10);

function usePlanningInvalidate() {
  const queryClient = useQueryClient();
  return () => {
    queryClient.invalidateQueries({ queryKey: ["/api/resource-planner"] });
    queryClient.invalidateQueries({ queryKey: ["resource-planning"] });
  };
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <Label className="text-xs">{label}</Label>
      {children}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------

function TimeOffTab({ resources }: { resources: PlannerResourceOption[] }) {
  const { currentOrganizationId } = useOrganization();
  const { toast } = useToast();
  const invalidate = usePlanningInvalidate();
  const [form, setForm] = useState({ humanResourceId: "", startDate: today(), endDate: today(), type: "vacation" as TimeOffType, hoursPerDay: "", notes: "" });

  const { data: rows = [] } = useQuery<TimeOff[]>({
    queryKey: ["resource-planning", "time-off", currentOrganizationId],
    queryFn: () => getJson<TimeOff[]>(`/api/resource-time-off?from=${today()}`),
    enabled: !!currentOrganizationId,
  });
  const names = useMemo(() => new Map(resources.map((r) => [r.id, r.name])), [resources]);

  const create = useMutation({
    mutationFn: () =>
      apiRequest("POST", "/api/resource-time-off", {
        ...form,
        hoursPerDay: form.hoursPerDay ? Number(form.hoursPerDay) : null,
        notes: form.notes || null,
      }),
    onSuccess: () => {
      invalidate();
      setForm((f) => ({ ...f, notes: "", hoursPerDay: "" }));
      toast({ title: "Assenza registrata" });
    },
    onError: (e) => toast({ title: "Assenza non registrata", description: apiErrorMessage(e), variant: "destructive" }),
  });
  const remove = useMutation({
    mutationFn: (id: string) => apiRequest("DELETE", `/api/resource-time-off/${id}`),
    onSuccess: invalidate,
    onError: (e) => toast({ title: "Eliminazione non riuscita", description: apiErrorMessage(e), variant: "destructive" }),
  });

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3">
        <Field label="Risorsa">
          <Select value={form.humanResourceId} onValueChange={(v) => setForm({ ...form, humanResourceId: v })}>
            <SelectTrigger data-testid="time-off-resource"><SelectValue placeholder="Scegli la risorsa" /></SelectTrigger>
            <SelectContent>
              {resources.map((r) => <SelectItem key={r.id} value={r.id}>{r.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </Field>
        <Field label="Tipo">
          <Select value={form.type} onValueChange={(v) => setForm({ ...form, type: v as TimeOffType })}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              {(Object.keys(TIME_OFF_LABELS) as TimeOffType[]).map((t) => <SelectItem key={t} value={t}>{TIME_OFF_LABELS[t]}</SelectItem>)}
            </SelectContent>
          </Select>
        </Field>
        <Field label="Dal">
          <Input type="date" value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} />
        </Field>
        <Field label="Al (incluso)">
          <Input type="date" value={form.endDate} onChange={(e) => setForm({ ...form, endDate: e.target.value })} />
        </Field>
        <Field label="Ore al giorno (vuoto = giornata intera)">
          <Input type="number" min={0} max={24} step={0.5} value={form.hoursPerDay} onChange={(e) => setForm({ ...form, hoursPerDay: e.target.value })} />
        </Field>
        <Field label="Note">
          <Input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
        </Field>
      </div>
      <Button size="sm" onClick={() => create.mutate()} disabled={!form.humanResourceId || create.isPending} data-testid="time-off-save">
        <CalendarOff className="h-4 w-4 mr-1" /> Registra assenza
      </Button>

      <div className="border-t pt-3 space-y-1.5">
        <div className="text-xs font-medium text-muted-foreground">Assenze da oggi in poi</div>
        {rows.length === 0 && <p className="text-xs text-muted-foreground">Nessuna assenza registrata.</p>}
        {rows.map((t) => (
          <div key={t.id} className="flex items-center justify-between text-xs bg-muted/50 rounded px-2 py-1.5">
            <span className="flex-1 truncate">
              <span className="font-medium">{names.get(t.humanResourceId) ?? "Risorsa"}</span> · {TIME_OFF_LABELS[t.type]} · {formatDay(t.startDate)}
              {t.endDate !== t.startDate && ` → ${formatDay(t.endDate)}`}
              {t.hoursPerDay != null && ` · ${t.hoursPerDay}h/giorno`}
              {t.notes && <span className="text-muted-foreground"> · {t.notes}</span>}
            </span>
            <Button variant="ghost" size="icon" className="h-6 w-6" onClick={() => remove.mutate(t.id)} aria-label="Elimina assenza">
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </div>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------

function HolidaysTab() {
  const { currentOrganizationId } = useOrganization();
  const { toast } = useToast();
  const invalidate = usePlanningInvalidate();
  const [form, setForm] = useState({ date: today(), name: "", recurring: false });
  const [year, setYear] = useState(new Date().getFullYear());

  const { data: rows = [] } = useQuery<Holiday[]>({
    queryKey: ["resource-planning", "holidays", currentOrganizationId],
    queryFn: () => getJson<Holiday[]>("/api/organization-holidays"),
    enabled: !!currentOrganizationId,
  });

  const create = useMutation({
    mutationFn: () => apiRequest("POST", "/api/organization-holidays", form),
    onSuccess: () => {
      invalidate();
      setForm((f) => ({ ...f, name: "" }));
    },
    onError: (e) => toast({ title: "Festività non aggiunta", description: apiErrorMessage(e), variant: "destructive" }),
  });
  const national = useMutation({
    mutationFn: async () => (await apiRequest("POST", "/api/organization-holidays/national", { year })).json(),
    onSuccess: (body: { created: unknown[]; skipped: number }) => {
      invalidate();
      toast({ title: `Festività nazionali ${year}`, description: `${body.created.length} aggiunte, ${body.skipped} già presenti` });
    },
    onError: (e) => toast({ title: "Festività non aggiunte", description: apiErrorMessage(e), variant: "destructive" }),
  });
  const remove = useMutation({
    mutationFn: (id: string) => apiRequest("DELETE", `/api/organization-holidays/${id}`),
    onSuccess: invalidate,
    onError: (e) => toast({ title: "Eliminazione non riuscita", description: apiErrorMessage(e), variant: "destructive" }),
  });

  return (
    <div className="space-y-4">
      <div className="flex items-end gap-2">
        <Field label="Anno">
          <Input type="number" className="w-24" value={year} onChange={(e) => setYear(Number(e.target.value))} />
        </Field>
        <Button size="sm" variant="outline" onClick={() => national.mutate()} disabled={national.isPending} data-testid="holidays-national">
          Aggiungi festività nazionali italiane
        </Button>
      </div>
      <div className="grid grid-cols-[auto_1fr_auto_auto] items-end gap-2">
        <Field label="Data">
          <Input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
        </Field>
        <Field label="Nome">
          <Input value={form.name} placeholder="Es. Santo Patrono" onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </Field>
        <div className="flex items-center gap-1.5 pb-2">
          <Switch checked={form.recurring} onCheckedChange={(v) => setForm({ ...form, recurring: v })} id="holiday-recurring" />
          <Label htmlFor="holiday-recurring" className="text-xs">Ogni anno</Label>
        </div>
        <Button size="sm" onClick={() => create.mutate()} disabled={!form.name.trim() || create.isPending}>
          <CalendarPlus className="h-4 w-4 mr-1" /> Aggiungi
        </Button>
      </div>

      <div className="border-t pt-3 space-y-1.5">
        <div className="text-xs font-medium text-muted-foreground">Calendario dell'organizzazione (giorni non lavorativi per tutte le risorse)</div>
        {rows.length === 0 && <p className="text-xs text-muted-foreground">Nessuna festività: contano solo i fine settimana.</p>}
        {rows.map((h) => (
          <div key={h.id} className="flex items-center justify-between text-xs bg-muted/50 rounded px-2 py-1.5">
            <span className="flex-1 truncate">
              {h.recurring ? formatDay(h.date).slice(0, 5) : formatDay(h.date)} · {h.name}
              {h.recurring && <Badge variant="outline" className="ml-2 text-[9px] px-1 py-0">ogni anno</Badge>}
            </span>
            <Button variant="ghost" size="icon" className="h-6 w-6" onClick={() => remove.mutate(h.id)} aria-label="Elimina festività">
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </div>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------

function AllocationsTab({ resources }: { resources: PlannerResourceOption[] }) {
  const { currentOrganizationId } = useOrganization();
  const { toast } = useToast();
  const invalidate = usePlanningInvalidate();
  const [who, setWho] = useState<"resource" | "role">("resource");
  const [target, setTarget] = useState<"project" | "deal">("project");
  const [form, setForm] = useState({
    humanResourceId: "",
    role: "",
    projectId: "",
    dealId: "",
    startDate: today(),
    endDate: today(),
    hours: "",
    status: "tentative" as AllocationStatus,
  });

  const { data: rows = [] } = useQuery<Allocation[]>({
    queryKey: ["resource-planning", "allocations", currentOrganizationId],
    queryFn: () => getJson<Allocation[]>("/api/resource-allocations"),
    enabled: !!currentOrganizationId,
  });
  const { data: projects = [] } = useQuery<NamedEntity[]>({ queryKey: ["/api/projects"], queryFn: getQueryFn({ on401: "throw" }) });
  const { data: deals = [] } = useQuery<NamedEntity[]>({ queryKey: ["/api/deals"], queryFn: getQueryFn({ on401: "throw" }) });
  const ownProjects = useMemo(() => (Array.isArray(projects) ? projects.filter((p) => !p.isShared) : []), [projects]);
  const openDeals = useMemo(() => (Array.isArray(deals) ? deals.filter((d) => d.stage !== "lost") : []), [deals]);
  const roles = useMemo(() => Array.from(new Set(resources.map((r) => r.role))).sort(), [resources]);
  const names = useMemo(() => new Map(resources.map((r) => [r.id, r.name])), [resources]);
  const projectNames = useMemo(() => new Map(ownProjects.map((p) => [p.id, p.name ?? ""])), [ownProjects]);
  const dealById = useMemo(() => new Map(openDeals.map((d) => [d.id, d])), [openDeals]);

  const create = useMutation({
    mutationFn: () =>
      apiRequest("POST", "/api/resource-allocations", {
        humanResourceId: who === "resource" ? form.humanResourceId : null,
        role: who === "role" ? form.role : null,
        projectId: target === "project" ? form.projectId : null,
        dealId: target === "deal" ? form.dealId : null,
        startDate: form.startDate,
        endDate: form.endDate,
        hours: Number(form.hours),
        status: form.status,
      }),
    onSuccess: () => {
      invalidate();
      setForm((f) => ({ ...f, hours: "" }));
      toast({ title: "Allocazione registrata" });
    },
    onError: (e) => toast({ title: "Allocazione non registrata", description: apiErrorMessage(e), variant: "destructive" }),
  });
  const confirm = useMutation({
    mutationFn: (id: string) => apiRequest("PUT", `/api/resource-allocations/${id}`, { status: "confirmed" }),
    onSuccess: invalidate,
    onError: (e) => toast({ title: "Conferma non riuscita", description: apiErrorMessage(e), variant: "destructive" }),
  });
  const remove = useMutation({
    mutationFn: (id: string) => apiRequest("DELETE", `/api/resource-allocations/${id}`),
    onSuccess: invalidate,
    onError: (e) => toast({ title: "Eliminazione non riuscita", description: apiErrorMessage(e), variant: "destructive" }),
  });

  const ready =
    (who === "resource" ? !!form.humanResourceId : !!form.role) &&
    (target === "project" ? !!form.projectId : !!form.dealId) &&
    Number(form.hours) > 0;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3">
        <Field label="Chi">
          <div className="flex gap-2">
            <Select value={who} onValueChange={(v) => setWho(v as "resource" | "role")}>
              <SelectTrigger className="w-28"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="resource">Risorsa</SelectItem>
                <SelectItem value="role">Ruolo</SelectItem>
              </SelectContent>
            </Select>
            {who === "resource" ? (
              <Select value={form.humanResourceId} onValueChange={(v) => setForm({ ...form, humanResourceId: v })}>
                <SelectTrigger data-testid="allocation-resource"><SelectValue placeholder="Risorsa" /></SelectTrigger>
                <SelectContent>{resources.map((r) => <SelectItem key={r.id} value={r.id}>{r.name}</SelectItem>)}</SelectContent>
              </Select>
            ) : (
              <Select value={form.role} onValueChange={(v) => setForm({ ...form, role: v })}>
                <SelectTrigger><SelectValue placeholder="Ruolo" /></SelectTrigger>
                <SelectContent>{roles.map((r) => <SelectItem key={r} value={r}>{r}</SelectItem>)}</SelectContent>
              </Select>
            )}
          </div>
        </Field>
        <Field label="Su">
          <div className="flex gap-2">
            <Select value={target} onValueChange={(v) => setTarget(v as "project" | "deal")}>
              <SelectTrigger className="w-32"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="project">Progetto</SelectItem>
                <SelectItem value="deal">Trattativa</SelectItem>
              </SelectContent>
            </Select>
            {target === "project" ? (
              <Select value={form.projectId} onValueChange={(v) => setForm({ ...form, projectId: v })}>
                <SelectTrigger data-testid="allocation-project"><SelectValue placeholder="Progetto" /></SelectTrigger>
                <SelectContent>{ownProjects.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent>
              </Select>
            ) : (
              <Select value={form.dealId} onValueChange={(v) => setForm({ ...form, dealId: v })}>
                <SelectTrigger><SelectValue placeholder="Trattativa" /></SelectTrigger>
                <SelectContent>
                  {openDeals.map((d) => (
                    <SelectItem key={d.id} value={d.id}>{d.title} ({d.stage === "won" ? 100 : d.probability ?? 0}%)</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>
        </Field>
        <Field label="Dal">
          <Input type="date" value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} />
        </Field>
        <Field label="Al (incluso)">
          <Input type="date" value={form.endDate} onChange={(e) => setForm({ ...form, endDate: e.target.value })} />
        </Field>
        <Field label="Ore totali nel periodo">
          <Input type="number" min={0} step={1} value={form.hours} onChange={(e) => setForm({ ...form, hours: e.target.value })} data-testid="allocation-hours" />
        </Field>
        <Field label="Stato">
          <Select value={form.status} onValueChange={(v) => setForm({ ...form, status: v as AllocationStatus })}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="tentative">{ALLOCATION_STATUS_LABELS.tentative}</SelectItem>
              <SelectItem value="confirmed">{ALLOCATION_STATUS_LABELS.confirmed}</SelectItem>
            </SelectContent>
          </Select>
        </Field>
      </div>
      <p className="text-[11px] text-muted-foreground">
        Le ore si distribuiscono sui giorni lavorativi del periodo. Quelle su una trattativa pesano con la sua probabilità
        finché non è vinta.
      </p>
      <Button size="sm" onClick={() => create.mutate()} disabled={!ready || create.isPending} data-testid="allocation-save">
        Prenota
      </Button>

      <div className="border-t pt-3 space-y-1.5">
        <div className="text-xs font-medium text-muted-foreground">Allocazioni</div>
        {rows.length === 0 && <p className="text-xs text-muted-foreground">Nessuna allocazione.</p>}
        {rows.map((a) => {
          const deal = a.dealId ? dealById.get(a.dealId) : undefined;
          return (
            <div key={a.id} className="flex items-center justify-between text-xs bg-muted/50 rounded px-2 py-1.5 gap-2">
              <span className="flex-1 truncate">
                <span className="font-medium">{a.humanResourceId ? names.get(a.humanResourceId) ?? "Risorsa" : `Ruolo ${a.role}`}</span>
                {" · "}
                {a.projectId ? projectNames.get(a.projectId) ?? "Progetto" : `Trattativa ${deal?.title ?? ""}`}
                {deal && ` (${deal.stage === "won" ? 100 : deal.probability ?? 0}%)`} · {formatDay(a.startDate)} → {formatDay(a.endDate)} · {a.hours}h
              </span>
              <Badge variant={a.status === "confirmed" ? "default" : "outline"} className="text-[9px] px-1 py-0">
                {ALLOCATION_STATUS_LABELS[a.status]}
              </Badge>
              {a.status === "tentative" && (
                <Button variant="ghost" size="icon" className="h-6 w-6" onClick={() => confirm.mutate(a.id)} aria-label="Conferma allocazione">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                </Button>
              )}
              <Button variant="ghost" size="icon" className="h-6 w-6" onClick={() => remove.mutate(a.id)} aria-label="Elimina allocazione">
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------

function EarliestStartTab({ resources }: { resources: PlannerResourceOption[] }) {
  const { toast } = useToast();
  const [form, setForm] = useState({ hoursPerWeek: "20", weeks: "4", role: "all", from: today(), scenario: "weighted" as PlannerScenario });
  const [result, setResult] = useState<EarliestStartResult | null>(null);
  const roles = useMemo(() => Array.from(new Set(resources.map((r) => r.role))).sort(), [resources]);

  const search = useMutation({
    mutationFn: () => {
      const params = new URLSearchParams({ hoursPerWeek: form.hoursPerWeek, weeks: form.weeks, from: form.from, scenario: form.scenario });
      if (form.role !== "all") params.set("role", form.role);
      return getJson<EarliestStartResult>(`/api/resource-planner/earliest-start?${params.toString()}`);
    },
    onSuccess: setResult,
    onError: (e) => toast({ title: "Ricerca non riuscita", description: apiErrorMessage(e), variant: "destructive" }),
  });

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-3">
        <Field label="Ore a settimana">
          <Input type="number" min={1} value={form.hoursPerWeek} onChange={(e) => setForm({ ...form, hoursPerWeek: e.target.value })} data-testid="earliest-hours" />
        </Field>
        <Field label="Per quante settimane">
          <Input type="number" min={1} max={52} value={form.weeks} onChange={(e) => setForm({ ...form, weeks: e.target.value })} />
        </Field>
        <Field label="Dal">
          <Input type="date" value={form.from} onChange={(e) => setForm({ ...form, from: e.target.value })} />
        </Field>
        <Field label="Ruolo">
          <Select value={form.role} onValueChange={(v) => setForm({ ...form, role: v })}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Qualsiasi ruolo</SelectItem>
              {roles.map((r) => <SelectItem key={r} value={r}>{r}</SelectItem>)}
            </SelectContent>
          </Select>
        </Field>
        <Field label="Scenario">
          <Select value={form.scenario} onValueChange={(v) => setForm({ ...form, scenario: v as PlannerScenario })}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              {(Object.keys(SCENARIO_LABELS) as PlannerScenario[]).map((s) => <SelectItem key={s} value={s}>{SCENARIO_LABELS[s]}</SelectItem>)}
            </SelectContent>
          </Select>
        </Field>
        <div className="flex items-end">
          <Button size="sm" onClick={() => search.mutate()} disabled={search.isPending} data-testid="earliest-search">
            <Search className="h-4 w-4 mr-1" /> Cerca
          </Button>
        </div>
      </div>

      {result && (
        <div className="border-t pt-3 space-y-2">
          {result.best ? (
            <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-sm">
              Puoi iniziare il <span className="font-semibold">{formatDay(result.best.startDate)}</span> con{" "}
              <span className="font-semibold">{result.best.name}</span> ({result.best.role}): almeno {result.best.minFreeHoursPerWeek}h libere
              a settimana fino al {formatDay(result.best.endDate)}.
            </div>
          ) : (
            <div className="p-3 rounded-lg bg-destructive/10 border border-destructive/30 text-sm">
              Nessuna risorsa ha {result.hoursPerWeek}h libere a settimana per {result.weeks} settimane nelle prossime {result.horizonWeeks}.
            </div>
          )}
          <div className="space-y-1">
            {result.candidates.map((c) => (
              <div key={c.resourceId} className="flex items-center justify-between text-xs bg-muted/50 rounded px-2 py-1">
                <span>{c.name} · {c.role}</span>
                <span className="font-medium">{c.startDate ? `dal ${formatDay(c.startDate)}` : "non disponibile"}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------

export function PlanningManagerDialog({
  open,
  onOpenChange,
  resources,
  tab,
  onTabChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  resources: PlannerResourceOption[];
  tab: PlanningTab;
  onTabChange: (tab: PlanningTab) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Capacità e allocazioni</DialogTitle>
          <DialogDescription>
            Assenze e festività riducono la capacità; le allocazioni prenotano le risorse su progetti e trattative prima che
            esistano i task.
          </DialogDescription>
        </DialogHeader>
        <Tabs value={tab} onValueChange={(v) => onTabChange(v as PlanningTab)}>
          <TabsList className="grid grid-cols-4 w-full">
            <TabsTrigger value="time-off">Assenze</TabsTrigger>
            <TabsTrigger value="holidays">Festività</TabsTrigger>
            <TabsTrigger value="allocations">Allocazioni</TabsTrigger>
            <TabsTrigger value="earliest">Quando posso iniziare</TabsTrigger>
          </TabsList>
          <TabsContent value="time-off" className="pt-3"><TimeOffTab resources={resources} /></TabsContent>
          <TabsContent value="holidays" className="pt-3"><HolidaysTab /></TabsContent>
          <TabsContent value="allocations" className="pt-3"><AllocationsTab resources={resources} /></TabsContent>
          <TabsContent value="earliest" className="pt-3"><EarliestStartTab resources={resources} /></TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
