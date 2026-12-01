// Messaggi in italiano per le risposte di errore di POST /api/sales-orders/from-timesheet.

type ErrorBody = {
  error?: string;
  alreadyOrdered?: Array<{ timeEntryId: string; salesOrderId?: string | null }>;
  unresolved?: Array<{ timeEntryId: string; projectId?: string; taskType?: string }>;
  missingTimeEntryIds?: string[];
  currencies?: string[];
};

const hours = (n: number) => (n === 1 ? "1 registrazione" : `${n} registrazioni`);

export function describeTimesheetOrderError(status: number, body: ErrorBody | null | undefined): string {
  const b = body ?? {};
  if (status === 409 && b.alreadyOrdered?.length) {
    return `${hours(b.alreadyOrdered.length)} di ore ${b.alreadyOrdered.length === 1 ? "è" : "sono"} già in un ordine: toglile dal timesheet o elimina la riga d'ordine che le contiene.`;
  }
  if (status === 422 && b.unresolved?.length) {
    return `Nessun accordo tariffario valido per ${hours(b.unresolved.length)} di ore: crea o estendi un accordo per il cliente (progetto, tipo di lavoro o risorsa) e riprova.`;
  }
  if (status === 422 && b.currencies?.length) {
    return `Le ore ricadono in accordi tariffari con valute diverse (${b.currencies.join(", ")}): crea ordini separati.`;
  }
  if (status === 404 && b.missingTimeEntryIds?.length) {
    return `${hours(b.missingTimeEntryIds.length)} di ore non ${b.missingTimeEntryIds.length === 1 ? "è" : "sono"} nell'organizzazione corrente.`;
  }
  if (status === 404) return b.error || "Cliente non trovato nell'organizzazione corrente";
  return b.error || "Errore nel creare l'ordine di vendita";
}
