import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { LINK_PRE_411_ORDERED_TIME_ENTRIES_SQL } from "./billing-migrations";

const dbSource = readFileSync(fileURLToPath(new URL("./db.ts", import.meta.url)), "utf8");
const squash = (s: string) => s.replace(/\s+/g, " ").trim();

describe("collegamento delle ore ordinate prima della 411 (punto 4 t36)", () => {
  it("collega solo le ore senza riga d'ordine elencate in time_entry_ids di una riga", () => {
    const sql = squash(LINK_PRE_411_ORDERED_TIME_ENTRIES_SQL);
    expect(sql).toContain('UPDATE "time_entries" AS te SET "sales_order_item_id" = soi."id" FROM "sales_order_items" AS soi');
    expect(sql).toContain('te."sales_order_item_id" IS NULL');
    expect(sql).toContain('te."id"::text = ANY(soi."time_entry_ids")');
  });

  it("gira all'avvio prima del backfill della 413 che approva le ore ordinate", () => {
    const link = dbSource.indexOf("safeMigrate('time_entries_link_pre_411_orders', LINK_PRE_411_ORDERED_TIME_ENTRIES_SQL)");
    const approve = dbSource.indexOf(`WHERE "sales_order_item_id" IS NOT NULL AND "approval_status" = 'draft'`);
    const linkColumn = dbSource.indexOf(`ADD COLUMN IF NOT EXISTS "sales_order_item_id"`);
    expect(link).toBeGreaterThan(-1);
    expect(approve).toBeGreaterThan(-1);
    expect(linkColumn).toBeGreaterThan(-1);
    expect(linkColumn).toBeLessThan(link);
    expect(link).toBeLessThan(approve);
  });
});
