// Condizioni di perimetro per organizzazione su timesheet e accordi tariffari (punti 10 e 11 della revisione t36).
// Le righe precedenti alla colonna organization_id che il backfill non ha potuto attribuire (null) restano visibili
// in tutte le organizzazioni dell'utente, come prima; quelle di un'altra organizzazione no.

import { and, eq, inArray, isNull, or, type SQL } from "drizzle-orm";
import { rateAgreements, timesheets } from "@shared/schema";

/** Accordi tariffari degli utenti indicati validi nell'organizzazione. */
export function rateAgreementsInOrganization(userIds: string | string[], organizationId: string): SQL {
  return and(
    Array.isArray(userIds) ? inArray(rateAgreements.userId, userIds) : eq(rateAgreements.userId, userIds),
    or(eq(rateAgreements.organizationId, organizationId), isNull(rateAgreements.organizationId)),
  )!;
}

/** Timesheet dell'utente nell'organizzazione. */
export function timesheetInOrganization(id: string, scope: { userId: string; organizationId: string }): SQL {
  return and(
    eq(timesheets.id, id),
    eq(timesheets.userId, scope.userId),
    or(eq(timesheets.organizationId, scope.organizationId), isNull(timesheets.organizationId)),
  )!;
}
