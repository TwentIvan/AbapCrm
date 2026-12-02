import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { LINK_PRE_411_ORDERED_TIME_ENTRIES_SQL, TIMESHEET_AND_RATE_AGREEMENT_ORGANIZATION_SQL } from "./billing-migrations";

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

describe("organizzazione su timesheet e accordi tariffari (punti 10 e 11 t36)", () => {
  const sql = squash(TIMESHEET_AND_RATE_AGREEMENT_ORGANIZATION_SQL);

  it("aggiunge colonne nullable in modo idempotente", () => {
    expect(sql).toContain('ALTER TABLE "timesheets" ADD COLUMN IF NOT EXISTS "organization_id" uuid REFERENCES "organizations"("id");');
    expect(sql).toContain('ALTER TABLE "rate_agreements" ADD COLUMN IF NOT EXISTS "organization_id" uuid REFERENCES "organizations"("id");');
    expect(sql).not.toMatch(/NOT NULL|DROP /);
  });

  it("riempie solo le righe ancora senza organizzazione, senza cast JSON che possono fallire", () => {
    const updates = sql.split("UPDATE ").slice(1);
    expect(updates).toHaveLength(4);
    for (const u of updates) expect(u).toMatch(/"organization_id" IS NULL/);
    expect(sql).not.toContain("::jsonb");
    expect(sql).toContain("'\"partnerId\"\\s*:\\s*\"([0-9a-fA-F-]{36})\"'");
  });

  it("la regex di grouping_values estrae l'id come farebbe Postgres", () => {
    const pattern = /'"partnerId"(.*?)'\);/.exec(TIMESHEET_AND_RATE_AGREEMENT_ORGANIZATION_SQL)![0];
    const re = new RegExp(pattern.slice(1, pattern.indexOf("');")));
    const id = "11111111-1111-4111-8111-111111111111";
    expect(re.exec(JSON.stringify({ partnerId: id, taskType: "dev" }))?.[1]).toBe(id);
    expect(re.exec('{ "partnerId" : "' + id + '" }')?.[1]).toBe(id);
    expect(re.exec(JSON.stringify({ projectId: id }))).toBeNull();
  });

  it("gira all'avvio", () => {
    expect(dbSource).toContain("safeMigrate('timesheets_rate_agreements_organization', TIMESHEET_AND_RATE_AGREEMENT_ORGANIZATION_SQL)");
  });
});
