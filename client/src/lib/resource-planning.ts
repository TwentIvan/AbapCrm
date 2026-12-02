// Voce 415: tipi ed etichette di assenze, festività, allocazioni previsionali e «quando posso iniziare».

import { apiRequest } from "@/lib/queryClient";

export type TimeOffType = "vacation" | "leave" | "sick" | "training" | "other";
export type AllocationStatus = "tentative" | "confirmed";
export type PlannerScenario = "weighted" | "confirmed" | "full";
export type UnplannedReason = "no_dates" | "missing_start" | "missing_due" | "invalid_dates";

export interface TimeOff {
  id: string;
  humanResourceId: string;
  startDate: string;
  endDate: string;
  type: TimeOffType;
  hoursPerDay: number | null;
  notes: string | null;
}

export interface Holiday {
  id: string;
  date: string;
  name: string;
  recurring: boolean;
}

export interface Allocation {
  id: string;
  humanResourceId: string | null;
  role: string | null;
  projectId: string | null;
  dealId: string | null;
  startDate: string;
  endDate: string;
  hours: number;
  status: AllocationStatus;
  notes: string | null;
}

export interface EarliestStartCandidate {
  resourceId: string;
  name: string;
  role: string;
  startDate: string | null;
  endDate: string | null;
  minFreeHoursPerWeek: number | null;
}

export interface EarliestStartResult {
  from: string;
  hoursPerWeek: number;
  weeks: number;
  scenario: PlannerScenario;
  horizonWeeks: number;
  best: EarliestStartCandidate | null;
  candidates: EarliestStartCandidate[];
}

export const TIME_OFF_LABELS: Record<TimeOffType, string> = {
  vacation: "Ferie",
  leave: "Permesso",
  sick: "Malattia",
  training: "Formazione",
  other: "Altro",
};

export const ALLOCATION_STATUS_LABELS: Record<AllocationStatus, string> = {
  tentative: "Previsionale",
  confirmed: "Confermata",
};

export const SCENARIO_LABELS: Record<PlannerScenario, string> = {
  weighted: "Pesato per probabilità",
  confirmed: "Solo confermato",
  full: "Se vinco tutte le trattative",
};

export const UNPLANNED_REASON_LABELS: Record<UnplannedReason, string> = {
  no_dates: "senza date",
  missing_start: "senza inizio",
  missing_due: "senza scadenza",
  invalid_dates: "scadenza prima dell'inizio",
};

export async function getJson<T>(url: string): Promise<T> {
  const res = await apiRequest("GET", url);
  return res.json();
}

/** Messaggio leggibile da un errore di apiRequest («409: {"error": "..."}»). */
export function apiErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  const match = raw.match(/^\d{3}: ([\s\S]*)$/);
  if (match) {
    try {
      const body = JSON.parse(match[1]);
      if (body && typeof body.error === "string") return body.error;
    } catch {
      return match[1];
    }
  }
  return raw;
}

/** Data YYYY-MM-DD in formato italiano breve (gg/mm/aaaa). */
export function formatDay(day: string | null | undefined): string {
  if (!day) return "—";
  const [y, m, d] = day.split("-");
  return `${d}/${m}/${y}`;
}
