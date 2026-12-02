// Approvazione del cliente e ore fatturabili di un timesheet (voce 413).
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { it } from "date-fns/locale";
import type { Timesheet, TimeEntry } from "@shared/schema";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { APPROVAL_COLORS, APPROVAL_LABELS, apiErrorMessage, billabilityOf, formatMinutes } from "@/lib/time-approval";

type Props = {
  timesheet: Timesheet;
  /** Ore dell'utente (GET /api/time-entries): si mostrano quelle del timesheet. */
  entries: TimeEntry[] | undefined;
  onChanged: () => void;
};

const todayIso = () => new Date().toISOString().slice(0, 10);

export function TimesheetApprovalPanel({ timesheet, entries, onChanged }: Props) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [dialog, setDialog] = useState<"approve" | "reject" | null>(null);
  const [approvedByName, setApprovedByName] = useState("");
  const [approvedAt, setApprovedAt] = useState(todayIso());
  const [note, setNote] = useState("");

  const ids = new Set(timesheet.timeEntryIds ?? []);
  const own = (entries ?? []).filter((e) => ids.has(e.id));
  const stats = billabilityOf(own);
  const approved = timesheet.status === "approved";

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["/api/time-entries"] });
    queryClient.invalidateQueries({ queryKey: ["/api/timesheets"] });
    onChanged();
  };

  const action = useMutation({
    mutationFn: async ({ kind, body }: { kind: "approve" | "reject" | "reopen"; body: Record<string, unknown> }) => {
      await apiRequest("POST", `/api/timesheets/${timesheet.id}/${kind}`, body);
      return kind;
    },
    onSuccess: (kind) => {
      refresh();
      setDialog(null);
      setNote("");
      toast({
        title:
          kind === "approve" ? "✓ Approvazione del cliente registrata" : kind === "reject" ? "Timesheet rifiutato dal cliente" : "Approvazione revocata",
      });
    },
    onError: (error) => {
      toast({ title: "Operazione non riuscita", description: apiErrorMessage(error, "Errore sull'approvazione"), variant: "destructive" });
    },
  });

  const toggleBillable = useMutation({
    mutationFn: async ({ id, isBillable }: { id: string; isBillable: boolean }) => {
      await apiRequest("PUT", `/api/time-entries/${id}`, { isBillable });
    },
    onSuccess: refresh,
    onError: (error) => {
      toast({ title: "Ora non modificata", description: apiErrorMessage(error, "Errore sull'ora"), variant: "destructive" });
    },
  });

  return (
    <div className="p-4 border rounded-lg mb-6 space-y-4" data-testid="timesheet-approval-panel">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h4 className="text-sm font-medium text-foreground mb-1">Ore fatturabili e approvazione del cliente</h4>
          {approved ? (
            <p className="text-xs text-muted-foreground" data-testid="text-approval-trace">
              Approvato da <strong>{timesheet.approvedByName}</strong>
              {timesheet.approvedAt ? ` il ${format(new Date(timesheet.approvedAt), "dd/MM/yyyy", { locale: it })}` : ""}
              {timesheet.approvalNote ? ` — ${timesheet.approvalNote}` : ""}
            </p>
          ) : (
            <p className="text-xs text-muted-foreground">
              Solo le ore fatturabili e approvate vanno in ordine; le ore interne o in garanzia restano fuori da sole.
              {timesheet.approvalNote ? ` Ultima nota: ${timesheet.approvalNote}` : ""}
            </p>
          )}
        </div>
        <div className="flex gap-2 shrink-0">
          {approved ? (
            <Button
              variant="outline"
              size="sm"
              disabled={action.isPending}
              onClick={() => action.mutate({ kind: "reopen", body: {} })}
              data-testid="button-reopen-approval"
            >
              Revoca approvazione
            </Button>
          ) : (
            <>
              <Button variant="outline" size="sm" onClick={() => setDialog("reject")} data-testid="button-reject-timesheet">
                Rifiutato dal cliente
              </Button>
              <Button size="sm" onClick={() => setDialog("approve")} data-testid="button-approve-timesheet">
                Registra approvazione
              </Button>
            </>
          )}
        </div>
      </div>

      <div className="grid grid-cols-4 gap-4 text-center">
        <div>
          <div className="text-lg font-semibold" data-testid="text-billability-rate">
            {stats.rate === null ? "—" : `${Math.round(stats.rate * 100)}%`}
          </div>
          <div className="text-xs text-muted-foreground">Fatturabilità</div>
        </div>
        <div>
          <div className="text-lg font-semibold">{formatMinutes(stats.billableMinutes)}</div>
          <div className="text-xs text-muted-foreground">Ore fatturabili su {formatMinutes(stats.totalMinutes)}</div>
        </div>
        <div>
          <div className="text-lg font-semibold">{formatMinutes(stats.approvedBillableMinutes)}</div>
          <div className="text-xs text-muted-foreground">Fatturabili approvate</div>
        </div>
        <div>
          <div className="text-lg font-semibold">
            {stats.value.toLocaleString("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} {stats.currency === "EUR" ? "€" : stats.currency}
          </div>
          <div className="text-xs text-muted-foreground">
            Valore alla tariffa congelata{stats.unpricedMinutes ? ` (${formatMinutes(stats.unpricedMinutes)} senza tariffa)` : ""}
          </div>
        </div>
      </div>

      {own.length > 0 && (
        <div className="border rounded-md divide-y max-h-56 overflow-y-auto">
          {own.map((entry) => {
            const locked = entry.approvalStatus === "approved" || !!entry.salesOrderItemId;
            return (
              <div key={entry.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm" data-testid={`row-entry-billing-${entry.id}`}>
                <div className="min-w-0 flex-1 truncate">
                  {format(new Date(entry.startTime), "dd/MM HH:mm", { locale: it })} · {formatMinutes(entry.duration ?? 0)}
                  {entry.description ? ` · ${entry.description}` : ""}
                </div>
                {entry.billRate && (
                  <span className="text-xs text-muted-foreground">{Number(entry.billRate).toFixed(2)} {entry.billRateCurrency ?? "EUR"}/h</span>
                )}
                <Badge variant="secondary" className={`text-xs ${APPROVAL_COLORS[entry.approvalStatus] ?? ""}`}>
                  {entry.salesOrderItemId ? "Ordinata" : APPROVAL_LABELS[entry.approvalStatus] ?? entry.approvalStatus}
                </Badge>
                <div className="flex items-center gap-2">
                  <Switch
                    checked={entry.isBillable}
                    disabled={locked || toggleBillable.isPending}
                    onCheckedChange={(checked) => toggleBillable.mutate({ id: entry.id, isBillable: checked })}
                    aria-label="Fatturabile"
                    data-testid={`switch-billable-${entry.id}`}
                  />
                  <span className="text-xs w-20">{entry.isBillable ? "Fatturabile" : "Interna"}</span>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <Dialog open={dialog !== null} onOpenChange={(o) => !o && setDialog(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{dialog === "approve" ? "Approvazione del cliente" : "Rifiuto del cliente"}</DialogTitle>
            <DialogDescription>
              {dialog === "approve"
                ? "Le ore del timesheet risultano approvate e diventano ordinabili. Durata, task e fatturabilità non si potranno più cambiare."
                : "Le ore tornano modificabili e risultano rifiutate finché non le invii di nuovo."}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            {dialog === "approve" && (
              <>
                <div className="space-y-1">
                  <Label htmlFor="approved-by-name">Chi approva per il cliente</Label>
                  <Input
                    id="approved-by-name"
                    value={approvedByName}
                    onChange={(e) => setApprovedByName(e.target.value)}
                    placeholder="Nome e cognome"
                    data-testid="input-approved-by-name"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="approved-at">Data dell'approvazione</Label>
                  <Input id="approved-at" type="date" max={todayIso()} value={approvedAt} onChange={(e) => setApprovedAt(e.target.value)} />
                </div>
              </>
            )}
            <div className="space-y-1">
              <Label htmlFor="approval-note">{dialog === "approve" ? "Nota (es. riferimento della mail)" : "Motivo"}</Label>
              <Textarea id="approval-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialog(null)}>
              Annulla
            </Button>
            <Button
              disabled={action.isPending || (dialog === "approve" && !approvedByName.trim())}
              onClick={() =>
                dialog === "approve"
                  ? action.mutate({ kind: "approve", body: { approvedByName: approvedByName.trim(), approvedAt, note: note || undefined } })
                  : action.mutate({ kind: "reject", body: { note: note || undefined } })
              }
              data-testid="button-confirm-approval"
            >
              {dialog === "approve" ? "Registra approvazione" : "Registra rifiuto"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
