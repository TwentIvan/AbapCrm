// SQL delle migrazioni di dati su ore e ordini, separato da db.ts per poterlo verificare nei test.
// Tutto idempotente: gira a ogni avvio e non tocca le righe già sistemate.

/**
 * Ore ordinate prima della voce 411 (punto 4 della revisione t36): la riga d'ordine elencava le ore in
 * time_entry_ids ma l'ora non puntava alla riga. Le si collega, così non entrano in un secondo ordine e il backfill
 * della 413 le considera ordinate (quindi approvate). Va eseguito prima di quel backfill.
 */
/**
 * Organizzazione su timesheet e accordi tariffari (punti 10 e 11 della revisione t36). Colonne nullable; il backfill
 * assegna ai timesheet l'organizzazione più frequente tra le loro ore e agli accordi quella del partner, del progetto
 * o della risorsa indicati in grouping_values (letti con un'espressione regolare: un JSON non valido non blocca la
 * migrazione). Quello che non si può attribuire resta null.
 */
export const TIMESHEET_AND_RATE_AGREEMENT_ORGANIZATION_SQL = `
      ALTER TABLE "timesheets" ADD COLUMN IF NOT EXISTS "organization_id" uuid REFERENCES "organizations"("id");
      CREATE INDEX IF NOT EXISTS "timesheets_user_org_idx" ON "timesheets" ("user_id", "organization_id");
      ALTER TABLE "rate_agreements" ADD COLUMN IF NOT EXISTS "organization_id" uuid REFERENCES "organizations"("id");
      CREATE INDEX IF NOT EXISTS "rate_agreements_user_org_idx" ON "rate_agreements" ("user_id", "organization_id");

      UPDATE "timesheets" AS t SET "organization_id" = src."organization_id"
        FROM (
          SELECT DISTINCT ON (ts."id") ts."id", te."organization_id"
            FROM "timesheets" AS ts
            JOIN "time_entries" AS te ON te."id"::text = ANY(ts."time_entry_ids") AND te."user_id" = ts."user_id"
            WHERE ts."organization_id" IS NULL
            GROUP BY ts."id", te."organization_id"
            ORDER BY ts."id", count(*) DESC, te."organization_id"
        ) AS src
        WHERE t."id" = src."id" AND t."organization_id" IS NULL;

      UPDATE "rate_agreements" AS ra SET "organization_id" = p."organization_id"
        FROM "partners" AS p
        WHERE ra."organization_id" IS NULL
          AND p."id"::text = substring(ra."grouping_values" from '"partnerId"\\s*:\\s*"([0-9a-fA-F-]{36})"');
      UPDATE "rate_agreements" AS ra SET "organization_id" = pr."organization_id"
        FROM "projects" AS pr
        WHERE ra."organization_id" IS NULL
          AND pr."id"::text = substring(ra."grouping_values" from '"projectId"\\s*:\\s*"([0-9a-fA-F-]{36})"');
      UPDATE "rate_agreements" AS ra SET "organization_id" = hr."organization_id"
        FROM "human_resources" AS hr
        WHERE ra."organization_id" IS NULL
          AND hr."id"::text = substring(ra."grouping_values" from '"humanResourceId"\\s*:\\s*"([0-9a-fA-F-]{36})"');
`;

export const LINK_PRE_411_ORDERED_TIME_ENTRIES_SQL = `
      UPDATE "time_entries" AS te SET "sales_order_item_id" = soi."id"
        FROM "sales_order_items" AS soi
        WHERE te."sales_order_item_id" IS NULL AND te."id"::text = ANY(soi."time_entry_ids");
`;
