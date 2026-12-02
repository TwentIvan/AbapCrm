import { Pool, neonConfig } from '@neondatabase/serverless';
import { drizzle } from 'drizzle-orm/neon-serverless';
import ws from "ws";
import * as schema from "@shared/schema";
import { LINK_PRE_411_ORDERED_TIME_ENTRIES_SQL, TIMESHEET_AND_RATE_AGREEMENT_ORGANIZATION_SQL } from "./billing-migrations";

neonConfig.webSocketConstructor = ws;

if (!process.env.DATABASE_URL) {
  throw new Error(
    "DATABASE_URL must be set. Did you forget to provision a database?",
  );
}

// Configure connection pool for better performance  
export const pool = new Pool({ 
  connectionString: process.env.DATABASE_URL,
  max: 10, // Max connections in pool
  idleTimeoutMillis: 30000, // Close idle connections after 30s
  connectionTimeoutMillis: 5000, // Timeout for new connections
  maxUses: Infinity, // Allow unlimited uses per connection
  allowExitOnIdle: false, // Keep pool alive even when idle
});

pool.on('connect', (client) => {
  client.on('error', (err) => {
    console.error('[DB] Client error:', err.message);
  });
});

pool.on('error', (err, client) => {
  console.error('[DB] Pool error:', err.message);
  if (err.message?.includes('terminating connection due to administrator command') ||
      err.message?.includes('Connection terminated') ||
      (err as any).code === '57P01') {
    setTimeout(() => { testDatabaseConnection(); }, 5000);
  }
});

// Create database connection with error handling
export const db = drizzle({ client: pool, schema });

// Connection retry logic with exponential backoff
async function retryConnection(maxRetries: number = 3, baseDelay: number = 1000): Promise<boolean> {
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      const client = await pool.connect();
      console.log(`[DB] Connection successful on attempt ${attempt}`);
      client.release();
      return true;
    } catch (error) {
      console.error(`[DB] Connection attempt ${attempt} failed:`, error);
      
      if (attempt < maxRetries) {
        const delay = baseDelay * Math.pow(2, attempt - 1);
        console.log(`[DB] Retrying in ${delay}ms...`);
        await new Promise(resolve => setTimeout(resolve, delay));
      }
    }
  }
  return false;
}

// Test the connection on startup
export async function testDatabaseConnection(): Promise<boolean> {
  try {
    const client = await pool.connect();
    console.log('[DB] Database connection successful');
    client.release();
    return true;
  } catch (error) {
    console.error('[DB] Database connection failed:', error);
    
    // Try to recover with retry logic
    console.log('[DB] Attempting connection recovery...');
    const recovered = await retryConnection(3, 2000);
    
    if (recovered) {
      console.log('[DB] Database connection recovered');
      return true;
    } else {
      console.error('[DB] Database connection recovery failed');
      return false;
    }
  }
}

