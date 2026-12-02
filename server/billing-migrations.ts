// SQL delle migrazioni di dati su ore e ordini, separato da db.ts per poterlo verificare nei test.
// Tutto idempotente: gira a ogni avvio e non tocca le righe già sistemate.

/**
 * Ore ordinate prima della voce 411 (punto 4 della revisione t36): la riga d'ordine elencava le ore in
 * time_entry_ids ma l'ora non puntava alla riga. Le si collega, così non entrano in un secondo ordine e il backfill
 * della 413 le considera ordinate (quindi approvate). Va eseguito prima di quel backfill.
 */
export const LINK_PRE_411_ORDERED_TIME_ENTRIES_SQL = `
      UPDATE "time_entries" AS te SET "sales_order_item_id" = soi."id"
        FROM "sales_order_items" AS soi
        WHERE te."sales_order_item_id" IS NULL AND te."id"::text = ANY(soi."time_entry_ids");
`;