// Startup migrations - Safe additive SQL changes
export async function runStartupMigrations(): Promise<boolean> {
  try {
    console.log('[DB] Running startup migrations...');
    const client = await pool.connect();

    // Esegue una migrazione ISOLATA: un suo fallimento viene loggato ma NON
    // aborta le migrazioni successive (evita che un errore su una tabella
    // opzionale impedisca di crearne altre, es. hubup_jobs).
    const safeMigrate = async (label: string, sqlText: string) => {
      try {
        await client.query(sqlText);
        console.log(`[DB] ✓ ${label}`);
      } catch (e) {
        console.error(`[DB] ✗ ${label} (proseguo):`, e instanceof Error ? e.message : e);
      }
    };

    // Add new email training selection columns if they don't exist
    const migrationSQL = `
      ALTER TABLE email_training_selections
        ADD COLUMN IF NOT EXISTS signature_body_selections text[] NOT NULL DEFAULT '{}',
        ADD COLUMN IF NOT EXISTS signature_header_selections text[] NOT NULL DEFAULT '{}',
        ADD COLUMN IF NOT EXISTS mail_thread_selections jsonb NOT NULL DEFAULT '[]'::jsonb;
    `;
    
    await client.query(migrationSQL);
    console.log('[DB] ✓ Email training selection columns added successfully');

    // Add organization_id to vpn_connections if missing
    await client.query(`
      ALTER TABLE vpn_connections
        ADD COLUMN IF NOT EXISTS organization_id uuid REFERENCES organizations(id);
    `);
    console.log('[DB] ✓ vpn_connections.organization_id ensured');

    // Migration 0004: proposal token tracking
    await client.query(`
      ALTER TABLE "proposals" ADD COLUMN IF NOT EXISTS "prompt_tokens" integer;
      ALTER TABLE "proposals" ADD COLUMN IF NOT EXISTS "completion_tokens" integer;
      ALTER TABLE "proposals" ADD COLUMN IF NOT EXISTS "model_key" text;
    `);
    console.log('[DB] ✓ proposals token columns ensured');

    // Migration 0005: proposal estimated tokens
    await client.query(`
      ALTER TABLE "proposals" ADD COLUMN IF NOT EXISTS "estimate_tokens_min" integer;
      ALTER TABLE "proposals" ADD COLUMN IF NOT EXISTS "estimate_tokens_max" integer;
    `);
    console.log('[DB] ✓ proposals estimated token columns ensured');

    // Migration 0006: catalog launch defaults
    await client.query(`
      ALTER TABLE "mcp_catalog" ADD COLUMN IF NOT EXISTS "default_launch_command" text;
      ALTER TABLE "mcp_catalog" ADD COLUMN IF NOT EXISTS "default_launch_args" jsonb DEFAULT '[]';
    `);
    console.log('[DB] ✓ mcp_catalog launch defaults ensured');

    // Migration 0007: SAProuter string
    await client.query(`
      ALTER TABLE "sap_systems" ADD COLUMN IF NOT EXISTS "sap_router_string" text;
    `);
    console.log('[DB] ✓ sap_systems.sap_router_string ensured');

    // Migration 0008: project stakeholders (project_contacts)
    await client.query(`
      DO $$ BEGIN
        CREATE TYPE "stakeholder_role" AS ENUM ('informed', 'approver', 'responsible', 'reviewer');
      EXCEPTION WHEN duplicate_object THEN null; END $$;

      CREATE TABLE IF NOT EXISTS "project_contacts" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "project_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
        "contact_id" uuid NOT NULL REFERENCES "contacts"("id") ON DELETE CASCADE,
        "role" "stakeholder_role" NOT NULL DEFAULT 'informed',
        "notify" boolean NOT NULL DEFAULT true,
        "notes" text,
        "user_id" uuid NOT NULL REFERENCES "users"("id"),
        "organization_id" uuid NOT NULL REFERENCES "organizations"("id"),
        "source_message_ids" text[] DEFAULT '{}',
        "created_at" timestamp NOT NULL DEFAULT now(),
        "updated_at" timestamp NOT NULL DEFAULT now()
      );
      CREATE UNIQUE INDEX IF NOT EXISTS "project_contacts_project_contact_idx" ON "project_contacts" ("project_id", "contact_id");
    `);
    console.log('[DB] ✓ project_contacts table ensured');

    // Migration 0009: stakeholder notifications
    await client.query(`
      DO $$ BEGIN
        CREATE TYPE "notification_status" AS ENUM ('pending', 'sent', 'dismissed');
      EXCEPTION WHEN duplicate_object THEN null; END $$;
      DO $$ BEGIN
        CREATE TYPE "notification_channel" AS ENUM ('in_app', 'email_draft', 'email_sent');
      EXCEPTION WHEN duplicate_object THEN null; END $$;

      CREATE TABLE IF NOT EXISTS "notifications" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "organization_id" uuid NOT NULL REFERENCES "organizations"("id"),
        "user_id" uuid NOT NULL REFERENCES "users"("id"),
        "project_id" uuid REFERENCES "projects"("id") ON DELETE CASCADE,
        "contact_id" uuid REFERENCES "contacts"("id") ON DELETE SET NULL,
        "event_type" text NOT NULL,
        "stakeholder_role" "stakeholder_role",
        "channel" "notification_channel" NOT NULL DEFAULT 'in_app',
        "status" "notification_status" NOT NULL DEFAULT 'pending',
        "subject" text,
        "body" text,
        "payload" jsonb,
        "created_at" timestamp NOT NULL DEFAULT now(),
        "updated_at" timestamp NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS "notifications_project_idx" ON "notifications" ("project_id");
      CREATE INDEX IF NOT EXISTS "notifications_status_idx" ON "notifications" ("organization_id", "status");
    `);
    console.log('[DB] ✓ notifications table ensured');

    // Migration 0010: generic, entity-agnostic workflows table
    // (supersedes the earlier project-specific project_workflows)
    await client.query(`
      DROP TABLE IF EXISTS "project_workflows";

      DO $$ BEGIN
        CREATE TYPE "workflow_config_status" AS ENUM ('draft', 'active', 'inactive');
      EXCEPTION WHEN duplicate_object THEN null; END $$;

      CREATE TABLE IF NOT EXISTS "workflows" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "organization_id" uuid NOT NULL REFERENCES "organizations"("id"),
        "user_id" uuid NOT NULL REFERENCES "users"("id"),
        "name" text NOT NULL,
        "description" text,
        "entity_type" text NOT NULL,
        "entity_id" uuid,
        "trigger_event" text NOT NULL,
        "trigger_config" jsonb,
        "conditions" jsonb,
        "actors" jsonb DEFAULT '[]',
        "actions" jsonb DEFAULT '[]',
        "channel" "notification_channel" NOT NULL DEFAULT 'email_draft',
        "status" "workflow_config_status" NOT NULL DEFAULT 'draft',
        "source_message_ids" text[] DEFAULT '{}',
        "created_at" timestamp NOT NULL DEFAULT now(),
        "updated_at" timestamp NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS "workflows_entity_idx" ON "workflows" ("organization_id", "entity_type");
    `);
    console.log('[DB] ✓ workflows table ensured');

    // Migration 0011: reassign data stranded under the legacy hardcoded "default"
    // org to each owner's Personal org (only when the owner isn't a member of that
    // legacy org — i.e. truly orphaned rows that were invisible everywhere).
    const LEGACY_ORG = '4ca22699-5fd4-4030-8bb5-4e7cef9ce8be';
    for (const tbl of ['sap_systems', 'vpn_connections']) {
      await client.query(`
        UPDATE "${tbl}" t
        SET organization_id = pers.org_id, updated_at = now()
        FROM (
          SELECT uo.user_id, uo.organization_id AS org_id
          FROM user_organizations uo
          JOIN organizations o ON o.id = uo.organization_id
          WHERE o.name = 'Personal'
        ) pers
        WHERE t.user_id = pers.user_id
          AND t.organization_id = '${LEGACY_ORG}'
          AND NOT EXISTS (
            SELECT 1 FROM user_organizations uo2
            WHERE uo2.user_id = t.user_id AND uo2.organization_id = t.organization_id
          );
      `);
    }
    console.log('[DB] ✓ orphaned sap_systems/vpn_connections reassigned to Personal org');

    // Migration 0012: The Hub Up connection discovery (Modulo F)
    await client.query(`
      DO $$ BEGIN CREATE TYPE "connection_method_kind" AS ENUM ('vpn','vdi','hypervisor','rdp','sap_gui','direct','unknown'); EXCEPTION WHEN duplicate_object THEN null; END $$;
      DO $$ BEGIN CREATE TYPE "connection_method_role" AS ENUM ('reachability','customer_tunnel'); EXCEPTION WHEN duplicate_object THEN null; END $$;

      CREATE TABLE IF NOT EXISTS "connection_method_signatures" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "organization_id" uuid REFERENCES "organizations"("id"),
        "signature_id" text NOT NULL,
        "kind" "connection_method_kind" NOT NULL DEFAULT 'vpn',
        "role" "connection_method_role",
        "os_list" text[] DEFAULT '{}',
        "detect" jsonb,
        "connect" jsonb,
        "enabled" boolean NOT NULL DEFAULT true,
        "created_at" timestamp NOT NULL DEFAULT now(),
        "updated_at" timestamp NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS "conn_method_sig_org_idx" ON "connection_method_signatures" ("organization_id","signature_id");

      CREATE TABLE IF NOT EXISTS "discovered_connection_methods" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "user_id" uuid NOT NULL REFERENCES "users"("id"),
        "organization_id" uuid NOT NULL REFERENCES "organizations"("id"),
        "method_id" text NOT NULL,
        "kind" "connection_method_kind" NOT NULL DEFAULT 'unknown',
        "role" "connection_method_role",
        "os" text,
        "hostname" text,
        "installed" boolean NOT NULL DEFAULT false,
        "configured" boolean NOT NULL DEFAULT false,
        "connected" boolean NOT NULL DEFAULT false,
        "version" text,
        "profiles" text[] DEFAULT '{}',
        "evidence" text[] DEFAULT '{}',
        "last_probed_at" timestamp NOT NULL DEFAULT now(),
        "created_at" timestamp NOT NULL DEFAULT now(),
        "updated_at" timestamp NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS "discovered_conn_methods_user_host_idx" ON "discovered_connection_methods" ("user_id","hostname");
      CREATE UNIQUE INDEX IF NOT EXISTS "discovered_conn_methods_user_host_method_idx" ON "discovered_connection_methods" ("user_id","hostname","method_id");
    `);
    console.log('[DB] ✓ connection discovery tables (Modulo F) ensured');

    // Migration 0013: vpn_connections.role + methodId (Hub Up readiness planning)
    await client.query(`
      ALTER TABLE "vpn_connections" ADD COLUMN IF NOT EXISTS "role" text NOT NULL DEFAULT 'customer_tunnel';
      ALTER TABLE "vpn_connections" ADD COLUMN IF NOT EXISTS "method_id" text;
    `);
    // Seed: SonicWall connections are reachability tunnels (open the corporate net).
    await client.query(`
      UPDATE "vpn_connections"
      SET role = 'reachability'
      WHERE role <> 'reachability'
        AND (
          lower(name) LIKE '%sonicwall%'
          OR lower(coalesce(method_id,'')) IN ('sonicwall_netextender','sonicwall_mobile_connect','sonicwall_cse')
          OR lower(coalesce(connection_type,'')) LIKE '%sonicwall%'
        );
    `);
    console.log('[DB] ✓ vpn_connections.role/method_id ensured + SonicWall reachability seed');

    // Migration 0015: vpn_systems.vpn_software_id ora è il methodId del probe
    // (testo, es. "sonicwall_cse"), non più una FK verso il catalogo statico
    // vpn_software. Tutto il software VPN viene dal probe Hub Up. Rimuoviamo il
    // vincolo FK e convertiamo la colonna a text (idempotente).
    await safeMigrate('vpn_systems.vpn_software_id migrated to probe methodId (text, no FK)', `
      DO $$
      DECLARE fk_name text;
      BEGIN
        -- to_regclass() ritorna NULL (non solleva) se la tabella non esiste:
        -- così la migrazione non aborta su DB dove vpn_systems non c'è mai stato.
        -- Niente RETURN dentro il DO: tutto il corpo è avvolto in un IF.
        IF to_regclass('public.vpn_systems') IS NOT NULL THEN
          SELECT conname INTO fk_name
            FROM pg_constraint
            WHERE conrelid = 'vpn_systems'::regclass
              AND contype = 'f'
              AND conkey = ARRAY[(
                SELECT attnum FROM pg_attribute
                WHERE attrelid = 'vpn_systems'::regclass AND attname = 'vpn_software_id'
              )];
          IF fk_name IS NOT NULL THEN
            EXECUTE format('ALTER TABLE vpn_systems DROP CONSTRAINT %I', fk_name);
          END IF;
          ALTER TABLE vpn_systems ALTER COLUMN vpn_software_id DROP NOT NULL;
          ALTER TABLE vpn_systems ALTER COLUMN vpn_software_id TYPE text USING vpn_software_id::text;
        END IF;
      END $$;
    `);

    // Migration 0014: module_runs audit sink (Hub Up bootstrap prod-phase; never stores secrets)
    await safeMigrate('module_runs table ensured', `
      CREATE TABLE IF NOT EXISTS "module_runs" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "user_id" uuid REFERENCES "users"("id"),
        "organization_id" uuid REFERENCES "organizations"("id"),
        "module" text NOT NULL,
        "version" text,
        "sha256" text,
        "operator" text,
        "exit_code" integer,
        "created_at" timestamp NOT NULL DEFAULT now()
      );
    `);

    // Migration 0016: hubup_jobs — coda per lo scan server-triggered. L'app
    // accoda un job, il companion sul Mac lo pesca (polling outbound) ed esegue.
    await safeMigrate('hubup_jobs table ensured', `
      CREATE TABLE IF NOT EXISTS "hubup_jobs" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "user_id" uuid NOT NULL REFERENCES "users"("id"),
        "organization_id" uuid REFERENCES "organizations"("id"),
        "module" text NOT NULL DEFAULT 'discovery-mac',
        "status" text NOT NULL DEFAULT 'queued',
        "hostname" text,
        "methods_count" integer,
        "error" text,
        "requested_at" timestamp NOT NULL DEFAULT now(),
        "claimed_at" timestamp,
        "finished_at" timestamp
      );
      CREATE INDEX IF NOT EXISTS "hubup_jobs_user_status_idx" ON "hubup_jobs" ("user_id","status");
    `);

    // Migration 0017: hubup_companions — heartbeat del companion (per capire se
    // è mai stato installato e se è online, così il click sulla scansione può
    // proporre l'installazione).
    await safeMigrate('hubup_companions table ensured', `
      CREATE TABLE IF NOT EXISTS "hubup_companions" (
        "user_id" uuid PRIMARY KEY REFERENCES "users"("id"),
        "hostname" text,
        "last_seen_at" timestamp NOT NULL DEFAULT now()
      );
    `);

    // Migration 0020: recupero entità del flusso proposte finite in org di cui
    // l'owner NON è membro (header stale/org legacy al momento dell'analisi):
    // erano invisibili in ogni lista. Riassegnate alla Personal org dell'owner.
    for (const tbl of ['projects', 'tasks', 'partners', 'contacts', 'proposals']) {
      await safeMigrate(`orphaned ${tbl} reassigned to owner Personal org`, `
        UPDATE "${tbl}" t
        SET organization_id = pers.org_id
        FROM (
          SELECT uo.user_id, uo.organization_id AS org_id
          FROM user_organizations uo
          JOIN organizations o ON o.id = uo.organization_id
          WHERE o.name = 'Personal'
        ) pers
        WHERE t.user_id = pers.user_id
          AND t.organization_id IS NOT NULL
          AND NOT EXISTS (
            SELECT 1 FROM user_organizations uo2
            WHERE uo2.user_id = t.user_id AND uo2.organization_id = t.organization_id
          );
      `);
    }

    // Migration 0019: hubup_jobs.payload/result — job "connect" (avvio task):
    // il server accoda il piano di passi, il companion lo esegue e riporta
    // l'esito per passo.
    await safeMigrate('hubup_jobs payload/result ensured', `
      ALTER TABLE "hubup_jobs" ADD COLUMN IF NOT EXISTS "payload" jsonb;
      ALTER TABLE "hubup_jobs" ADD COLUMN IF NOT EXISTS "result" jsonb;
    `);

    // Migration 0018: hubup_enroll_tokens — credenziale del companion generata
    // dalla UI (Bearer), così non si digitano password sul Mac.
    await safeMigrate('hubup_enroll_tokens table ensured', `
      CREATE TABLE IF NOT EXISTS "hubup_enroll_tokens" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "token" text NOT NULL UNIQUE,
        "user_id" uuid NOT NULL REFERENCES "users"("id"),
        "organization_id" uuid REFERENCES "organizations"("id"),
        "label" text,
        "revoked" boolean NOT NULL DEFAULT false,
        "created_at" timestamp NOT NULL DEFAULT now(),
        "last_used_at" timestamp,
        "expires_at" timestamp
      );
    `);

    // Token personali per l'API (`thu_…`): solo hash, con scadenza e revoca.
    await safeMigrate('api_tokens', `
      CREATE TABLE IF NOT EXISTS "api_tokens" (
        "id" serial PRIMARY KEY,
        "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
        "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
        "name" text NOT NULL,
        "token_hash" text NOT NULL UNIQUE,
        "prefix" text NOT NULL,
        "created_at" timestamp DEFAULT now(),
        "expires_at" timestamp NOT NULL,
        "revoked_at" timestamp,
        "last_used_at" timestamp
      );
      CREATE INDEX IF NOT EXISTS "api_tokens_user_idx" ON "api_tokens" ("user_id");
    `);

    // Ambito «tutte le mie organizzazioni»: organization_id null. Additiva e idempotente.
    await safeMigrate('api_tokens_organization_nullable', `
      ALTER TABLE "api_tokens" ALTER COLUMN "organization_id" DROP NOT NULL;
    `);

    // Registro delle esecuzioni di agenti esterni sul task (POST/GET /api/tasks/:id/agent-runs).
    await safeMigrate('task_agent_runs', `
      CREATE TABLE IF NOT EXISTS "task_agent_runs" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "task_id" uuid NOT NULL REFERENCES "tasks"("id") ON DELETE CASCADE,
        "organization_id" uuid NOT NULL REFERENCES "organizations"("id"),
        "user_id" uuid NOT NULL REFERENCES "users"("id"),
        "agent" text NOT NULL,
        "external_run_id" text,
        "status" text NOT NULL,
        "outcome" text,
        "detail" text,
        "links" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "started_at" timestamp,
        "finished_at" timestamp,
        "created_at" timestamp NOT NULL DEFAULT now(),
        "updated_at" timestamp NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS "task_agent_runs_task_idx" ON "task_agent_runs" ("task_id", "created_at");
      CREATE UNIQUE INDEX IF NOT EXISTS "task_agent_runs_external_run_idx" ON "task_agent_runs" ("task_id", "external_run_id");
    `);

    // Obblighi dichiarativi dell'organizzazione (GET /api/obligations). Additiva e idempotente.
    await safeMigrate('organization_obligations', `
      CREATE TABLE IF NOT EXISTS "organization_obligations" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
        "code" text NOT NULL,
        "name" text NOT NULL,
        "description" text,
        "authority" text,
        "frequency" text NOT NULL,
        "due_rule" text,
        "next_due_date" date,
        "active" boolean NOT NULL DEFAULT true,
        "created_at" timestamp NOT NULL DEFAULT now(),
        "updated_at" timestamp NOT NULL DEFAULT now()
      );
      CREATE UNIQUE INDEX IF NOT EXISTS "organization_obligations_org_code_idx" ON "organization_obligations" ("organization_id", "code");
      CREATE INDEX IF NOT EXISTS "organization_obligations_org_due_idx" ON "organization_obligations" ("organization_id", "next_due_date");
    `);

    // Registro delle esecuzioni di un obbligo (POST/GET /api/obligations/:id/runs). Additiva e idempotente.
    await safeMigrate('organization_obligation_runs', `
      CREATE TABLE IF NOT EXISTS "organization_obligation_runs" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "obligation_id" uuid NOT NULL REFERENCES "organization_obligations"("id") ON DELETE CASCADE,
        "organization_id" uuid NOT NULL REFERENCES "organizations"("id"),
        "user_id" uuid NOT NULL REFERENCES "users"("id"),
        "period" text NOT NULL,
        "due_date" date,
        "agent" text,
        "external_run_id" text,
        "status" text NOT NULL,
        "outcome" text,
        "detail" text,
        "protocol" text,
        "links" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "started_at" timestamp,
        "finished_at" timestamp,
        "created_at" timestamp NOT NULL DEFAULT now(),
        "updated_at" timestamp NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS "organization_obligation_runs_obligation_idx" ON "organization_obligation_runs" ("obligation_id", "created_at");
      CREATE UNIQUE INDEX IF NOT EXISTS "organization_obligation_runs_external_run_idx" ON "organization_obligation_runs" ("obligation_id", "external_run_id");
    `);

    // Audit delle scritture fatte con un token API (mai corpo né query string). Additiva e idempotente.
    await safeMigrate('api_token_write_audit', `
      CREATE TABLE IF NOT EXISTS "api_token_write_audit" (
        "id" serial PRIMARY KEY,
        "token_id" integer NOT NULL REFERENCES "api_tokens"("id") ON DELETE CASCADE,
        "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
        "organization_id" uuid REFERENCES "organizations"("id") ON DELETE SET NULL,
        "method" text NOT NULL,
        "path" text NOT NULL,
        "status_code" integer NOT NULL,
        "duration_ms" integer NOT NULL,
        "ip_address" text,
        "user_agent" text,
        "created_at" timestamp DEFAULT now() NOT NULL
      );
      CREATE INDEX IF NOT EXISTS "api_token_write_audit_token_idx" ON "api_token_write_audit" ("token_id", "id");
      CREATE INDEX IF NOT EXISTS "api_token_write_audit_org_idx" ON "api_token_write_audit" ("organization_id", "created_at");
    `);

    // Ordine da timesheet (voce 411): aliquota IVA dell'organizzazione con eccezione sul partner e collegamento
    // dell'ora alla riga d'ordine, così la stessa ora non finisce in due ordini. Additiva e idempotente.
    await safeMigrate('timesheet_order_vat_and_time_entry_link', `
      ALTER TABLE "organizations" ADD COLUMN IF NOT EXISTS "default_vat_rate" numeric(5, 2) NOT NULL DEFAULT 22.00;
      ALTER TABLE "partners" ADD COLUMN IF NOT EXISTS "vat_rate" numeric(5, 2);
      ALTER TABLE "time_entries" ADD COLUMN IF NOT EXISTS "sales_order_item_id" uuid
        REFERENCES "sales_order_items"("id") ON DELETE SET NULL;
      CREATE INDEX IF NOT EXISTS "time_entries_sales_order_item_idx" ON "time_entries" ("sales_order_item_id");
    `);

    // Fatture attive e incassi (voce 412): registro delle fatture emesse dal gestionale fiscale, righe collegate a
    // righe d'ordine o milestone, incassi parziali. Additiva e idempotente.
    await safeMigrate('customer_invoices_and_payments', `
      DO $$ BEGIN
        CREATE TYPE "customer_invoice_status" AS ENUM ('draft', 'issued', 'paid', 'overdue', 'cancelled');
      EXCEPTION WHEN duplicate_object THEN null; END $$;

      CREATE TABLE IF NOT EXISTS "customer_invoices" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "user_id" uuid NOT NULL REFERENCES "users"("id"),
        "organization_id" uuid NOT NULL REFERENCES "organizations"("id"),
        "partner_id" uuid NOT NULL REFERENCES "partners"("id"),
        "sales_order_id" uuid REFERENCES "sales_orders"("id") ON DELETE SET NULL,
        "project_id" uuid REFERENCES "projects"("id") ON DELETE SET NULL,
        "invoice_number" text,
        "fiscal_year" integer,
        "sequence" integer,
        "external_reference" text,
        "status" "customer_invoice_status" NOT NULL DEFAULT 'draft',
        "issue_date" date NOT NULL,
        "due_date" date NOT NULL,
        "subtotal" numeric(12, 2) NOT NULL DEFAULT 0.00,
        "tax_amount" numeric(12, 2) NOT NULL DEFAULT 0.00,
        "total_amount" numeric(12, 2) NOT NULL DEFAULT 0.00,
        "paid_amount" numeric(12, 2) NOT NULL DEFAULT 0.00,
        "currency" text NOT NULL DEFAULT 'EUR',
        "description" text,
        "notes" text,
        "issued_at" timestamp,
        "issued_by" uuid REFERENCES "users"("id"),
        "paid_at" date,
        "cancelled_at" timestamp,
        "created_at" timestamp NOT NULL DEFAULT now(),
        "updated_at" timestamp NOT NULL DEFAULT now()
      );
      CREATE UNIQUE INDEX IF NOT EXISTS "customer_invoices_org_year_number_idx"
        ON "customer_invoices" ("organization_id", "fiscal_year", "invoice_number");
      CREATE INDEX IF NOT EXISTS "customer_invoices_org_status_idx" ON "customer_invoices" ("organization_id", "status");
      CREATE INDEX IF NOT EXISTS "customer_invoices_sales_order_idx" ON "customer_invoices" ("sales_order_id");

      CREATE TABLE IF NOT EXISTS "customer_invoice_items" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "customer_invoice_id" uuid NOT NULL REFERENCES "customer_invoices"("id") ON DELETE CASCADE,
        "line_number" integer NOT NULL,
        "description" text NOT NULL,
        "quantity" numeric(10, 2) NOT NULL,
        "unit_price" numeric(12, 2) NOT NULL,
        "vat_rate" numeric(5, 2) NOT NULL,
        "line_total" numeric(12, 2) NOT NULL,
        "tax_amount" numeric(12, 2) NOT NULL,
        "sales_order_item_id" uuid REFERENCES "sales_order_items"("id") ON DELETE SET NULL,
        "milestone_id" uuid REFERENCES "project_milestones"("id") ON DELETE SET NULL,
        "project_id" uuid REFERENCES "projects"("id") ON DELETE SET NULL,
        "created_at" timestamp NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS "customer_invoice_items_invoice_idx" ON "customer_invoice_items" ("customer_invoice_id");
      CREATE INDEX IF NOT EXISTS "customer_invoice_items_order_item_idx" ON "customer_invoice_items" ("sales_order_item_id");
      CREATE INDEX IF NOT EXISTS "customer_invoice_items_milestone_idx" ON "customer_invoice_items" ("milestone_id");

      CREATE TABLE IF NOT EXISTS "customer_payments" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "organization_id" uuid NOT NULL REFERENCES "organizations"("id"),
        "user_id" uuid NOT NULL REFERENCES "users"("id"),
        "customer_invoice_id" uuid NOT NULL REFERENCES "customer_invoices"("id") ON DELETE CASCADE,
        "amount" numeric(12, 2) NOT NULL,
        "payment_date" date NOT NULL,
        "method" text,
        "reference" text,
        "notes" text,
        "created_at" timestamp NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS "customer_payments_invoice_idx" ON "customer_payments" ("customer_invoice_id");
    `);

    // Ore ordinate prima della voce 411: collegate alla loro riga d'ordine prima del backfill della 413 che approva le
    // ore ordinate (punto 4 della revisione t36). Idempotente.
    await safeMigrate('time_entries_link_pre_411_orders', LINK_PRE_411_ORDERED_TIME_ENTRIES_SQL);

    // Ore fatturabili, approvazione e tariffa congelata (voce 413). Additiva e idempotente.
    // ADD VALUE a parte: un nuovo valore di enum non si può usare nella stessa transazione che lo aggiunge.
    await safeMigrate('timesheet_status_approved', `
      ALTER TYPE "timesheet_status" ADD VALUE IF NOT EXISTS 'approved';
    `);
    await safeMigrate('time_entries_billing_and_approval', `
      DO $$ BEGIN
        CREATE TYPE "time_approval_status" AS ENUM ('draft', 'submitted', 'approved', 'rejected');
      EXCEPTION WHEN duplicate_object THEN null; END $$;

      ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "is_billable" boolean NOT NULL DEFAULT true;
      ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "is_billable" boolean;
      ALTER TABLE "human_resources" ADD COLUMN IF NOT EXISTS "hourly_cost" numeric(10, 2);

      ALTER TABLE "time_entries" ADD COLUMN IF NOT EXISTS "is_billable" boolean NOT NULL DEFAULT true;
      ALTER TABLE "time_entries" ADD COLUMN IF NOT EXISTS "approval_status" "time_approval_status" NOT NULL DEFAULT 'draft';
      ALTER TABLE "time_entries" ADD COLUMN IF NOT EXISTS "approved_at" timestamp;
      ALTER TABLE "time_entries" ADD COLUMN IF NOT EXISTS "bill_rate" numeric(10, 2);
      ALTER TABLE "time_entries" ADD COLUMN IF NOT EXISTS "bill_rate_currency" text;
      ALTER TABLE "time_entries" ADD COLUMN IF NOT EXISTS "rate_agreement_id" uuid
        REFERENCES "rate_agreements"("id") ON DELETE SET NULL;
      ALTER TABLE "time_entries" ADD COLUMN IF NOT EXISTS "rate_partner_id" uuid;
      ALTER TABLE "time_entries" ADD COLUMN IF NOT EXISTS "cost_rate" numeric(10, 2);
      ALTER TABLE "time_entries" ADD COLUMN IF NOT EXISTS "rates_frozen_at" timestamp;
      CREATE INDEX IF NOT EXISTS "time_entries_approval_idx" ON "time_entries" ("organization_id", "approval_status");

      ALTER TABLE "timesheets" ADD COLUMN IF NOT EXISTS "approved_at" timestamp;
      ALTER TABLE "timesheets" ADD COLUMN IF NOT EXISTS "approved_by_name" text;
      ALTER TABLE "timesheets" ADD COLUMN IF NOT EXISTS "approved_by_user_id" uuid REFERENCES "users"("id");
      ALTER TABLE "timesheets" ADD COLUMN IF NOT EXISTS "approval_note" text;

      -- Le ore già ordinate prima della voce 413 erano state accettate: risultano approvate.
      UPDATE "time_entries" SET "approval_status" = 'approved', "approved_at" = COALESCE("approved_at", "updated_at")
        WHERE "sales_order_item_id" IS NOT NULL AND "approval_status" = 'draft';
    `);

    // Organizzazione su timesheet e accordi tariffari (punti 10 e 11 della revisione t36). Additiva e idempotente.
    await safeMigrate('timesheets_rate_agreements_organization', TIMESHEET_AND_RATE_AGREEMENT_ORGANIZATION_SQL);

    // Assenze, festività e allocazioni previsionali (voce 415). Additiva e idempotente.
    await safeMigrate('resource_time_off_holidays_allocations', `
      DO $$ BEGIN
        CREATE TYPE "time_off_type" AS ENUM ('vacation', 'leave', 'sick', 'training', 'other');
      EXCEPTION WHEN duplicate_object THEN null; END $$;
      DO $$ BEGIN
        CREATE TYPE "resource_allocation_status" AS ENUM ('tentative', 'confirmed');
      EXCEPTION WHEN duplicate_object THEN null; END $$;

      CREATE TABLE IF NOT EXISTS "resource_time_off" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "organization_id" uuid NOT NULL REFERENCES "organizations"("id"),
        "user_id" uuid NOT NULL REFERENCES "users"("id"),
        "human_resource_id" uuid NOT NULL REFERENCES "human_resources"("id") ON DELETE CASCADE,
        "start_date" date NOT NULL,
        "end_date" date NOT NULL,
        "type" "time_off_type" NOT NULL DEFAULT 'vacation',
        "hours_per_day" real,
        "notes" text,
        "created_at" timestamp NOT NULL DEFAULT now(),
        "updated_at" timestamp NOT NULL DEFAULT now(),
        CONSTRAINT "resource_time_off_dates_check" CHECK ("end_date" >= "start_date"),
        CONSTRAINT "resource_time_off_hours_check" CHECK ("hours_per_day" IS NULL OR "hours_per_day" > 0)
      );
      CREATE INDEX IF NOT EXISTS "resource_time_off_resource_idx" ON "resource_time_off" ("organization_id", "human_resource_id");

      CREATE TABLE IF NOT EXISTS "organization_holidays" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "organization_id" uuid NOT NULL REFERENCES "organizations"("id"),
        "user_id" uuid NOT NULL REFERENCES "users"("id"),
        "date" date NOT NULL,
        "name" text NOT NULL,
        "recurring" boolean NOT NULL DEFAULT false,
        "created_at" timestamp NOT NULL DEFAULT now()
      );
      CREATE UNIQUE INDEX IF NOT EXISTS "organization_holidays_org_date_idx" ON "organization_holidays" ("organization_id", "date");

      CREATE TABLE IF NOT EXISTS "resource_allocations" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "organization_id" uuid NOT NULL REFERENCES "organizations"("id"),
        "user_id" uuid NOT NULL REFERENCES "users"("id"),
        "human_resource_id" uuid REFERENCES "human_resources"("id") ON DELETE CASCADE,
        "role" text,
        "project_id" uuid REFERENCES "projects"("id") ON DELETE CASCADE,
        "deal_id" uuid REFERENCES "deals"("id") ON DELETE CASCADE,
        "start_date" date NOT NULL,
        "end_date" date NOT NULL,
        "hours" numeric(8, 2) NOT NULL,
        "status" "resource_allocation_status" NOT NULL DEFAULT 'tentative',
        "notes" text,
        "created_at" timestamp NOT NULL DEFAULT now(),
        "updated_at" timestamp NOT NULL DEFAULT now(),
        CONSTRAINT "resource_allocations_who_check" CHECK (("human_resource_id" IS NULL) <> ("role" IS NULL)),
        CONSTRAINT "resource_allocations_target_check" CHECK (("project_id" IS NULL) <> ("deal_id" IS NULL)),
        CONSTRAINT "resource_allocations_dates_check" CHECK ("end_date" >= "start_date"),
        CONSTRAINT "resource_allocations_hours_check" CHECK ("hours" > 0)
      );
      CREATE INDEX IF NOT EXISTS "resource_allocations_org_idx" ON "resource_allocations" ("organization_id", "start_date");
    `);

    // Dipendenze tra task e baseline del piano (voce 416). Additiva e idempotente.
    await safeMigrate('task_dependencies_project_baselines', `
      CREATE TABLE IF NOT EXISTS "task_dependencies" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "organization_id" uuid NOT NULL REFERENCES "organizations"("id"),
        "user_id" uuid NOT NULL REFERENCES "users"("id"),
        "predecessor_task_id" uuid NOT NULL REFERENCES "tasks"("id") ON DELETE CASCADE,
        "successor_task_id" uuid NOT NULL REFERENCES "tasks"("id") ON DELETE CASCADE,
        "type" text NOT NULL DEFAULT 'finish_to_start',
        "lag_days" integer NOT NULL DEFAULT 0,
        "created_at" timestamp NOT NULL DEFAULT now(),
        CONSTRAINT "task_dependencies_type_check" CHECK ("type" = 'finish_to_start'),
        CONSTRAINT "task_dependencies_self_check" CHECK ("predecessor_task_id" <> "successor_task_id"),
        CONSTRAINT "task_dependencies_lag_check" CHECK ("lag_days" BETWEEN -365 AND 365)
      );
      CREATE UNIQUE INDEX IF NOT EXISTS "task_dependencies_pair_idx" ON "task_dependencies" ("predecessor_task_id", "successor_task_id");
      CREATE INDEX IF NOT EXISTS "task_dependencies_successor_idx" ON "task_dependencies" ("successor_task_id");

      CREATE TABLE IF NOT EXISTS "project_baselines" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "organization_id" uuid NOT NULL REFERENCES "organizations"("id"),
        "user_id" uuid NOT NULL REFERENCES "users"("id"),
        "project_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
        "sales_order_id" uuid REFERENCES "sales_orders"("id") ON DELETE SET NULL,
        "name" text NOT NULL,
        "note" text,
        "items" jsonb NOT NULL,
        "captured_at" timestamp NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS "project_baselines_project_idx" ON "project_baselines" ("organization_id", "project_id");
    `);

    client.release();
    return true;
  } catch (error) {
    console.error('[DB] Startup migration failed:', error);
    return false;
  }
}

// Health check function for periodic monitoring
export async function checkDatabaseHealth(): Promise<{ healthy: boolean; totalConnections: number; idleConnections: number }> {
  try {
    const client = await pool.connect();
    
    // Get pool statistics
    const totalConnections = pool.totalCount;
    const idleConnections = pool.idleCount;
    
    console.log(`[DB] Health check - Total: ${totalConnections}, Idle: ${idleConnections}`);
    
    client.release();
    
    return {
      healthy: true,
      totalConnections,
      idleConnections
    };
  } catch (error) {
    console.error('[DB] Health check failed:', error);
    return {
      healthy: false,
      totalConnections: 0,
      idleConnections: 0
    };
  }
}

// Graceful shutdown
export async function closeDatabasePool(): Promise<void> {
  try {
    console.log('[DB] Closing database pool...');
    await pool.end();
    console.log('[DB] Database pool closed successfully');
  } catch (error) {
    console.error('[DB] Error closing database pool:', error);
  }
}