import { sql } from "drizzle-orm";
import { pgTable, serial, text, varchar, timestamp, integer, decimal, real, pgEnum, boolean, uuid, time, date, jsonb, index, uniqueIndex, unique } from "drizzle-orm/pg-core";
import { relations } from "drizzle-orm";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";

// Auth providers enum
export const authProviderEnum = pgEnum("auth_provider", ["local", "google", "apple"]);

export const users = pgTable("users", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  username: text("username").unique(), // Made optional for OAuth users
  password: text("password"), // Made optional for OAuth users
  email: text("email").notNull().unique(),
  firstName: text("first_name").notNull(),
  lastName: text("last_name").notNull(),
  profileImageUrl: text("profile_image_url"), // For OAuth profile pictures
  // OAuth fields
  provider: authProviderEnum("provider").default("local").notNull(),
  externalId: text("external_id"), // Provider's user ID
  isEmailVerified: boolean("is_email_verified").default(false).notNull(),
  // Password reset fields
  resetToken: text("reset_token"), // Token for password reset
  resetTokenExpiry: timestamp("reset_token_expiry"), // Token expiration
  calendarScrollHour: integer("calendar_scroll_hour").default(9), // Default hour to scroll to in calendar views (0-23)
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// Organizations - Support for multi-tenant data segregation
export const organizations = pgTable("organizations", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  isActive: boolean("is_active").default(true).notNull(), // Status field
  theme: text("theme").default("blue").notNull(), // Theme color
  logoUrl: text("logo_url"), // Organization logo URL
  partnerId: uuid("partner_id"), // Optional partner reference
  settings: jsonb("settings").$type<Record<string, any>>(), // Organization settings (e.g. aiDefaultModelKey)
  defaultVatRate: decimal("default_vat_rate", { precision: 5, scale: 2 }).default("22.00").notNull(), // Aliquota IVA (%) degli ordini, salvo eccezione sul partner
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Obblighi dichiarativi dell'organizzazione: le scadenze ricorrenti verso enti esterni (es. LIPE, F24, Intrastat,
// 770) che l'organizzazione deve rispettare. Letti via API da chi li automatizza (es. una squadra di Botcave).
// frequency: monthly | quarterly | semiannual | yearly | once | other.
export const organizationObligations = pgTable("organization_obligations", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  organizationId: uuid("organization_id").references(() => organizations.id, { onDelete: "cascade" }).notNull(),
  code: text("code").notNull(), // codice breve, unico nell'organizzazione (es. "LIPE")
  name: text("name").notNull(), // es. "Comunicazione liquidazioni periodiche IVA"
  description: text("description"),
  authority: text("authority"), // ente destinatario (es. "Agenzia delle Entrate")
  frequency: text("frequency").notNull(),
  dueRule: text("due_rule"), // regola della scadenza in chiaro (es. "entro l'ultimo giorno del secondo mese successivo")
  nextDueDate: date("next_due_date", { mode: "string" }), // prossima scadenza (YYYY-MM-DD)
  active: boolean("active").default(true).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => ({
  orgCodeIdx: uniqueIndex("organization_obligations_org_code_idx").on(t.organizationId, t.code),
  orgDueIdx: index("organization_obligations_org_due_idx").on(t.organizationId, t.nextDueDate),
}));

export type OrganizationObligation = typeof organizationObligations.$inferSelect;

// Registro delle esecuzioni di un obbligo dichiarativo: per ogni periodo adempiuto (es. "2026-Q3") chi l'ha eseguito
// (una squadra di Botcave o una persona), com'è andata, il protocollo dell'invio e i collegamenti al risultato.
// Scritto via API da chi esegue, nessuna AI interna. status: running | done | blocked | failed.
export const organizationObligationRuns = pgTable("organization_obligation_runs", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  obligationId: uuid("obligation_id").references(() => organizationObligations.id, { onDelete: "cascade" }).notNull(),
  organizationId: uuid("organization_id").references(() => organizations.id).notNull(),
  userId: uuid("user_id").references(() => users.id).notNull(), // chi ha registrato l'esecuzione
  period: text("period").notNull(), // periodo adempiuto (es. "2026-10", "2026-Q3", "2026")
  dueDate: date("due_date", { mode: "string" }), // scadenza del periodo (YYYY-MM-DD)
  agent: text("agent"), // es. "botcave/sviluppatore"; vuoto se eseguito a mano
  externalRunId: text("external_run_id"), // id dell'esecuzione nel sistema esterno: rende la registrazione idempotente
  status: text("status").notNull(),
  outcome: text("outcome"), // esito in una riga (max 300)
  detail: text("detail"), // dettaglio (max 20 000)
  protocol: text("protocol"), // protocollo o ricevuta dell'invio all'ente
  links: jsonb("links").$type<Array<{ url: string; label?: string }>>().notNull().default([]),
  startedAt: timestamp("started_at"),
  finishedAt: timestamp("finished_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => ({
  obligationIdx: index("organization_obligation_runs_obligation_idx").on(t.obligationId, t.createdAt),
  externalRunIdx: uniqueIndex("organization_obligation_runs_external_run_idx").on(t.obligationId, t.externalRunId),
}));

export type OrganizationObligationRun = typeof organizationObligationRuns.$inferSelect;

// ========== AI Gateway Tables ==========

export const aiProviderStatusEnum = pgEnum("ai_provider_status", ["enabled", "disabled"]);
export const aiModelStatusEnum = pgEnum("ai_model_status", ["active", "deprecated", "beta"]);

export const aiProviders = pgTable("ai_providers", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(), // e.g. "openai", "anthropic"
  baseUrl: text("base_url"), // Optional override base URL
  status: aiProviderStatusEnum("status").default("enabled").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const aiModels = pgTable("ai_models", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  providerId: uuid("provider_id").references(() => aiProviders.id).notNull(),
  modelKey: text("model_key").notNull().unique(), // e.g. "openai/gpt-5", "anthropic/claude-3-5-sonnet"
  modelId: text("model_id").notNull(), // Raw model ID sent to the API e.g. "gpt-5"
  displayName: text("display_name").notNull(),
  inputPricePerMToken: decimal("input_price_per_mtoken", { precision: 10, scale: 6 }), // USD per million tokens
  outputPricePerMToken: decimal("output_price_per_mtoken", { precision: 10, scale: 6 }),
  capabilities: jsonb("capabilities").$type<{ toolUse?: boolean; vision?: boolean; json?: boolean; maxContextTokens?: number }>(),
  status: aiModelStatusEnum("status").default("active").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// User-Organization many-to-many relationship
export const userRoleEnum = pgEnum("user_role", ["owner", "admin", "member", "viewer"]);
export const organizationRoleEnum = pgEnum("organization_role", ["owner", "admin", "member", "viewer"]);

export const userOrganizations = pgTable("user_organizations", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: uuid("user_id").references(() => users.id).notNull(),
  organizationId: uuid("organization_id").references(() => organizations.id).notNull(),
  role: organizationRoleEnum("role").default("member").notNull(),
  isActive: boolean("is_active").default(true).notNull(),
  joinedAt: timestamp("joined_at").defaultNow().notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const projectStatusEnum = pgEnum("project_status", ["planning", "in_progress", "review", "completed", "on_hold"]);

export const projects = pgTable("projects", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  description: text("description"),
  status: projectStatusEnum("status").default("planning").notNull(),
  clientId: uuid("client_id").references(() => partners.id),
  dealId: uuid("deal_id").references(() => deals.id), // Collegamento all'accordo per tariffe
  parentProjectId: uuid("parent_project_id"), // Self-reference for project hierarchy
  sapSystemId: uuid("sap_system_id").references(() => sapSystems.id), // Sistema SAP associato al progetto
  planningWindowId: uuid("planning_window_id"), // Finestra di pianificazione associata (progetto punta a finestra)
  userId: uuid("user_id").references(() => users.id).notNull(),
  organizationId: uuid("organization_id").references(() => organizations.id).notNull(), // Data segregation
  startDate: timestamp("start_date"),
  endDate: timestamp("end_date"),
  budget: decimal("budget", { precision: 10, scale: 2 }),
  progress: integer("progress").default(0).notNull(),
  estimatedEffort: integer("estimated_effort"), // in hours
  color: text("color").default("#3B82F6").notNull(), // Colore esadecimale per il progetto
  // Ore fatturabili (voce 413): false per i progetti interni; le ore dei suoi task nascono non fatturabili.
  isBillable: boolean("is_billable").default(true).notNull(),
  sourceMessageIds: text("source_message_ids").array().default([]), // IDs dei messaggi da cui è stato creato
  // Auto-rescheduling fields - updated automatically when task completion changes
  calculatedEndDate: timestamp("calculated_end_date"), // Predicted effective end date based on remaining work
  scheduleDeficitHours: real("schedule_deficit_hours").default(0), // Hours exceeding the planning window (0 = fits within window) - supports fractional hours
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Project Shares - Allow sharing projects between organizations
export const projectSharePermissionEnum = pgEnum("project_share_permission", ["read", "edit"]);

export const projectShares = pgTable("project_shares", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  projectId: uuid("project_id").references(() => projects.id, { onDelete: 'cascade' }).notNull(),
  sourceOrganizationId: uuid("source_organization_id").references(() => organizations.id).notNull(), // Org that owns the project
  targetOrganizationId: uuid("target_organization_id").references(() => organizations.id).notNull(), // Org that receives access
  sharedByUserId: uuid("shared_by_user_id").references(() => users.id).notNull(),
  permission: projectSharePermissionEnum("permission").default("read").notNull(),
  sharedAt: timestamp("shared_at").defaultNow().notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => ({
  uniqueShare: uniqueIndex("unique_project_share").on(table.projectId, table.targetOrganizationId),
}));

export const taskStatusEnum = pgEnum("task_status", ["todo", "in_progress", "review", "completed", "draft"]);
export const taskPriorityEnum = pgEnum("task_priority", ["low", "medium", "high", "urgent"]);
export const taskTypeEnum = pgEnum("task_type", [
  "development", "analysis", "design", "testing", "consulting", 
  "meeting", "documentation", "maintenance", "support", "other"
]);

export const tasks = pgTable("tasks", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  title: text("title").notNull(),
  description: text("description"),
  status: taskStatusEnum("status").default("todo").notNull(),
  priority: taskPriorityEnum("priority").default("medium").notNull(),
  taskType: taskTypeEnum("task_type").default("other").notNull(), // Tipo di lavoro per accordi tariffari
  // Ore fatturabili (voce 413): null = come il progetto; false per task interni o in garanzia.
  isBillable: boolean("is_billable"),
  projectId: uuid("project_id").references(() => projects.id),
  milestoneId: uuid("milestone_id").references(() => projectMilestones.id), // Collegamento alla milestone
  parentTaskId: uuid("parent_task_id"), // Self-reference for task hierarchy
  userId: uuid("user_id").references(() => users.id).notNull(),
  organizationId: uuid("organization_id").references(() => organizations.id).notNull(), // Data segregation
  assignedTo: uuid("assigned_to").references(() => users.id),
  sapSystemId: uuid("sap_system_id").references(() => sapSystems.id), // Collegamento al sistema SAP per connessione automatica
  // External Work Item Integration (Azure DevOps, etc.)
  externalWorkItemId: text("external_work_item_id"), // ID del work item esterno (es. DevOps #12345)
  externalWorkItemUrl: text("external_work_item_url"), // URL diretto al work item
  externalSystem: text("external_system"), // Sistema di origine: "azure_devops", "jira", etc.
  startDate: timestamp("start_date"),
  dueDate: timestamp("due_date"),
  completedAt: timestamp("completed_at"),
  estimatedEffort: integer("estimated_effort"), // in hours
  remainingEffort: integer("remaining_effort"), // in hours - automatically calculated
  effectiveRemainingHours: real("effective_remaining_hours"), // Manual override: actual remaining hours for planning
  completionPercentage: integer("completion_percentage").default(0).notNull(), // 0-100
  sourceMessageIds: text("source_message_ids").array().default([]), // IDs dei messaggi da cui è stato creato
  // AI Agent assignment & cost estimation (Phase 2)
  agentModelId: uuid("agent_model_id").references(() => aiModels.id),
  estimateTokensMin: integer("estimate_tokens_min"),
  estimateTokensMax: integer("estimate_tokens_max"),
  estimateCostMinEur: decimal("estimate_cost_min_eur", { precision: 10, scale: 4 }),
  estimateCostMaxEur: decimal("estimate_cost_max_eur", { precision: 10, scale: 4 }),
  estimateComputedAt: timestamp("estimate_computed_at"),
  budgetCapEur: decimal("budget_cap_eur", { precision: 10, scale: 4 }),
  // MCP Tool Use (Phase 3) — IDs dei mcp_server_configs da usare in esecuzione AI
  mcpConfigIds: uuid("mcp_config_ids").array().default([]),
  // Connection Workflow override (null = usa il workflow del sap_system del task)
  connectionWorkflowId: uuid("connection_workflow_id").references(() => connectionWorkflows.id, { onDelete: "set null" }),
  // AI Spec (Phase 5) — structured task spec from intake agent
  aiSpec: jsonb("ai_spec"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const recurrenceTypeEnum = pgEnum("recurrence_type", ["none", "daily", "weekly", "monthly", "yearly"]);
export const timesheetStatusEnum = pgEnum("timesheet_status", ["draft", "to_send", "sent", "invoiced", "approved"]);
// Approvazione delle ore (voce 413): bozza, inviata al cliente, approvata, rifiutata.
export const timeApprovalStatusEnum = pgEnum("time_approval_status", ["draft", "submitted", "approved", "rejected"]);

// Planning Windows - Multiple planning periods for a project with recurrence support
export const planningWindows = pgTable("planning_windows", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: uuid("user_id").references(() => users.id).notNull(),
  projectId: uuid("project_id").references(() => projects.id),
  parentPlanningWindowId: uuid("parent_planning_window_id"), // Self-reference for hierarchy
  // Note: planning windows are NOT segregated by organization - shared planning calendar
  name: text("name").notNull(), // e.g., "Sprint 1", "Phase A", "Q1 Development"
  startDate: timestamp("start_date").notNull(),
  endDate: timestamp("end_date").notNull(),
  // Single time slot (for simple windows linked to projects)
  startTime: time("start_time").notNull().default('09:00'), // Start time of day
  endTime: time("end_time").notNull().default('17:00'), // End time of day
  // Multiple time slots (for container windows with breaks, e.g., morning + afternoon)
  // Format: [{startTime: "09:00", endTime: "13:00", label: "Mattino"}, {startTime: "14:00", endTime: "18:00", label: "Pomeriggio"}]
  timeSlots: jsonb("time_slots").$type<Array<{startTime: string, endTime: string, label?: string}>>(),
  workingHoursPerDay: integer("working_hours_per_day").default(8).notNull(),
  isActive: boolean("is_active").default(true).notNull(),
  // Recurrence fields
  recurrenceType: recurrenceTypeEnum("recurrence_type").default("none").notNull(),
  daysOfWeek: integer("days_of_week").array(), // [1,2,3,4,5] for Mon-Fri (1=Monday, 7=Sunday)
  recurrenceInterval: integer("recurrence_interval").default(1), // Every N days/weeks/months
  recurrenceEnd: timestamp("recurrence_end"), // When recurrence stops
  excludedDates: timestamp("excluded_dates").array(), // Specific dates to exclude
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const partnerTypeEnum = pgEnum("partner_type", ["client", "vendor", "consultant", "other"]);

export const partners = pgTable("partners", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  email: text("email"),
  phone: text("phone"),
  company: text("company"),
  position: text("position"),
  address: text("address"), // Indirizzo completo (retrocompatibilità)
  street: text("street"), // Via/Piazza
  streetNumber: text("street_number"), // Numero civico
  city: text("city"),
  province: text("province"), // Provincia (es. MI, RM)
  postalCode: text("postal_code"),
  country: text("country").default("IT"),
  latitude: decimal("latitude", { precision: 10, scale: 7 }), // Coordinate per mappa
  longitude: decimal("longitude", { precision: 10, scale: 7 }),
  isLegalAddress: boolean("is_legal_address").default(true), // true = sede legale, false = sede operativa
  parentPartnerId: uuid("parent_partner_id").references((): any => partners.id), // Riferimento al partner principale (per sedi operative)
  defaultCalendarId: uuid("default_calendar_id"), // Calendario predefinito per appuntamenti da questo partner (riferimento forward a calendars)
  fiscalCode: text("fiscal_code"), // Codice fiscale
  vatNumber: text("vat_number"), // Partita IVA
  vatRate: decimal("vat_rate", { precision: 5, scale: 2 }), // Aliquota IVA (%) per questo partner; null = quella dell'organizzazione
  logoUrl: text("logo_url"), // URL del logo
  website: text("website"),
  domain: text("domain"), // Dominio estratto dal sito web, poi modificabile
  type: partnerTypeEnum("type").default("client").notNull(),
  userId: uuid("user_id").references(() => users.id).notNull(),
  organizationId: uuid("organization_id").references(() => organizations.id).notNull(), // Data segregation
  notes: text("notes"),
  sourceMessageIds: text("source_message_ids").array().default([]), // IDs dei messaggi da cui è stato creato
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Partner Emails - Supporto per email multiple con flag principale
export const partnerEmailLabelEnum = pgEnum("partner_email_label", ["work", "home", "billing", "support", "other"]);

export const partnerEmails = pgTable("partner_emails", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  partnerId: uuid("partner_id").references(() => partners.id, { onDelete: "cascade" }).notNull(),
  email: text("email").notNull(),
  label: partnerEmailLabelEnum("label").default("work").notNull(),
  isPrimary: boolean("is_primary").default(false).notNull(),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// Partner Phones - Supporto per telefoni multipli con flag principale
export const partnerPhoneLabelEnum = pgEnum("partner_phone_label", ["work", "mobile", "home", "fax", "other"]);

export const partnerPhones = pgTable("partner_phones", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  partnerId: uuid("partner_id").references(() => partners.id, { onDelete: "cascade" }).notNull(),
  phone: text("phone").notNull(),
  label: partnerPhoneLabelEnum("label").default("work").notNull(),
  isPrimary: boolean("is_primary").default(false).notNull(),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// Contacts - Contatti di riferimento (persone individuali)
export const contacts = pgTable("contacts", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(), // Nome completo
  email: text("email").notNull(), // Email (identificatore principale)
  phone: text("phone"),
  position: text("position"), // Ruolo/posizione
  company: text("company"), // Azienda di appartenenza
  partnerId: uuid("partner_id").references(() => partners.id), // Partner associato (opzionale)
  userId: uuid("user_id").references(() => users.id).notNull(),
  organizationId: uuid("organization_id").references(() => organizations.id).notNull(), // Data segregation
  notes: text("notes"),
  sourceMessageIds: text("source_message_ids").array().default([]), // IDs dei messaggi da cui è stato creato
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Project stakeholders — contacts interested in a project (for informational/approval workflows)
export const stakeholderRoleEnum = pgEnum("stakeholder_role", ["informed", "approver", "responsible", "reviewer"]);

export const projectContacts = pgTable("project_contacts", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  projectId: uuid("project_id").references(() => projects.id, { onDelete: "cascade" }).notNull(),
  contactId: uuid("contact_id").references(() => contacts.id, { onDelete: "cascade" }).notNull(),
  role: stakeholderRoleEnum("role").default("informed").notNull(),
  notify: boolean("notify").default(true).notNull(), // receive progress notifications
  notes: text("notes"),
  userId: uuid("user_id").references(() => users.id).notNull(),
  organizationId: uuid("organization_id").references(() => organizations.id).notNull(),
  sourceMessageIds: text("source_message_ids").array().default([]),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ({
  projectContactUnique: uniqueIndex("project_contacts_project_contact_idx").on(table.projectId, table.contactId),
}));

// Stakeholder notifications — generated on project events (status change, milestones)
export const notificationStatusEnum = pgEnum("notification_status", ["pending", "sent", "dismissed"]);
export const notificationChannelEnum = pgEnum("notification_channel", ["in_app", "email_draft", "email_sent"]);

export const notifications = pgTable("notifications", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  organizationId: uuid("organization_id").references(() => organizations.id).notNull(),
  userId: uuid("user_id").references(() => users.id).notNull(), // owner (the freelancer)
  projectId: uuid("project_id").references(() => projects.id, { onDelete: "cascade" }),
  contactId: uuid("contact_id").references(() => contacts.id, { onDelete: "set null" }), // stakeholder recipient
  eventType: text("event_type").notNull(), // project_status_change | milestone_reached | progress_threshold
  stakeholderRole: stakeholderRoleEnum("stakeholder_role"),
  channel: notificationChannelEnum("channel").default("in_app").notNull(),
  status: notificationStatusEnum("status").default("pending").notNull(),
  subject: text("subject"),
  body: text("body"), // draft communication body (Italian)
  payload: jsonb("payload"), // { oldStatus, newStatus, projectName, ... }
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ({
  notifProjectIdx: index("notifications_project_idx").on(table.projectId),
  notifStatusIdx: index("notifications_status_idx").on(table.organizationId, table.status),
}));

// Workflows — generic, entity-agnostic automation objects. The design is defined
// entirely by row values: entityType names the entity whose events drive the workflow,
// triggerEvent + triggerConfig describe when it fires, actors describe who is involved,
// and actions describe what happens. Not coupled to any single entity (projects, tasks,
// deals, contacts, milestones, messages, ...). Execution is layered on top later; the
// proposal/configurator only creates these objects.
export const workflowConfigStatusEnum = pgEnum("workflow_config_status", ["draft", "active", "inactive"]);

export const workflows = pgTable("workflows", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  organizationId: uuid("organization_id").references(() => organizations.id).notNull(),
  userId: uuid("user_id").references(() => users.id).notNull(),
  name: text("name").notNull(),
  description: text("description"),
  // The entity whose events trigger this workflow (by NAME, data-driven):
  // e.g. "project" | "task" | "deal" | "contact" | "milestone" | "message" | ...
  entityType: text("entity_type").notNull(),
  // Optional: scope the workflow to a specific record of that entity (else applies to all).
  entityId: uuid("entity_id"),
  // Trigger event, data-driven: "created" | "updated" | "field_changed" |
  // "status_changed" | "threshold_reached" | "completed" | ...
  triggerEvent: text("trigger_event").notNull(),
  triggerConfig: jsonb("trigger_config"), // e.g. { field: "status", toValue: "completed" } | { field: "completionPercentage", threshold: 50 }
  conditions: jsonb("conditions"), // optional extra filters: { operator: "AND", rules: [...] }
  // Actors involved (who): [{ contactEmail?, contactId?, role?, action }]
  actors: jsonb("actors").$type<Array<{ contactEmail?: string; contactId?: string; role?: string; action: string }>>().default([]),
  // Actions (what happens): [{ type: "notify"|"request_approval"|"send_email"|"create_task"|..., config: {...} }]
  actions: jsonb("actions").$type<Array<{ type: string; config?: Record<string, any> }>>().default([]),
  channel: notificationChannelEnum("channel").default("email_draft").notNull(),
  status: workflowConfigStatusEnum("status").default("draft").notNull(),
  sourceMessageIds: text("source_message_ids").array().default([]),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ({
  workflowsEntityIdx: index("workflows_entity_idx").on(table.organizationId, table.entityType),
}));

export const dealStageEnum = pgEnum("deal_stage", ["prospecting", "proposal", "negotiation", "closing", "won", "lost"]);

export const deals = pgTable("deals", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  title: text("title").notNull(),
  description: text("description"),
  value: decimal("value", { precision: 10, scale: 2 }).notNull(),
  hourlyRate: decimal("hourly_rate", { precision: 8, scale: 2 }), // Tariffa oraria per conversione timesheet
  stage: dealStageEnum("stage").default("prospecting").notNull(),
  probability: integer("probability").default(50).notNull(),
  partnerId: uuid("partner_id").references(() => partners.id).notNull(),
  userId: uuid("user_id").references(() => users.id).notNull(),
  organizationId: uuid("organization_id").references(() => organizations.id).notNull(), // Data segregation
  expectedCloseDate: timestamp("expected_close_date"),
  actualCloseDate: timestamp("actual_close_date"),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Calendars - Hierarchical calendar structure (like projects)
export const calendars = pgTable("calendars", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  description: text("description"),
  color: text("color").default("#3B82F6").notNull(), // Colore esadecimale per il calendario
  parentCalendarId: uuid("parent_calendar_id"), // Self-reference for calendar hierarchy (cage structure)
  partnerId: uuid("partner_id").references(() => partners.id), // Collegamento opzionale al partner
  projectId: uuid("project_id").references(() => projects.id), // Collegamento opzionale al progetto
  userId: uuid("user_id").references(() => users.id).notNull(),
  organizationId: uuid("organization_id").references(() => organizations.id).notNull(),
  isDefault: boolean("is_default").default(false).notNull(), // Calendario predefinito per l'organizzazione
  isActive: boolean("is_active").default(true).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const eventTypeEnum = pgEnum("event_type", ["meeting", "call", "deadline", "reminder", "other"]);

export const calendarEvents = pgTable("calendar_events", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  calendarId: uuid("calendar_id").references(() => calendars.id), // Calendario di appartenenza
  title: text("title").notNull(),
  description: text("description"),
  startTime: timestamp("start_time").notNull(),
  endTime: timestamp("end_time").notNull(),
  type: eventTypeEnum("type").default("other").notNull(),
  userId: uuid("user_id").references(() => users.id).notNull(),
  organizationId: uuid("organization_id").references(() => organizations.id), // Segregazione per organizzazione
  projectId: uuid("project_id").references(() => projects.id),
  partnerId: uuid("partner_id").references(() => partners.id),
  dealId: uuid("deal_id").references(() => deals.id),
  isAllDay: boolean("is_all_day").default(false).notNull(),
  location: text("location"),
  // Metadata per eventi importati (inviti email, Teams, etc.)
  sourceMessageId: uuid("source_message_id").references(() => messages.id), // Messaggio sorgente
  externalMetadata: jsonb("external_metadata"), // { meetingLink, organizer, attendees, recurrence, etc. }
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const timeEntries = pgTable("time_entries", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: uuid("user_id").references(() => users.id).notNull(),
  organizationId: uuid("organization_id").references(() => organizations.id).notNull(), // Data segregation
  taskId: uuid("task_id").references(() => tasks.id).notNull(),
  startTime: timestamp("start_time").notNull(),
  endTime: timestamp("end_time"),
  duration: integer("duration"), // in minutes
  description: text("description"),
  isRunning: boolean("is_running").default(false).notNull(),
  // Riga d'ordine in cui l'ora è stata ordinata (POST /api/sales-orders/from-timesheet): un'ora già collegata
  // non può finire in un altro ordine. Torna libera se la riga viene eliminata (FK ON DELETE SET NULL creata in
  // server/db.ts: qui senza .references() perché sales_order_items è dichiarata più sotto e il riferimento in avanti
  // renderebbe ciclici i tipi delle tabelle).
  salesOrderItemId: uuid("sales_order_item_id"),
  // Voce 413. Fatturabile: alla creazione dal task (o dal progetto), modificabile finché l'ora non è approvata.
  isBillable: boolean("is_billable").default(true).notNull(),
  approvalStatus: timeApprovalStatusEnum("approval_status").default("draft").notNull(),
  approvedAt: timestamp("approved_at"),
  // Tariffa e costo congelati alla chiusura dell'ora (accordo valido quel giorno per il cliente del progetto, costo
  // orario della risorsa): i consuntivi non cambiano se l'accordo cambia dopo. Si ricalcolano solo se cambiano task
  // o data dell'ora. rate_agreement_id con FK ON DELETE SET NULL in server/db.ts.
  billRate: decimal("bill_rate", { precision: 10, scale: 2 }),
  billRateCurrency: text("bill_rate_currency"),
  rateAgreementId: uuid("rate_agreement_id"),
  ratePartnerId: uuid("rate_partner_id"), // Cliente per cui la tariffa è stata risolta
  costRate: decimal("cost_rate", { precision: 10, scale: 2 }),
  ratesFrozenAt: timestamp("rates_frozen_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => ({
  salesOrderItemIdx: index("time_entries_sales_order_item_idx").on(t.salesOrderItemId),
}));

export const messageStatusEnum = pgEnum("message_status", ["unread", "read", "processed", "archived"]);
export const messageTypeEnum = pgEnum("message_type", ["email", "chat", "sms", "other"]);
export const messageSourceTypeEnum = pgEnum("message_source_type", [
  "email_standard",           // Email generica
  "email_devops_workitem",    // Notifica Azure DevOps Work Item
  "email_transport_request",  // SAP Transport Request
  "email_calendar_event",     // Invito calendario (Teams, Google Meet, Zoom)
  "chat_teams",               // Microsoft Teams
  "chat_whatsapp",            // WhatsApp
  "chat_other",               // Altro chat
  "manual"                    // Inserito manualmente
]);

// Messaggi ricevuti dalla casella email dedicata
export const messages = pgTable("messages", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: uuid("user_id").references(() => users.id).notNull(),
  organizationId: uuid("organization_id").references(() => organizations.id), // 🔧 FIX: Organization segregation for messages
  messageId: text("message_id"), // ID del messaggio originale (es. Message-ID email)
  type: messageTypeEnum("type").default("email").notNull(),
  sourceType: messageSourceTypeEnum("source_type").default("email_standard"), // Categorizzazione sorgente
  status: messageStatusEnum("status").default("unread").notNull(),
  fromEmail: text("from_email").notNull(),
  fromName: text("from_name"),
  toEmail: text("to_email").notNull(),
  toName: text("to_name"),
  subject: text("subject"),
  body: text("body"),
  htmlBody: text("html_body"),
  // 🔧 PLAN B: Forward detection artifacts for cascade pipeline
  forwardArtifacts: jsonb("forward_artifacts"), // { rfc822Payload?: {...}, resentHeaders?: {...}, hasRfc822: boolean, hasResent: boolean }
  // Chat metadata for multi-message conversations
  metadata: jsonb("metadata"), // { platform?: string, participants?: Array, messages?: Array, summary?: string, rawSource?: string }
  // External system metadata (DevOps Work Items, Transport Requests, etc.)
  externalMetadata: jsonb("external_metadata"), // { workItemId, workItemTitle, workItemUrl, workItemType, eventType, enrichedData, etc. }
  attachments: text("attachments").array(), // Array di nomi/paths allegati
  receivedAt: timestamp("received_at").notNull(),
  // Email Threading Support
  threadId: text("thread_id"), // ID univoco per raggruppare email correlate in thread
  inReplyTo: text("in_reply_to"), // Message-ID dell'email a cui si risponde
  references: text("references").array(), // Array di Message-IDs della catena di conversazione
  // Destinatari originali estratti dalle email inoltrate
  originalToEmails: text("original_to_emails").array().default([]), 
  originalCcEmails: text("original_cc_emails").array().default([]), 
  originalBccEmails: text("original_bcc_emails").array().default([]),
  // AI matching results
  projectId: uuid("project_id").references(() => projects.id), // Associazione automatica AI
  taskId: uuid("task_id").references(() => tasks.id), // Associazione automatica AI
  partnerId: uuid("partner_id").references(() => partners.id), // Associazione automatica AI
  confidenceScore: decimal("confidence_score", { precision: 3, scale: 2 }), // 0.00-1.00 - quanto è sicura l'AI del match
  matchingReason: text("matching_reason"), // Spiegazione del perché dell'associazione
  isManuallyVerified: boolean("is_manually_verified").default(false), // Se l'utente ha confermato il match AI
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ({
  threadIdIdx: index("messages_thread_id_idx").on(table.threadId),
}));

// Commenti collegati a progetti o task (generati da messaggi o inseriti manualmente)
export const comments = pgTable("comments", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: uuid("user_id").references(() => users.id).notNull(),
  projectId: uuid("project_id").references(() => projects.id),
  taskId: uuid("task_id").references(() => tasks.id),
  messageId: uuid("message_id").references(() => messages.id), // Collegamento al messaggio originale
  content: text("content").notNull(),
  isInternal: boolean("is_internal").default(true).notNull(), // Commento interno o comunicazione esterna
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Message Links - Sistema per collegare messaggi a qualsiasi entità del CRM
export const messageLinkTypeEnum = pgEnum("message_link_type", ["discussion", "attachment", "reference", "notification"]);

// AI Proposals - Status enum
export const proposalStatusEnum = pgEnum("proposal_status", ["pending", "accepted", "rejected", "partially_accepted"]);

export const messageLinks = pgTable("message_links", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  messageId: uuid("message_id").references(() => messages.id).notNull(),
  linkedTableName: text("linked_table_name").notNull(), // "projects", "tasks", "partners", "deals", etc.
  linkedRecordId: text("linked_record_id").notNull(), // UUID del record collegato
  linkType: messageLinkTypeEnum("link_type").default("discussion").notNull(),
  isAutomatic: boolean("is_automatic").default(false).notNull(), // Se collegato automaticamente dall'AI
  userId: uuid("user_id").references(() => users.id).notNull(), // Chi ha creato il collegamento
  organizationId: uuid("organization_id").references(() => organizations.id).notNull(),
  notes: text("notes"), // Note aggiuntive sul collegamento
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// AI Proposals - Proposte AI salvate in background per analisi messaggi
export const proposals = pgTable("proposals", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: uuid("user_id").references(() => users.id).notNull(),
  organizationId: uuid("organization_id").references(() => organizations.id).notNull(),
  messageId: uuid("message_id").references(() => messages.id).notNull(),
  status: proposalStatusEnum("status").default("pending").notNull(),
  proposalData: jsonb("proposal_data").notNull(), // { project, partner, tasks, reasoning }
  modelKey: text("model_key"), // Modello/agente AI usato per generare la proposta (es. "anthropic/claude-opus-4-8")
  errorMessage: text("error_message"), // Eventuale errore durante l'analisi
  appliedAt: timestamp("applied_at"), // Quando è stata applicata
  appliedBy: uuid("applied_by").references(() => users.id), // Chi ha applicato la proposta
  decisionSummary: text("decision_summary"), // Sintesi della decisione finale dopo la discussione
  decisionReasoning: text("decision_reasoning"), // Processo decisionale che ha portato alle scelte
  promptTokens: integer("prompt_tokens"),
  completionTokens: integer("completion_tokens"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const proposalDiscussionRoleEnum = pgEnum("proposal_discussion_role", ["user", "assistant"]);

export const proposalDiscussions = pgTable("proposal_discussions", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  proposalId: uuid("proposal_id").references(() => proposals.id, { onDelete: "cascade" }).notNull(),
  role: proposalDiscussionRoleEnum("role").notNull(),
  content: text("content").notNull(),
  proposalDataSnapshot: jsonb("proposal_data_snapshot"), // snapshot of proposalData after AI revision
  userId: uuid("user_id").references(() => users.id).notNull(),
  organizationId: uuid("organization_id").references(() => organizations.id).notNull(),
  promptTokens: integer("prompt_tokens"),
  completionTokens: integer("completion_tokens"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// Domini supportati dalle organizzazioni (per identificazione automatica email)
export const organizationDomains = pgTable("organization_domains", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  organizationId: uuid("organization_id").references(() => organizations.id).notNull(),
  domain: text("domain").notNull(), // es. "lutech.it", "c.lutech.it"
  isActive: boolean("is_active").default(true).notNull(),
  notes: text("notes"), // Note opzionali sul dominio
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Configurazioni email IMAP salvate per ogni utente
export const emailConfigs = pgTable("email_configs", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: uuid("user_id").references(() => users.id).notNull(),
  organizationId: uuid("organization_id").references(() => organizations.id), // Associazione opzionale all'organizzazione
  email: text("email").notNull(),
  password: text("password").notNull(),
  host: text("host").notNull().default("imap.gmail.com"),
  port: integer("port").notNull().default(993),
  tls: boolean("tls").notNull().default(true),
  folders: text("folders").array().notNull().default([]), // Array di cartelle da monitorare
  isActive: boolean("is_active").notNull().default(true),
  // NUOVI CAMPI per gestione forwarding intelligente
  isForwarder: boolean("is_forwarder").default(false).notNull(), // Se questo account inoltra tipicamente email
  customSignature: text("custom_signature"), // Firma personalizzata di questo account (per rimozione più precisa)
  // NUOVO: Account IMAP da usare per l'invio (per account inoltranti)
  sendingAccountId: uuid("sending_account_id"), // Quale account usare per inviare email da questo inoltrante (UUID di altra EmailConfig)
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Timesheet creati (raggruppamenti salvati di time entries)
export const timesheets = pgTable("timesheets", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: uuid("user_id").references(() => users.id).notNull(),
  name: text("name").notNull(), // "Timesheet Settimana 35", "Progetto ABC - Agosto"
  description: text("description"),
  status: timesheetStatusEnum("status").default("draft").notNull(),
  groupingFields: text("grouping_fields").array().notNull(), // ["taskId", "date"]
  timeEntryIds: text("time_entry_ids").array().notNull(), // Array degli ID time entries incluse
  // Organizzazione del timesheet (punto 10 della revisione t36). Null solo per i timesheet precedenti non attribuibili.
  organizationId: uuid("organization_id").references(() => organizations.id),
  groupedData: text("grouped_data").notNull(), // JSON con dati processati raggruppati (riferimento storico)
  groupSnapshots: text("group_overrides").notNull(), // JSON con snapshot statici dei gruppi {groupKey: {name, duration, entries, ...}}
  totalDuration: integer("total_duration").notNull(), // Durata totale in minuti
  totalEntries: integer("total_entries").notNull(), // Numero totale entry
  // Approvazione del cliente (voce 413): data, nome di chi approva e utente che l'ha registrata; nota del rifiuto.
  approvedAt: timestamp("approved_at"),
  approvedByName: text("approved_by_name"),
  approvedByUserId: uuid("approved_by_user_id").references(() => users.id),
  approvalNote: text("approval_note"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Configurazione normalizzazione tempi
export const timeNormalizationConfigs = pgTable("time_normalization_configs", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: uuid("user_id").references(() => users.id).notNull(),
  name: text("name").notNull(), // "15 minuti", "30 minuti", "1 ora"
  minMinutes: integer("min_minutes").notNull(), // 15, 30, 60
  isDefault: boolean("is_default").default(false).notNull(),
  isActive: boolean("is_active").default(true).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Ordini di vendita generati da timesheet
export const salesOrderStatusEnum = pgEnum("sales_order_status", ["draft", "sent", "accepted", "invoiced", "paid", "cancelled"]);
export const quoteItemTypeEnum = pgEnum("quote_item_type", ["service", "package", "expense"]);

export const salesOrders = pgTable("sales_orders", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: uuid("user_id").references(() => users.id).notNull(),
  organizationId: uuid("organization_id").references(() => organizations.id).notNull(),
  partnerId: uuid("partner_id").references(() => partners.id).notNull(), // Cliente
  contactId: uuid("contact_id").references(() => contacts.id),
  orderNumber: text("order_number").notNull().unique(), // OV-2025-001
  status: salesOrderStatusEnum("status").default("draft").notNull(),
  
  // Riferimento all'offerta di origine
  quoteId: uuid("quote_id").references(() => quotes.id),
  quoteVersion: integer("quote_version"), // Versione dell'offerta al momento della conversione
  
  // Riferimenti ordine cliente (in testata)
  customerOrderReference: text("customer_order_reference"), // Numero ordine cliente
  
  // Fatturabilità
  isBillable: boolean("is_billable").default(true).notNull(),
  
  description: text("description"),
  subtotal: decimal("subtotal", { precision: 10, scale: 2 }).default("0.00").notNull(),
  discountPercent: decimal("discount_percent", { precision: 5, scale: 2 }).default("0.00"),
  discountAmount: decimal("discount_amount", { precision: 10, scale: 2 }).default("0.00"),
  taxes: decimal("taxes", { precision: 10, scale: 2 }).default("0.00").notNull(),
  total: decimal("total", { precision: 10, scale: 2 }).default("0.00").notNull(),
  currency: text("currency").default("EUR").notNull(),
  issueDate: timestamp("issue_date").defaultNow().notNull(),
  dueDate: timestamp("due_date"),
  
  // Condizioni commerciali
  paymentTerms: text("payment_terms"),
  deliveryMode: text("delivery_mode"),
  
  // Note
  internalNotes: text("internal_notes"),
  externalNotes: text("external_notes"),
  
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Righe degli ordini di vendita
export const salesOrderItems = pgTable("sales_order_items", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  salesOrderId: uuid("sales_order_id").references(() => salesOrders.id).notNull(),
  
  // Ordinamento
  lineNumber: integer("line_number").notNull(),
  
  // Tipo e descrizione
  itemType: quoteItemTypeEnum("item_type").default("service").notNull(),
  description: text("description").notNull(),
  
  // Quantità e prezzo
  quantity: decimal("quantity", { precision: 8, scale: 2 }).notNull(),
  unitOfMeasure: text("unit_of_measure").default("ore").notNull(),
  unitPrice: decimal("unit_price", { precision: 10, scale: 2 }).notNull(),
  discountPercent: decimal("discount_percent", { precision: 5, scale: 2 }).default("0.00"),
  lineTotal: decimal("line_total", { precision: 10, scale: 2 }).notNull(),
  
  // Riferimenti ordine cliente (per riga)
  customerOrderReference: text("customer_order_reference"), // Rif. ordine cliente
  customerOrderLineReference: text("customer_order_line_reference"), // Rif. posizione ordine cliente
  
  // Link opzionali
  projectId: uuid("project_id").references(() => projects.id),
  taskId: uuid("task_id").references(() => tasks.id),
  humanResourceId: uuid("human_resource_id").references(() => humanResources.id),
  quoteItemId: uuid("quote_item_id").references(() => quoteItems.id), // Riga offerta di origine
  
  // Dati lavoro (per ordini da timesheet)
  workDate: timestamp("work_date"),
  timeEntryIds: text("time_entry_ids").array().default([]),
  
  // Note riga
  notes: text("notes"),
  
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Offerte/Preventivi - Quote management
export const quoteStatusEnum = pgEnum("quote_status", ["draft", "sent", "accepted", "rejected", "expired"]);

export const quotes = pgTable("quotes", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: uuid("user_id").references(() => users.id).notNull(),
  organizationId: uuid("organization_id").references(() => organizations.id).notNull(),
  
  // Cliente e contatto
  partnerId: uuid("partner_id").references(() => partners.id).notNull(),
  contactId: uuid("contact_id").references(() => contacts.id),
  
  // Numero e versione
  quoteNumber: text("quote_number").notNull().unique(), // OFF-2025-001
  version: integer("version").default(1).notNull(),
  parentQuoteId: uuid("parent_quote_id").references((): any => quotes.id), // Riferimento alla versione precedente
  
  // Riferimenti
  rateAgreementId: uuid("rate_agreement_id").references(() => rateAgreements.id), // Accordo tariffario di base
  projectId: uuid("project_id").references(() => projects.id), // Progetto/Engagement collegato
  
  // Stato e date
  status: quoteStatusEnum("status").default("draft").notNull(),
  issueDate: timestamp("issue_date").defaultNow().notNull(),
  validFrom: timestamp("valid_from").defaultNow().notNull(),
  validTo: timestamp("valid_to").notNull(), // Data scadenza offerta
  
  // Totali
  subtotal: decimal("subtotal", { precision: 10, scale: 2 }).default("0.00").notNull(),
  discountPercent: decimal("discount_percent", { precision: 5, scale: 2 }).default("0.00"),
  discountAmount: decimal("discount_amount", { precision: 10, scale: 2 }).default("0.00"),
  taxes: decimal("taxes", { precision: 10, scale: 2 }).default("0.00").notNull(),
  total: decimal("total", { precision: 10, scale: 2 }).default("0.00").notNull(),
  currency: text("currency").default("EUR").notNull(),
  
  // Condizioni commerciali
  paymentTerms: text("payment_terms"), // "30gg FM", "50% anticipo, 50% consegna"
  deliveryMode: text("delivery_mode"), // "remote", "on-site", "hybrid"
  specialConditions: text("special_conditions"), // Clausole particolari
  
  // Note
  internalNotes: text("internal_notes"), // Note interne (non visibili al cliente)
  externalNotes: text("external_notes"), // Note esterne (nel documento offerta)
  
  // Tracking invio e accettazione
  sentAt: timestamp("sent_at"),
  sentChannel: text("sent_channel"), // "email", "portal", "other"
  acceptedAt: timestamp("accepted_at"),
  acceptedBy: text("accepted_by"), // Nome e ruolo di chi ha accettato
  rejectedAt: timestamp("rejected_at"),
  rejectionReason: text("rejection_reason"),
  
  // Conversione in ordine
  convertedToOrderId: uuid("converted_to_order_id").references(() => salesOrders.id),
  convertedAt: timestamp("converted_at"),
  
  // Metadati
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const quoteItems = pgTable("quote_items", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  quoteId: uuid("quote_id").references(() => quotes.id).notNull(),
  
  // Ordinamento
  lineNumber: integer("line_number").notNull(),
  
  // Tipo e descrizione
  itemType: quoteItemTypeEnum("item_type").default("service").notNull(),
  description: text("description").notNull(),
  
  // Quantità e prezzo
  quantity: decimal("quantity", { precision: 8, scale: 2 }).notNull(),
  unitOfMeasure: text("unit_of_measure").default("ore").notNull(), // "ore", "giorni", "mese", "pacchetto"
  unitPrice: decimal("unit_price", { precision: 10, scale: 2 }).notNull(),
  discountPercent: decimal("discount_percent", { precision: 5, scale: 2 }).default("0.00"),
  lineTotal: decimal("line_total", { precision: 10, scale: 2 }).notNull(),
  
  // Flag fuori listino
  isOffList: boolean("is_off_list").default(false), // Indica se il prezzo è diverso dall'accordo tariffario
  
  // Link opzionali
  projectId: uuid("project_id").references(() => projects.id),
  humanResourceId: uuid("human_resource_id").references(() => humanResources.id),
  rateAgreementId: uuid("rate_agreement_id").references(() => rateAgreements.id),
  
  // Note riga
  notes: text("notes"),
  
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Accordi tariffari dinamici - sistema flessibile per definire tariffe per combinazioni specifiche
export const rateAgreements = pgTable("rate_agreements", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: uuid("user_id").references(() => users.id).notNull(),
  // Organizzazione dell'accordo (punto 11 della revisione t36). Null per gli accordi precedenti non attribuibili a
  // un'organizzazione: valgono, come prima, in tutte le organizzazioni dell'utente.
  organizationId: uuid("organization_id").references(() => organizations.id),
  name: text("name").notNull(), // "Cliente ABC - Progetto XYZ", "Consulenza SAP - Standard", etc.
  description: text("description"),
  
  // Sistema di chiavi dinamiche (simile ai timesheet)
  groupingFields: text("grouping_fields").array().notNull(), // ["partnerId", "projectId", "humanResourceId", "taskType"]
  groupingValues: text("grouping_values").notNull(), // JSON con valori specifici: {"partnerId": "uuid", "projectId": "uuid", "humanResourceId": "uuid"}
  
  // Tariffa e condizioni
  hourlyRate: decimal("hourly_rate", { precision: 10, scale: 2 }).notNull(),
  currency: text("currency").default("EUR").notNull(),
  
  // Priorità per risolvere conflitti (più alto = priorità maggiore)
  priority: integer("priority").default(1).notNull(),
  
  // Validità temporale
  validFrom: timestamp("valid_from").defaultNow().notNull(),
  validTo: timestamp("valid_to"), // null = infinito
  
  // Stato dell'accordo
  isActive: boolean("is_active").default(true).notNull(),
  
  // Note e condizioni aggiuntive
  notes: text("notes"),
  minimumHours: decimal("minimum_hours", { precision: 6, scale: 2 }), // Minimo ore per applicare tariffa
  
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Risorse Umane - Sistema per gestire le risorse collegabili agli utenti
export const humanResources = pgTable("human_resources", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: uuid("user_id").references(() => users.id).notNull(),
  organizationId: uuid("organization_id").references(() => organizations.id).notNull(), // Data segregation
  name: text("name").notNull(), // Nome della risorsa (può essere diverso dal nome utente)
  role: text("role").notNull(), // Ruolo: "developer", "analyst", "consultant", "designer", "manager", etc.
  skillLevel: text("skill_level").notNull(), // "junior", "mid", "senior", "lead", "principal"
  department: text("department"), // "IT", "Consulting", "Analysis", "Design", etc.
  costCenter: text("cost_center"), // Centro di costo aziendale
  
  // Collegamento all'utente del sistema
  linkedUserId: uuid("linked_user_id").references(() => users.id), // Utente collegato (99% dei casi)
  
  // Collegamento all'organizzazione esterna (se la risorsa è un freelance con proprio account)
  externalOrganizationId: uuid("external_organization_id").references(() => organizations.id), // Organizzazione del freelance
  
  // Tariffa base della risorsa (può essere sovrascritta dagli accordi)
  baseHourlyRate: decimal("base_hourly_rate", { precision: 10, scale: 2 }),
  // Costo orario interno (voce 413): congelato sulle ore alla loro chiusura per il consuntivo dei costi.
  hourlyCost: decimal("hourly_cost", { precision: 10, scale: 2 }),
  
  // Disponibilità
  isActive: boolean("is_active").default(true).notNull(),
  startDate: timestamp("start_date"), // Data inizio collaborazione
  endDate: timestamp("end_date"), // Data fine collaborazione (null = attiva)
  
  // Metadati
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// SAP Systems Management
export const sapSystemTypeEnum = pgEnum("sap_system_type", ["ecc", "s4hana", "bw", "pi", "po", "solution_manager", "crm", "srm", "other"]);
export const sapSystemStatusEnum = pgEnum("sap_system_status", ["active", "inactive", "maintenance", "test"]);
export const sapLandscapeTypeEnum = pgEnum("sap_landscape_type", ["development", "test", "quality", "pre_production", "production", "other"]);

export const sapSystems = pgTable("sap_systems", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: uuid("user_id").references(() => users.id).notNull(),
  organizationId: uuid("organization_id").references(() => organizations.id).notNull(), // Data segregation
  partnerId: uuid("partner_id").references(() => partners.id), // Cliente a cui appartiene il sistema (opzionale)
  projectId: uuid("project_id").references(() => projects.id), // Progetto associato opzionale
  name: text("name").notNull(), // Nome del sistema (es. "PRD", "DEV", "QAS")
  description: text("description"),
  systemId: text("system_id").notNull(), // System ID SAP (3 caratteri, es. "PRD", "DEV", "QAS")
  systemType: sapSystemTypeEnum("system_type").default("ecc").notNull(),
  status: sapSystemStatusEnum("status").default("active").notNull(),
  
  // Connection details
  serverHost: text("server_host").notNull(), // IP o hostname
  systemNumber: text("system_number").notNull(), // 00, 01, etc.
  applicationServerPort: integer("application_server_port").default(3200), // 32XX
  messageServerPort: integer("message_server_port").default(3600), // 36XX
  sapRouterString: text("sap_router_string"), // /H/host/S/port/... for internet access via SAProuter

  // Additional SAP details
  sapReleaseVersion: text("sap_release_version"), // 750, 740, etc.
  kernelVersion: text("kernel_version"),
  landscape: text("landscape").default("production"), // Mantenuto per retrocompatibilità
  landscapeType: sapLandscapeTypeEnum("landscape_type").default("production"), // Tipo landscape (development, test, quality, pre_production, production, other)
  landscapeLevel: integer("landscape_level"), // Livello numerico del landscape (1=dev, 2=test, 3=quality, 4=preprod, 5=prod)
  
  // Connection Type & Access Methods
  connectionType: text("connection_type").default("sapgui"), // sapgui, cloud, citrix, weblink
  cloudLink: text("cloud_link"), // Link per sistemi SAP cloud (BTP, S/4HANA Cloud, etc.)
  citrixLink: text("citrix_link"), // URL del portale Citrix
  citrixAppName: text("citrix_app_name"), // Nome applicazione Citrix pubblicata
  webLink: text("web_link"), // Link generico per accesso web (portali, webapp, etc.)
  sapShortcutFile: text("sap_shortcut_file"), // File .sap shortcut allegato
  // Portal Cookie connection fields (portal_cookie type)
  portalUrl: text("portal_url"),
  shortcutPattern: text("shortcut_pattern"), // glob per download cookie, es. tx*.sap
  cookieTargetPath: text("cookie_target_path"), // percorso locale dove il cookie viene scritto
  cookieSystemMatch: text("cookie_system_match"), // filtro [System] Name= nel shortcut, es. "HTS"
  
  // VPN Configuration
  vpnConnectionId: uuid("vpn_connection_id").references(() => vpnConnections.id),
  
  // Default credentials from credentials registry (preferred)
  defaultCredentialId: uuid("default_credential_id"), // References system_credentials
  
  // Legacy default credentials (fallback when no credential from registry)
  defaultUsername: text("default_username"),
  defaultPassword: text("default_password"), // Encrypted in storage
  
  notes: text("notes"),
  isActive: boolean("is_active").default(true).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Connection Workflows — sequenze di passi per portare un sistema SAP allo stato "pronto"
export const connectionWorkflows = pgTable("connection_workflows", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  sapSystemId: uuid("sap_system_id").references(() => sapSystems.id, { onDelete: "set null" }),
  steps: jsonb("steps").notNull().default(sql`'[]'::jsonb`),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Credenziali multiple per ogni sistema SAP
export const sapSystemCredentials = pgTable("sap_system_credentials", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  sapSystemId: uuid("sap_system_id").references(() => sapSystems.id).notNull(),
  userId: uuid("user_id").references(() => users.id).notNull(),
  organizationId: uuid("organization_id").references(() => organizations.id).notNull(), // Data segregation
  
  // Credential details
  username: text("username").notNull(),
  password: text("password").notNull(), // Encrypted in storage
  description: text("description"), // "Admin user", "Developer", "Functional", etc.
  
  // Authorization details
  userType: text("user_type").default("dialog").notNull(), // dialog, system, service, communication
  authorizationProfile: text("authorization_profile"), // SAP_ALL, Z_DEVELOPER, etc.
  
  // Validity
  validFrom: timestamp("valid_from").defaultNow().notNull(),
  validTo: timestamp("valid_to"), // null = no expiration
  isActive: boolean("is_active").default(true).notNull(),
  
  // Last usage tracking
  lastUsed: timestamp("last_used"),
  usageCount: integer("usage_count").default(0).notNull(),
  
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// VPN Connections for accessing SAP systems
export const vpnConnectionTypeEnum = pgEnum("vpn_connection_type", ["openvpn", "ipsec", "wireguard", "cisco_anyconnect", "fortigate", "other"]);
export const vpnStatusEnum = pgEnum("vpn_status", ["active", "inactive", "expired", "blocked"]);

// VPN Software (Master Data)
export const vpnSoftware = pgTable("vpn_software", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull().unique(), // "FortiClient", "Azure VPN Client", "GlobalProtect"
  vendor: text("vendor").notNull(), // "Fortinet", "Microsoft", "Palo Alto Networks"
  version: text("version"), // "7.2.0", "Latest"
  description: text("description"),
  iconUrl: text("icon_url"), // URL dell'icona del software
  downloadUrl: text("download_url"), // URL per scaricare il software
  documentationUrl: text("documentation_url"), // URL documentazione
  supportedPlatforms: text("supported_platforms").array().default([]), // ["windows", "mac", "linux", "ios", "android"]
  isActive: boolean("is_active").default(true).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// VPN Systems (per partner con software specifico)
export const vpnSystems = pgTable("vpn_systems", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: uuid("user_id").references(() => users.id).notNull(),
  partnerId: uuid("partner_id").references(() => partners.id).notNull(),
  // methodId del probe Hub Up (es. "sonicwall_cse"), non più FK al catalogo statico.
  vpnSoftwareId: text("vpn_software_id"),
  
  name: text("name").notNull(), // "VPN Azienda ABC", "Accesso remoto Cliente XYZ"
  description: text("description"),
  
  // Connection details
  serverHost: text("server_host").notNull(),
  serverPort: integer("server_port"),
  username: text("username"),
  connectionProfile: text("connection_profile"), // Nome profilo configurazione
  
  // Configuration
  configNotes: text("config_notes"), // Note di configurazione specifiche
  autoStart: boolean("auto_start").default(false).notNull(),
  
  // Status
  status: vpnStatusEnum("status").default("active").notNull(),
  lastConnected: timestamp("last_connected"),
  
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const vpnConnections = pgTable("vpn_connections", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: uuid("user_id").references(() => users.id).notNull(),
  organizationId: uuid("organization_id").references(() => organizations.id).notNull(), // Data segregation
  partnerId: uuid("partner_id").references(() => partners.id).notNull(), // Cliente a cui appartiene la VPN
  
  name: text("name").notNull(), // "Cliente ABC VPN", "Site-to-Site Production"
  description: text("description"),
  connectionType: vpnConnectionTypeEnum("connection_type").default("openvpn").notNull(),
  status: vpnStatusEnum("status").default("active").notNull(),
  // The Hub Up — connection role: "reachability" (opens a SAProuter/corporate net,
  // e.g. SonicWall) vs "customer_tunnel" (per-customer VPN). Drives readiness planning.
  role: text("role").default("customer_tunnel").notNull(),
  methodId: text("method_id"), // matches a connection_method_signatures.signatureId (e.g. sonicwall_netextender)

  // Connection details
  serverHost: text("server_host").notNull(),
  serverPort: integer("server_port").default(1194).notNull(),
  protocol: text("protocol").default("udp").notNull(), // udp, tcp
  
  // Configuration files/settings
  configFileContent: text("config_file_content"), // VPN config file content
  certificatePath: text("certificate_path"), // Path to client certificate
  keyPath: text("key_path"), // Path to private key
  caCertPath: text("ca_cert_path"), // Path to CA certificate
  
  // Automation script for VPN connection
  automationScript: text("automation_script"), // Generated AppleScript/Shell script for VPN automation
  scriptType: text("script_type"), // "applescript", "shell", "native_macos"
  scriptGeneratedAt: timestamp("script_generated_at", { withTimezone: true }), // When script was generated
  scriptValidatedAt: timestamp("script_validated_at", { withTimezone: true }), // When script was last tested
  
  // Additional settings
  allowedIpRanges: text("allowed_ip_ranges").array().default([]), // IP ranges accessible through VPN
  dnsServers: text("dns_servers").array().default([]), // DNS servers to use
  
  // Connection tracking
  autoConnect: boolean("auto_connect").default(false).notNull(),
  lastConnected: timestamp("last_connected"),
  connectionDuration: integer("connection_duration").default(0), // Total minutes connected
  
  notes: text("notes"),
  isActive: boolean("is_active").default(true).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Credenziali multiple per ogni VPN
export const vpnCredentials = pgTable("vpn_credentials", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  vpnConnectionId: uuid("vpn_connection_id").references(() => vpnConnections.id).notNull(),
  userId: uuid("user_id").references(() => users.id).notNull(),
  
  // Credential details
  username: text("username").notNull(),
  password: text("password").notNull(), // Encrypted in storage
  description: text("description"), // "Primary user", "Backup access", etc.
  
  // Pre-shared keys for IPSec
  preSharedKey: text("pre_shared_key"), // For IPSec connections
  
  // Two-factor authentication
  totpSecret: text("totp_secret"), // TOTP secret for 2FA
  backupCodes: text("backup_codes").array().default([]), // Backup authentication codes
  
  // Validity and usage
  validFrom: timestamp("valid_from").defaultNow().notNull(),
  validTo: timestamp("valid_to"), // null = no expiration
  isActive: boolean("is_active").default(true).notNull(),
  lastUsed: timestamp("last_used"),
  usageCount: integer("usage_count").default(0).notNull(),
  
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Tabella unificata per credenziali di sistema (SAP + VPN)
export const systemTypeEnum = pgEnum("system_type", ["sap", "vpn", "weblink"]);

export const systemCredentials = pgTable("system_credentials", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: uuid("user_id").references(() => users.id).notNull(),
  
  // Credenziali
  username: text("username").notNull(),
  password: text("password").notNull(), // Encrypted in storage
  
  // Tipo sistema e riferimento
  systemType: systemTypeEnum("system_type").notNull(), // SAP, VPN o WebLink
  systemId: uuid("system_id"), // ID del sistema SAP o VPN di riferimento
  systemName: text("system_name").notNull(), // Nome leggibile del sistema
  webLink: text("web_link"), // URL per accesso web (quando systemType = weblink)
  
  // Scadenza e validità
  expirationDate: timestamp("expiration_date"), // Data scadenza credenziali
  isActive: boolean("is_active").default(true).notNull(),
  
  // Tracking utilizzo
  lastUsed: timestamp("last_used"),
  usageCount: integer("usage_count").default(0).notNull(),
  
  // Note aggiuntive
  description: text("description"), // "Admin user", "Developer", "VPN Client", etc.
  notes: text("notes"),
  
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// VPN Software Discovery - Risultati del discovery automatico
export const discoveredVpnSoftware = pgTable("discovered_vpn_software", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: uuid("user_id").references(() => users.id).notNull(),
  
  // Identificatore software
  softwareKey: text("software_key").notNull(), // "forticlient", "cisco_anyconnect", etc.
  name: text("name").notNull(), // "FortiClient", "Cisco AnyConnect"
  vendor: text("vendor"), // "Fortinet", "Cisco"
  
  // Risultati discovery
  installed: boolean("installed").default(false).notNull(),
  canReadConfigs: boolean("can_read_configs").default(false).notNull(),
  configCount: integer("config_count").default(0).notNull(),
  
  // Tipo automazione disponibile
  automationType: text("automation_type").notNull(), // "full", "credentials", "manual"
  description: text("description"),
  
  // Paths e info tecniche trovate
  installPath: text("install_path"), // Dove è installato il software
  configPath: text("config_path"), // Dove sono le configurazioni
  executablePath: text("executable_path"), // Path dell'eseguibile
  
  // Discovery metadata
  discoveryMethod: text("discovery_method").default("filesystem").notNull(), // "filesystem", "registry", "command"
  platform: text("platform").default("unknown").notNull(), // "macos", "windows", "linux"
  
  // Timestamps
  discoveredAt: timestamp("discovered_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

// VPN Configurations Discovery - Configurazioni trovate per ogni software
export const discoveredVpnConfigurations = pgTable("discovered_vpn_configurations", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: uuid("user_id").references(() => users.id).notNull(),
  discoveredSoftwareId: uuid("discovered_software_id").references(() => discoveredVpnSoftware.id).notNull(),
  
  // Identificatori configurazione
  configId: text("config_id").notNull(), // ID univoco della configurazione nel sistema
  name: text("name").notNull(), // Nome del profilo/connessione
  
  // Dettagli connessione
  server: text("server"), // Server VPN
  port: integer("port"), // Porta
  protocol: text("protocol"), // "UDP", "TCP", "IKEv2", etc.
  
  // Stato configurazione
  configured: boolean("configured").default(false).notNull(),
  active: boolean("active").default(false).notNull(),
  
  // Metadati configurazione
  configPath: text("config_path"), // Path del file di configurazione
  profileData: text("profile_data"), // Dati del profilo (JSON o testo)
  extractionMethod: text("extraction_method"), // "fccconfig", "xml_parse", "registry"
  
  // Discovery info
  discoveredAt: timestamp("discovered_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

// ============================================================================
// The Hub Up — Modulo F/G: Connection one-click (DETECT → CONNECT → LAUNCH)
// Generalizes vpn_software/discovered_vpn_configurations to ALL connection
// methods (vpn|vdi|hypervisor|rdp|sap_gui|direct) with a 3-state model.
// Extensions, not rewrites — the legacy VPN tables stay as they are.
// ============================================================================
export const connectionMethodKindEnum = pgEnum("connection_method_kind", [
  "vpn", "vdi", "hypervisor", "rdp", "sap_gui", "direct", "unknown",
]);
export const connectionMethodRoleEnum = pgEnum("connection_method_role", [
  "reachability", "customer_tunnel",
]);

// Data-driven catalog of connection-method signatures (evolves vpn_software).
// Adding a tool = adding a row, not writing code.
export const connectionMethodSignatures = pgTable("connection_method_signatures", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  organizationId: uuid("organization_id").references(() => organizations.id), // null = global/default signature
  signatureId: text("signature_id").notNull(), // e.g. "forticlient" — matches companion output
  kind: connectionMethodKindEnum("kind").default("vpn").notNull(),
  role: connectionMethodRoleEnum("role"), // reachability | customer_tunnel | null
  osList: text("os_list").array().default([]), // ["win","mac"]
  detect: jsonb("detect"), // per-OS detection descriptor (see spec §1.3)
  connect: jsonb("connect"), // cli_template / cred_injection / supports_saved_creds / requires_mfa
  enabled: boolean("enabled").default(true).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ({
  sigOrgIdx: index("conn_method_sig_org_idx").on(table.organizationId, table.signatureId),
}));

// Per-workstation discovered inventory with the 3-state model (installed/configured/connected).
export const discoveredConnectionMethods = pgTable("discovered_connection_methods", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: uuid("user_id").references(() => users.id).notNull(),
  organizationId: uuid("organization_id").references(() => organizations.id).notNull(),
  methodId: text("method_id").notNull(), // matches connection_method_signatures.signatureId
  kind: connectionMethodKindEnum("kind").default("unknown").notNull(),
  role: connectionMethodRoleEnum("role"),
  os: text("os"), // "mac" | "win"
  hostname: text("hostname"), // workstation hostname the inventory came from
  installed: boolean("installed").default(false).notNull(),
  configured: boolean("configured").default(false).notNull(),
  connected: boolean("connected").default(false).notNull(),
  version: text("version"),
  profiles: text("profiles").array().default([]), // profile identifiers (host/name) — NEVER credentials
  evidence: text("evidence").array().default([]),
  lastProbedAt: timestamp("last_probed_at").defaultNow().notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ({
  dcmUserHostIdx: index("discovered_conn_methods_user_host_idx").on(table.userId, table.hostname),
  dcmUserMethodUnique: uniqueIndex("discovered_conn_methods_user_host_method_idx").on(table.userId, table.hostname, table.methodId),
}));

// Hub Up module-run audit sink (Modulo G bootstrap; never stores secrets).
export const moduleRuns = pgTable("module_runs", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: uuid("user_id").references(() => users.id),
  organizationId: uuid("organization_id").references(() => organizations.id),
  module: text("module").notNull(),
  version: text("version"),
  sha256: text("sha256"),
  operator: text("operator"),
  exitCode: integer("exit_code"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// Hub Up job queue (server-triggered scan). L'app accoda un job; il companion
// installato sul Mac fa polling (outbound, regge NAT/firewall), esegue il probe
// e riporta l'inventario. Nessun segreto: solo stato + esito della scansione.
export const hubupJobs = pgTable("hubup_jobs", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: uuid("user_id").references(() => users.id).notNull(),
  organizationId: uuid("organization_id").references(() => organizations.id),
  module: text("module").default("discovery-mac").notNull(), // discovery-mac | connect
  status: text("status").default("queued").notNull(), // queued | running | done | error
  hostname: text("hostname"),      // riportato dal companion col risultato
  methodsCount: integer("methods_count"),
  error: text("error"),
  payload: jsonb("payload"),       // per module=connect: il piano di passi da eseguire
  result: jsonb("result"),         // esito per passo riportato dal companion
  requestedAt: timestamp("requested_at").defaultNow().notNull(),
  claimedAt: timestamp("claimed_at"),
  finishedAt: timestamp("finished_at"),
}, (table) => ({
  hubupJobsUserStatusIdx: index("hubup_jobs_user_status_idx").on(table.userId, table.status),
}));

// Heartbeat del companion: aggiornato ad ogni polling. Serve a sapere se un
// companion è mai stato installato (riga presente) e se è online (recente).
export const hubupCompanions = pgTable("hubup_companions", {
  userId: uuid("user_id").primaryKey().references(() => users.id),
  hostname: text("hostname"),
  lastSeenAt: timestamp("last_seen_at").defaultNow().notNull(),
});

// Token di arruolamento del companion: generato dalla UI (sessione già
// autenticata) e cablato nell'installer. Il companion lo usa come credenziale
// (Bearer) al posto di email/password — niente credenziali digitate sul Mac.
export const hubupEnrollTokens = pgTable("hubup_enroll_tokens", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  token: text("token").notNull().unique(),
  userId: uuid("user_id").references(() => users.id).notNull(),
  organizationId: uuid("organization_id").references(() => organizations.id),
  label: text("label"),
  revoked: boolean("revoked").default(false).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  lastUsedAt: timestamp("last_used_at"),
  expiresAt: timestamp("expires_at"),
});

// Token personali per l'API (`thu_…`): si salva solo l'hash SHA-256, mai il token in chiaro.
export const apiTokens = pgTable("api_tokens", {
  id: serial("id").primaryKey(),
  userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }).notNull(),
  // null = «tutte le mie organizzazioni»: l'organizzazione la indica ogni richiesta (X-Organization-Id).
  organizationId: uuid("organization_id").references(() => organizations.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  prefix: text("prefix").notNull(),
  createdAt: timestamp("created_at").defaultNow(),
  expiresAt: timestamp("expires_at").notNull(),
  revokedAt: timestamp("revoked_at"),
  lastUsedAt: timestamp("last_used_at"),
}, (table) => ({
  apiTokensUserIdx: index("api_tokens_user_idx").on(table.userId),
}));
export type ApiTokenRow = typeof apiTokens.$inferSelect;
export type InsertApiToken = typeof apiTokens.$inferInsert;

// Audit delle scritture (POST/PUT/PATCH/DELETE) fatte con un token API: chi, cosa, con quale esito.
// Mai il corpo della richiesta né la query string: possono contenere dati o segreti.
export const apiTokenWriteAudit = pgTable("api_token_write_audit", {
  id: serial("id").primaryKey(),
  tokenId: integer("token_id").references(() => apiTokens.id, { onDelete: "cascade" }).notNull(),
  userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }).notNull(),
  // Organizzazione effettiva della richiesta (null se non determinata).
  organizationId: uuid("organization_id").references(() => organizations.id, { onDelete: "set null" }),
  method: text("method").notNull(),
  path: text("path").notNull(),
  statusCode: integer("status_code").notNull(),
  durationMs: integer("duration_ms").notNull(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => ({
  apiTokenWriteAuditTokenIdx: index("api_token_write_audit_token_idx").on(table.tokenId, table.id),
  apiTokenWriteAuditOrgIdx: index("api_token_write_audit_org_idx").on(table.organizationId, table.createdAt),
}));
export type ApiTokenWriteAuditRow = typeof apiTokenWriteAudit.$inferSelect;
export type InsertApiTokenWriteAudit = typeof apiTokenWriteAudit.$inferInsert;

// Transport Request files (cofile and data file)
export const transportRequestStatusEnum = pgEnum("transport_request_status", ["development", "testing", "quality", "production", "released", "imported"]);
export const transportRequestTypeEnum = pgEnum("transport_request_type", ["workbench", "customizing", "copy", "relocate"]);

export const transportRequests = pgTable("transport_requests", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: uuid("user_id").references(() => users.id).notNull(),
  sapSystemId: uuid("sap_system_id").references(() => sapSystems.id).notNull(),
  projectId: uuid("project_id").references(() => projects.id),
  taskId: uuid("task_id").references(() => tasks.id),
  
  // Transport request details
  requestNumber: text("request_number").notNull().unique(), // DEVK9XXXXX
  description: text("description").notNull(),
  type: transportRequestTypeEnum("type").default("workbench").notNull(),
  status: transportRequestStatusEnum("status").default("development").notNull(),
  
  // Owner information
  owner: text("owner").notNull(), // SAP user who created the transport
  targetSystem: text("target_system"), // Target system for import
  
  // File information
  cofilePath: text("cofile_path"), // Path to cofile (control file)
  datafilePath: text("datafile_path"), // Path to data file
  cofileContent: text("cofile_content"), // Content of cofile for AI analysis
  
  // Metadata
  releaseDate: timestamp("release_date"),
  importDate: timestamp("import_date"),
  
  // Objects included (for AI documentation)
  includedObjects: text("included_objects").array().default([]), // List of SAP objects in transport
  
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// AI-generated intervention documentation
export const interventionDocumentStatusEnum = pgEnum("intervention_document_status", ["draft", "pending_review", "approved", "archived"]);
export const interventionDocumentTypeEnum = pgEnum("intervention_document_type", ["transport_analysis", "system_configuration", "troubleshooting", "development", "custom"]);

export const interventionDocuments = pgTable("intervention_documents", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: uuid("user_id").references(() => users.id).notNull(),
  projectId: uuid("project_id").references(() => projects.id),
  taskId: uuid("task_id").references(() => tasks.id),
  sapSystemId: uuid("sap_system_id").references(() => sapSystems.id),
  transportRequestId: uuid("transport_request_id").references(() => transportRequests.id),
  
  title: text("title").notNull(),
  type: interventionDocumentTypeEnum("type").default("transport_analysis").notNull(),
  status: interventionDocumentStatusEnum("status").default("draft").notNull(),
  
  // AI-generated content
  aiGeneratedContent: text("ai_generated_content").notNull(), // Main AI-generated documentation
  aiConfidenceScore: decimal("ai_confidence_score", { precision: 3, scale: 2 }), // 0.00-1.00
  aiModel: text("ai_model").default("gpt-5").notNull(), // AI model used for generation
  
  // Analysis data used for generation
  sourceFiles: text("source_files").array().default([]), // Files analyzed for generation
  analysisPrompt: text("analysis_prompt"), // Prompt used for AI generation
  
  // Manual edits and reviews
  manualEdits: text("manual_edits"), // User edits to AI content
  reviewNotes: text("review_notes"), // Review comments
  finalContent: text("final_content"), // Final approved content
  
  // Template and customization
  templateId: text("template_id"), // If using a specific template
  customFields: text("custom_fields"), // JSON for custom client-specific fields
  
  // Metadata
  generatedAt: timestamp("generated_at").defaultNow().notNull(),
  reviewedAt: timestamp("reviewed_at"),
  approvedAt: timestamp("approved_at"),
  
  // Export and sharing
  exportedFormats: text("exported_formats").array().default([]), // pdf, docx, html
  sharedWithClient: boolean("shared_with_client").default(false).notNull(),
  clientAccessUrl: text("client_access_url"), // Secure URL for client access
  
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Email training selections - Manual selections for algorithm training
// ✅ MODULAR DESIGN: All selection types follow the same pattern
export const selectionTypeEnum = pgEnum("selection_type", [
  "body", "header", "thread", "signatureBody", "signatureHeader", "mailThread"
]);

export const emailTrainingSelections = pgTable("email_training_selections", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  messageId: uuid("message_id").references(() => messages.id).notNull(),
  userId: uuid("user_id").references(() => users.id).notNull(),
  // ✅ UNIFIED: All selection types use the same structure
  selectionType: selectionTypeEnum("selection_type").notNull(),
  selectedText: text("selected_text").notNull(),
  sourceMessageId: uuid("source_message_id"), // Optional: for thread types that need source tracking
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Relations
export const usersRelations = relations(users, ({ many }) => ({
  projects: many(projects),
  tasks: many(tasks),
  assignedTasks: many(tasks, { relationName: "assignedTasks" }),
  partners: many(partners),
  deals: many(deals),
  calendarEvents: many(calendarEvents),
  timeEntries: many(timeEntries),
  messages: many(messages),
  comments: many(comments),
  emailConfigs: many(emailConfigs),
  timeNormalizationConfigs: many(timeNormalizationConfigs),
  salesOrders: many(salesOrders),
  rateAgreements: many(rateAgreements),
  humanResources: many(humanResources),
  linkedHumanResources: many(humanResources, { relationName: "linkedUser" }),
  sapSystems: many(sapSystems),
  sapSystemCredentials: many(sapSystemCredentials),
  vpnConnections: many(vpnConnections),
  vpnCredentials: many(vpnCredentials),
  transportRequests: many(transportRequests),
  interventionDocuments: many(interventionDocuments),
}));

export const projectsRelations = relations(projects, ({ one, many }) => ({
  user: one(users, { fields: [projects.userId], references: [users.id] }),
  client: one(partners, { fields: [projects.clientId], references: [partners.id] }),
  deal: one(deals, { fields: [projects.dealId], references: [deals.id] }),
  parentProject: one(projects, { fields: [projects.parentProjectId], references: [projects.id], relationName: "ProjectHierarchy" }),
  subProjects: many(projects, { relationName: "ProjectHierarchy" }),
  tasks: many(tasks),
  planningWindows: many(planningWindows),
  calendarEvents: many(calendarEvents),
  messages: many(messages),
  comments: many(comments),
  sapSystems: many(sapSystems),
  transportRequests: many(transportRequests),
  sapTransportRequests: many(sapTransportRequests),
  interventionDocuments: many(interventionDocuments),
}));

export const tasksRelations = relations(tasks, ({ one, many }) => ({
  user: one(users, { fields: [tasks.userId], references: [users.id] }),
  assignedUser: one(users, { fields: [tasks.assignedTo], references: [users.id], relationName: "assignedTasks" }),
  project: one(projects, { fields: [tasks.projectId], references: [projects.id] }),
  parentTask: one(tasks, { fields: [tasks.parentTaskId], references: [tasks.id], relationName: "TaskHierarchy" }),
  subTasks: many(tasks, { relationName: "TaskHierarchy" }),
  timeEntries: many(timeEntries),
  messages: many(messages),
  comments: many(comments),
  transportRequests: many(transportRequests),
  interventionDocuments: many(interventionDocuments),
  requiredSkills: many(taskRequiredSkills),
}));

export const partnersRelations = relations(partners, ({ one, many }) => ({
  user: one(users, { fields: [partners.userId], references: [users.id] }),
  organization: one(organizations, { fields: [partners.organizationId], references: [organizations.id], relationName: "organizationPartners" }),
  parentPartner: one(partners, { fields: [partners.parentPartnerId], references: [partners.id], relationName: "parentPartner" }),
  operationalAddresses: many(partners, { relationName: "parentPartner" }), // Sedi operative collegate
  projects: many(projects),
  deals: many(deals),
  calendarEvents: many(calendarEvents),
  messages: many(messages),
  salesOrders: many(salesOrders),
  sapSystems: many(sapSystems),
  vpnConnections: many(vpnConnections),
  vpnSystems: many(vpnSystems),
  contacts: many(contacts),
}));

export const skillCatalog = pgTable("skill_catalog", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  parentId: uuid("parent_id"),
  description: text("description"),
  icon: text("icon"),
  sortOrder: integer("sort_order").default(0).notNull(),
  isActive: boolean("is_active").default(true).notNull(),
  organizationId: uuid("organization_id").references(() => organizations.id).notNull(),
  userId: uuid("user_id").references(() => users.id).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const skillCatalogRelations = relations(skillCatalog, ({ one, many }) => ({
  parent: one(skillCatalog, { fields: [skillCatalog.parentId], references: [skillCatalog.id], relationName: "skillChildren" }),
  children: many(skillCatalog, { relationName: "skillChildren" }),
}));

export const resourceSkills = pgTable("resource_skills", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  humanResourceId: uuid("human_resource_id").references(() => humanResources.id).notNull(),
  skillName: text("skill_name").notNull(),
  proficiencyLevel: integer("proficiency_level").default(3).notNull(),
  isPrimary: boolean("is_primary").default(false).notNull(),
  organizationId: uuid("organization_id").references(() => organizations.id).notNull(),
  userId: uuid("user_id").references(() => users.id).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const resourceAvailability = pgTable("resource_availability", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  humanResourceId: uuid("human_resource_id").references(() => humanResources.id).notNull(),
  weeklyHours: real("weekly_hours").default(40).notNull(),
  effectiveFrom: timestamp("effective_from").notNull(),
  effectiveTo: timestamp("effective_to"),
  organizationId: uuid("organization_id").references(() => organizations.id).notNull(),
  userId: uuid("user_id").references(() => users.id).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// Assenze, festività e allocazioni previsionali (voce 415). Date di calendario YYYY-MM-DD, estremi inclusi.
export const timeOffTypeEnum = pgEnum("time_off_type", ["vacation", "leave", "sick", "training", "other"]);
export const resourceAllocationStatusEnum = pgEnum("resource_allocation_status", ["tentative", "confirmed"]);

// Ferie, permessi e indisponibilità della risorsa: tolte dalla capacità (giornata intera o ore al giorno).
export const resourceTimeOff = pgTable("resource_time_off", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  organizationId: uuid("organization_id").references(() => organizations.id).notNull(),
  userId: uuid("user_id").references(() => users.id).notNull(),
  humanResourceId: uuid("human_resource_id").references(() => humanResources.id, { onDelete: "cascade" }).notNull(),
  startDate: date("start_date", { mode: "string" }).notNull(),
  endDate: date("end_date", { mode: "string" }).notNull(),
  type: timeOffTypeEnum("type").default("vacation").notNull(),
  hoursPerDay: real("hours_per_day"), // null = giornata intera
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ({
  resourceIdx: index("resource_time_off_resource_idx").on(table.organizationId, table.humanResourceId),
}));

// Calendario delle festività dell'organizzazione: giorni non lavorativi per tutte le sue risorse.
export const organizationHolidays = pgTable("organization_holidays", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  organizationId: uuid("organization_id").references(() => organizations.id).notNull(),
  userId: uuid("user_id").references(() => users.id).notNull(),
  date: date("date", { mode: "string" }).notNull(),
  name: text("name").notNull(),
  recurring: boolean("recurring").default(false).notNull(), // stesso giorno e mese ogni anno
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => ({
  orgDateUnique: uniqueIndex("organization_holidays_org_date_idx").on(table.organizationId, table.date),
}));

// Prenotazione di una risorsa (o di un ruolo) su un progetto o su una trattativa: ore totali nel periodo.
export const resourceAllocations = pgTable("resource_allocations", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  organizationId: uuid("organization_id").references(() => organizations.id).notNull(),
  userId: uuid("user_id").references(() => users.id).notNull(),
  humanResourceId: uuid("human_resource_id").references(() => humanResources.id, { onDelete: "cascade" }),
  role: text("role"), // in alternativa alla risorsa
  projectId: uuid("project_id").references(() => projects.id, { onDelete: "cascade" }),
  dealId: uuid("deal_id").references(() => deals.id, { onDelete: "cascade" }),
  startDate: date("start_date", { mode: "string" }).notNull(),
  endDate: date("end_date", { mode: "string" }).notNull(),
  hours: decimal("hours", { precision: 8, scale: 2 }).notNull(),
  status: resourceAllocationStatusEnum("status").default("tentative").notNull(),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ({
  orgIdx: index("resource_allocations_org_idx").on(table.organizationId, table.startDate),
}));

export type ResourceTimeOff = typeof resourceTimeOff.$inferSelect;
export type OrganizationHoliday = typeof organizationHolidays.$inferSelect;
export type ResourceAllocation = typeof resourceAllocations.$inferSelect;

// Dipendenze tra task (voce 416): il successore parte dopo la fine del predecessore più il ritardo in giorni
// (negativo = anticipo). Solo fine-inizio; predecessore e successore dello stesso progetto, senza cicli.
export const taskDependencies = pgTable("task_dependencies", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  organizationId: uuid("organization_id").references(() => organizations.id).notNull(),
  userId: uuid("user_id").references(() => users.id).notNull(),
  predecessorTaskId: uuid("predecessor_task_id").references(() => tasks.id, { onDelete: "cascade" }).notNull(),
  successorTaskId: uuid("successor_task_id").references(() => tasks.id, { onDelete: "cascade" }).notNull(),
  type: text("type").default("finish_to_start").notNull(),
  lagDays: integer("lag_days").default(0).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => ({
  pairUnique: uniqueIndex("task_dependencies_pair_idx").on(table.predecessorTaskId, table.successorTaskId),
  successorIdx: index("task_dependencies_successor_idx").on(table.successorTaskId),
}));

// Fotografia del piano concordato (voce 416): date e stime di milestone e task al momento dell'ordine.
// Le voci sono immutabili e servono a misurare lo scostamento del piano corrente.
export interface ProjectBaselineItem {
  kind: "milestone" | "task";
  id: string;
  name: string;
  milestoneId: string | null;
  startDate: string | null; // YYYY-MM-DD
  endDate: string | null; // YYYY-MM-DD
  estimatedHours: number | null;
}

export const projectBaselines = pgTable("project_baselines", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  organizationId: uuid("organization_id").references(() => organizations.id).notNull(),
  userId: uuid("user_id").references(() => users.id).notNull(),
  projectId: uuid("project_id").references(() => projects.id, { onDelete: "cascade" }).notNull(),
  salesOrderId: uuid("sales_order_id").references(() => salesOrders.id, { onDelete: "set null" }),
  name: text("name").notNull(),
  note: text("note"),
  items: jsonb("items").$type<ProjectBaselineItem[]>().notNull(),
  capturedAt: timestamp("captured_at").defaultNow().notNull(),
}, (table) => ({
  projectIdx: index("project_baselines_project_idx").on(table.organizationId, table.projectId),
}));

export type TaskDependency = typeof taskDependencies.$inferSelect;
export type ProjectBaseline = typeof projectBaselines.$inferSelect;

export const humanResourcesRelations = relations(humanResources, ({ one, many }) => ({
  user: one(users, { fields: [humanResources.userId], references: [users.id] }),
  linkedUser: one(users, { fields: [humanResources.linkedUserId], references: [users.id], relationName: "linkedUser" }),
  externalOrganization: one(organizations, { fields: [humanResources.externalOrganizationId], references: [organizations.id], relationName: "externalOrgResources" }),
  projectAssignments: many(projectAssignments),
  skills: many(resourceSkills),
  availability: many(resourceAvailability),
}));

export const resourceSkillsRelations = relations(resourceSkills, ({ one }) => ({
  humanResource: one(humanResources, { fields: [resourceSkills.humanResourceId], references: [humanResources.id] }),
}));

export const resourceAvailabilityRelations = relations(resourceAvailability, ({ one }) => ({
  humanResource: one(humanResources, { fields: [resourceAvailability.humanResourceId], references: [humanResources.id] }),
}));

export const taskRequiredSkills = pgTable("task_required_skills", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  taskId: uuid("task_id").references(() => tasks.id, { onDelete: "cascade" }).notNull(),
  skillName: text("skill_name").notNull(),
  requiredLevel: integer("required_level").default(3).notNull(),
  organizationId: uuid("organization_id").references(() => organizations.id).notNull(),
  userId: uuid("user_id").references(() => users.id).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const taskRequiredSkillsRelations = relations(taskRequiredSkills, ({ one }) => ({
  task: one(tasks, { fields: [taskRequiredSkills.taskId], references: [tasks.id] }),
}));

export const resourceSkillAssessments = pgTable("resource_skill_assessments", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  resourceId: uuid("resource_id").references(() => humanResources.id, { onDelete: "cascade" }).notNull(),
  skillId: uuid("skill_id").references(() => skillCatalog.id, { onDelete: "cascade" }).notNull(),
  level: integer("level").notNull(),
  confidence: real("confidence").default(0.6).notNull(),
  lastUsed: text("last_used"),
  source: text("source").default("SELF").notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const resourceSkillAssessmentsRelations = relations(resourceSkillAssessments, ({ one }) => ({
  resource: one(humanResources, { fields: [resourceSkillAssessments.resourceId], references: [humanResources.id] }),
  skill: one(skillCatalog, { fields: [resourceSkillAssessments.skillId], references: [skillCatalog.id] }),
}));

export const projectSkillRequirements = pgTable("project_skill_requirements", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  projectId: uuid("project_id").references(() => projects.id, { onDelete: "cascade" }).notNull(),
  skillId: uuid("skill_id").references(() => skillCatalog.id, { onDelete: "cascade" }).notNull(),
  requiredLevel: integer("required_level").notNull(),
  mode: text("mode").default("SCORE").notNull(),
  weight: real("weight").default(1.0).notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const projectSkillRequirementsRelations = relations(projectSkillRequirements, ({ one }) => ({
  project: one(projects, { fields: [projectSkillRequirements.projectId], references: [projects.id] }),
  skill: one(skillCatalog, { fields: [projectSkillRequirements.skillId], references: [skillCatalog.id] }),
}));

export const taskSkillRequirements = pgTable("task_skill_requirements", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  taskId: uuid("task_id").references(() => tasks.id, { onDelete: "cascade" }).notNull(),
  skillId: uuid("skill_id").references(() => skillCatalog.id, { onDelete: "cascade" }).notNull(),
  requiredLevel: integer("required_level").notNull(),
  mode: text("mode").default("SCORE").notNull(),
  weight: real("weight").default(1.0).notNull(),
  override: integer("override").default(0).notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const taskSkillRequirementsRelations = relations(taskSkillRequirements, ({ one }) => ({
  task: one(tasks, { fields: [taskSkillRequirements.taskId], references: [tasks.id] }),
  skill: one(skillCatalog, { fields: [taskSkillRequirements.skillId], references: [skillCatalog.id] }),
}));

export const dealsRelations = relations(deals, ({ one, many }) => ({
  user: one(users, { fields: [deals.userId], references: [users.id] }),
  partner: one(partners, { fields: [deals.partnerId], references: [partners.id] }),
  projects: many(projects),
  calendarEvents: many(calendarEvents),
}));

export const calendarEventsRelations = relations(calendarEvents, ({ one }) => ({
  user: one(users, { fields: [calendarEvents.userId], references: [users.id] }),
  project: one(projects, { fields: [calendarEvents.projectId], references: [projects.id] }),
  partner: one(partners, { fields: [calendarEvents.partnerId], references: [partners.id] }),
  deal: one(deals, { fields: [calendarEvents.dealId], references: [deals.id] }),
}));

export const planningWindowsRelations = relations(planningWindows, ({ one }) => ({
  project: one(projects, { fields: [planningWindows.projectId], references: [projects.id] }),
}));

export const timeEntriesRelations = relations(timeEntries, ({ one }) => ({
  user: one(users, { fields: [timeEntries.userId], references: [users.id] }),
  task: one(tasks, { fields: [timeEntries.taskId], references: [tasks.id] }),
}));

export const timesheetsRelations = relations(timesheets, ({ one }) => ({
  user: one(users, { fields: [timesheets.userId], references: [users.id] }),
}));

export const messagesRelations = relations(messages, ({ one, many }) => ({
  user: one(users, { fields: [messages.userId], references: [users.id] }),
  project: one(projects, { fields: [messages.projectId], references: [projects.id] }),
  task: one(tasks, { fields: [messages.taskId], references: [tasks.id] }),
  partner: one(partners, { fields: [messages.partnerId], references: [partners.id] }),
  comments: many(comments),
  messageLinks: many(messageLinks),
  proposals: many(proposals),
}));

export const contactsRelations = relations(contacts, ({ one }) => ({
  user: one(users, { fields: [contacts.userId], references: [users.id] }),
  organization: one(organizations, { fields: [contacts.organizationId], references: [organizations.id] }),
  partner: one(partners, { fields: [contacts.partnerId], references: [partners.id] }),
}));

export const proposalsRelations = relations(proposals, ({ one, many }) => ({
  user: one(users, { fields: [proposals.userId], references: [users.id] }),
  organization: one(organizations, { fields: [proposals.organizationId], references: [organizations.id] }),
  message: one(messages, { fields: [proposals.messageId], references: [messages.id] }),
  appliedByUser: one(users, { fields: [proposals.appliedBy], references: [users.id] }),
  discussions: many(proposalDiscussions),
}));

export const proposalDiscussionsRelations = relations(proposalDiscussions, ({ one }) => ({
  proposal: one(proposals, { fields: [proposalDiscussions.proposalId], references: [proposals.id] }),
  user: one(users, { fields: [proposalDiscussions.userId], references: [users.id] }),
  organization: one(organizations, { fields: [proposalDiscussions.organizationId], references: [organizations.id] }),
}));

export const commentsRelations = relations(comments, ({ one }) => ({
  user: one(users, { fields: [comments.userId], references: [users.id] }),
  project: one(projects, { fields: [comments.projectId], references: [projects.id] }),
  task: one(tasks, { fields: [comments.taskId], references: [tasks.id] }),
  message: one(messages, { fields: [comments.messageId], references: [messages.id] }),
}));

export const emailConfigsRelations = relations(emailConfigs, ({ one }) => ({
  user: one(users, { fields: [emailConfigs.userId], references: [users.id] }),
  organization: one(organizations, { fields: [emailConfigs.organizationId], references: [organizations.id] }),
}));

export const timeNormalizationConfigsRelations = relations(timeNormalizationConfigs, ({ one }) => ({
  user: one(users, {
    fields: [timeNormalizationConfigs.userId],
    references: [users.id],
  }),
}));

export const salesOrdersRelations = relations(salesOrders, ({ one, many }) => ({
  user: one(users, {
    fields: [salesOrders.userId],
    references: [users.id],
  }),
  partner: one(partners, {
    fields: [salesOrders.partnerId],
    references: [partners.id],
  }),
  items: many(salesOrderItems),
}));

export const salesOrderItemsRelations = relations(salesOrderItems, ({ one }) => ({
  salesOrder: one(salesOrders, {
    fields: [salesOrderItems.salesOrderId],
    references: [salesOrders.id],
  }),
  project: one(projects, {
    fields: [salesOrderItems.projectId],
    references: [projects.id],
  }),
  task: one(tasks, {
    fields: [salesOrderItems.taskId],
    references: [tasks.id],
  }),
}));

export const rateAgreementsRelations = relations(rateAgreements, ({ one }) => ({
  user: one(users, {
    fields: [rateAgreements.userId],
    references: [users.id],
  }),
}));

// SAP System Relations
export const sapSystemsRelations = relations(sapSystems, ({ one, many }) => ({
  user: one(users, { fields: [sapSystems.userId], references: [users.id] }),
  partner: one(partners, { fields: [sapSystems.partnerId], references: [partners.id] }),
  project: one(projects, { fields: [sapSystems.projectId], references: [projects.id] }),
  vpnConnection: one(vpnConnections, { fields: [sapSystems.vpnConnectionId], references: [vpnConnections.id] }),
  credentials: many(sapSystemCredentials),
  transportRequests: many(transportRequests),
  interventionDocuments: many(interventionDocuments),
}));

export const sapSystemCredentialsRelations = relations(sapSystemCredentials, ({ one }) => ({
  user: one(users, { fields: [sapSystemCredentials.userId], references: [users.id] }),
  sapSystem: one(sapSystems, { fields: [sapSystemCredentials.sapSystemId], references: [sapSystems.id] }),
}));

export const vpnSoftwareRelations = relations(vpnSoftware, ({ many }) => ({
  vpnSystems: many(vpnSystems),
}));

export const vpnSystemsRelations = relations(vpnSystems, ({ one }) => ({
  user: one(users, { fields: [vpnSystems.userId], references: [users.id] }),
  partner: one(partners, { fields: [vpnSystems.partnerId], references: [partners.id] }),
  vpnSoftware: one(vpnSoftware, { fields: [vpnSystems.vpnSoftwareId], references: [vpnSoftware.id] }),
}));

export const vpnConnectionsRelations = relations(vpnConnections, ({ one, many }) => ({
  user: one(users, { fields: [vpnConnections.userId], references: [users.id] }),
  partner: one(partners, { fields: [vpnConnections.partnerId], references: [partners.id] }),
  credentials: many(vpnCredentials),
  sapSystems: many(sapSystems),
}));

export const vpnCredentialsRelations = relations(vpnCredentials, ({ one }) => ({
  user: one(users, { fields: [vpnCredentials.userId], references: [users.id] }),
  vpnConnection: one(vpnConnections, { fields: [vpnCredentials.vpnConnectionId], references: [vpnConnections.id] }),
}));

export const transportRequestsRelations = relations(transportRequests, ({ one, many }) => ({
  user: one(users, { fields: [transportRequests.userId], references: [users.id] }),
  sapSystem: one(sapSystems, { fields: [transportRequests.sapSystemId], references: [sapSystems.id] }),
  project: one(projects, { fields: [transportRequests.projectId], references: [projects.id] }),
  task: one(tasks, { fields: [transportRequests.taskId], references: [tasks.id] }),
  interventionDocuments: many(interventionDocuments),
}));

export const interventionDocumentsRelations = relations(interventionDocuments, ({ one }) => ({
  user: one(users, { fields: [interventionDocuments.userId], references: [users.id] }),
  project: one(projects, { fields: [interventionDocuments.projectId], references: [projects.id] }),
  task: one(tasks, { fields: [interventionDocuments.taskId], references: [tasks.id] }),
  sapSystem: one(sapSystems, { fields: [interventionDocuments.sapSystemId], references: [sapSystems.id] }),
  transportRequest: one(transportRequests, { fields: [interventionDocuments.transportRequestId], references: [transportRequests.id] }),
}));

// Insert schemas
export const insertUserSchema = createInsertSchema(users).omit({
  id: true,
  createdAt: true,
}).extend({
  // Make password optional for OAuth users
  password: z.string().optional(),
  username: z.string().optional(),
});

// Organization schemas
export const insertOrganizationSchema = createInsertSchema(organizations).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertUserOrganizationSchema = createInsertSchema(userOrganizations).omit({
  id: true,
  createdAt: true,
});

export const insertProjectSchema = createInsertSchema(projects).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  organizationId: true, // Auto-filled from user session
});

export const insertProjectShareSchema = createInsertSchema(projectShares).omit({
  id: true,
  createdAt: true,
  sharedAt: true,
  sourceOrganizationId: true, // Auto-filled from project
  sharedByUserId: true, // Auto-filled from user session
});

export const insertTaskSchema = createInsertSchema(tasks).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  completedAt: true,
  organizationId: true, // Auto-filled from user session
});

export const insertPartnerSchema = createInsertSchema(partners).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  organizationId: true, // Auto-filled from user session
});

// Partner Email/Phone schemas for 1:N relationships
export const insertPartnerEmailSchema = createInsertSchema(partnerEmails).omit({
  id: true,
  createdAt: true,
});
export type InsertPartnerEmail = z.infer<typeof insertPartnerEmailSchema>;
export type PartnerEmail = typeof partnerEmails.$inferSelect;

export const insertPartnerPhoneSchema = createInsertSchema(partnerPhones).omit({
  id: true,
  createdAt: true,
});
export type InsertPartnerPhone = z.infer<typeof insertPartnerPhoneSchema>;
export type PartnerPhone = typeof partnerPhones.$inferSelect;

export const insertContactSchema = createInsertSchema(contacts).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  organizationId: true, // Auto-filled from user session
});

export const insertProjectContactSchema = createInsertSchema(projectContacts).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  organizationId: true,
});

export const insertDealSchema = createInsertSchema(deals).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  actualCloseDate: true,
  organizationId: true, // Auto-filled from user session
});

export const insertCalendarSchema = createInsertSchema(calendars).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  organizationId: true, // Auto-filled from user session
});

export const insertCalendarEventSchema = createInsertSchema(calendarEvents).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  organizationId: true, // Auto-filled from user session
});

export const insertPlanningWindowSchema = createInsertSchema(planningWindows).omit({
  id: true,
  userId: true, // Auto-filled from user session
  createdAt: true,
  updatedAt: true,
}).extend({
  projectId: z.string().nullable().optional(),
  parentPlanningWindowId: z.string().nullable().optional(),
  startTime: z.string().optional(),
  endTime: z.string().optional(),
  daysOfWeek: z.array(z.number().min(1).max(7)).optional(),
  excludedDates: z.array(z.string()).optional(),
});

export const insertTimeEntrySchema = createInsertSchema(timeEntries).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  duration: true,
  salesOrderItemId: true, // Lo imposta solo la conversione in ordine
  // Voce 413: stato di approvazione e tariffe congelate li gestisce solo il server.
  approvalStatus: true,
  approvedAt: true,
  billRate: true,
  billRateCurrency: true,
  rateAgreementId: true,
  ratePartnerId: true,
  costRate: true,
  ratesFrozenAt: true,
});

export const insertProposalSchema = createInsertSchema(proposals).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type InsertProposal = z.infer<typeof insertProposalSchema>;
export type Proposal = typeof proposals.$inferSelect;

export const insertProposalDiscussionSchema = createInsertSchema(proposalDiscussions).omit({
  id: true,
  createdAt: true,
});
export type InsertProposalDiscussion = z.infer<typeof insertProposalDiscussionSchema>;
export type ProposalDiscussion = typeof proposalDiscussions.$inferSelect;

export const insertMessageSchema = createInsertSchema(messages).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
}).extend({
  attachments: z.array(z.string()).optional(),
  references: z.array(z.string()).optional(),
});

export const insertCommentSchema = createInsertSchema(comments).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertMessageLinkSchema = createInsertSchema(messageLinks).omit({
  id: true,
  createdAt: true,
  organizationId: true, // Auto-filled from user session
});

export const insertOrganizationDomainSchema = createInsertSchema(organizationDomains).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertEmailConfigSchema = createInsertSchema(emailConfigs).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertTimeNormalizationConfigSchema = createInsertSchema(timeNormalizationConfigs).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertSalesOrderSchema = createInsertSchema(salesOrders).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  orderNumber: true,
});

export const insertSalesOrderItemSchema = createInsertSchema(salesOrderItems).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
}).extend({
  timeEntryIds: z.array(z.string()),
});

export const insertRateAgreementSchema = createInsertSchema(rateAgreements).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
}).extend({
  groupingFields: z.array(z.string()),
  groupingValues: z.string(), // JSON string
});

export const insertQuoteSchema = createInsertSchema(quotes).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  quoteNumber: true,
  convertedToOrderId: true,
  convertedAt: true,
});

export const insertQuoteItemSchema = createInsertSchema(quoteItems).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

// Types
export type User = typeof users.$inferSelect;
export type InsertUser = z.infer<typeof insertUserSchema>;

// Organization types
export type Organization = typeof organizations.$inferSelect;
export type InsertOrganization = z.infer<typeof insertOrganizationSchema>;
export type UserOrganization = typeof userOrganizations.$inferSelect;
export type InsertUserOrganization = z.infer<typeof insertUserOrganizationSchema>;
export type Project = typeof projects.$inferSelect;
export type InsertProject = z.infer<typeof insertProjectSchema>;
export type ProjectShare = typeof projectShares.$inferSelect;
export type InsertProjectShare = z.infer<typeof insertProjectShareSchema>;
export type Task = typeof tasks.$inferSelect;
export type InsertTask = z.infer<typeof insertTaskSchema>;
export type Partner = typeof partners.$inferSelect;
export type InsertPartner = z.infer<typeof insertPartnerSchema>;
export type Contact = typeof contacts.$inferSelect;
export type InsertContact = z.infer<typeof insertContactSchema>;
export type ProjectContact = typeof projectContacts.$inferSelect;
export type InsertProjectContact = z.infer<typeof insertProjectContactSchema>;
export type Notification = typeof notifications.$inferSelect;
export type Workflow = typeof workflows.$inferSelect;
export type Deal = typeof deals.$inferSelect;
export type InsertDeal = z.infer<typeof insertDealSchema>;
export type Calendar = typeof calendars.$inferSelect;
export type InsertCalendar = z.infer<typeof insertCalendarSchema>;
export type CalendarEvent = typeof calendarEvents.$inferSelect;
export type InsertCalendarEvent = z.infer<typeof insertCalendarEventSchema>;
export type PlanningWindow = typeof planningWindows.$inferSelect;
export type InsertPlanningWindow = z.infer<typeof insertPlanningWindowSchema>;
export const insertTimesheetSchema = createInsertSchema(timesheets).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  // Voce 413: l'approvazione si registra solo da POST /api/timesheets/:id/approve.
  approvedAt: true,
  approvedByName: true,
  approvedByUserId: true,
  approvalNote: true,
});

export type TimeEntry = typeof timeEntries.$inferSelect;
export type InsertTimeEntry = z.infer<typeof insertTimeEntrySchema>;
export type Timesheet = typeof timesheets.$inferSelect;
export type InsertTimesheet = z.infer<typeof insertTimesheetSchema>;
export type Message = typeof messages.$inferSelect;
export type InsertMessage = z.infer<typeof insertMessageSchema>;
export type Comment = typeof comments.$inferSelect;
export type InsertComment = z.infer<typeof insertCommentSchema>;
export type MessageLink = typeof messageLinks.$inferSelect;
export type InsertMessageLink = z.infer<typeof insertMessageLinkSchema>;
export type OrganizationDomain = typeof organizationDomains.$inferSelect;
export type InsertOrganizationDomain = z.infer<typeof insertOrganizationDomainSchema>;
export type EmailConfig = typeof emailConfigs.$inferSelect;
export type InsertEmailConfig = z.infer<typeof insertEmailConfigSchema>;
export type TimeNormalizationConfig = typeof timeNormalizationConfigs.$inferSelect;
export type InsertTimeNormalizationConfig = z.infer<typeof insertTimeNormalizationConfigSchema>;
export type SalesOrder = typeof salesOrders.$inferSelect;
export type InsertSalesOrder = z.infer<typeof insertSalesOrderSchema>;
export type SalesOrderItem = typeof salesOrderItems.$inferSelect;
export type InsertSalesOrderItem = z.infer<typeof insertSalesOrderItemSchema>;
export type RateAgreement = typeof rateAgreements.$inferSelect;
export type InsertRateAgreement = z.infer<typeof insertRateAgreementSchema>;
export type Quote = typeof quotes.$inferSelect;
export type InsertQuote = z.infer<typeof insertQuoteSchema>;
export type QuoteItem = typeof quoteItems.$inferSelect;
export type InsertQuoteItem = z.infer<typeof insertQuoteItemSchema>;

export const insertHumanResourceSchema = createInsertSchema(humanResources).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertSkillCatalogSchema = createInsertSchema(skillCatalog).omit({
  id: true,
  createdAt: true,
});

export const insertResourceSkillSchema = createInsertSchema(resourceSkills).omit({
  id: true,
  createdAt: true,
});

export const insertResourceAvailabilitySchema = createInsertSchema(resourceAvailability).omit({
  id: true,
  createdAt: true,
});

export const insertTaskRequiredSkillSchema = createInsertSchema(taskRequiredSkills).omit({
  id: true,
  createdAt: true,
});

// SAP Insert Schemas
export const insertSapSystemSchema = createInsertSchema(sapSystems).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertSapSystemCredentialsSchema = createInsertSchema(sapSystemCredentials).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  lastUsed: true,
  usageCount: true,
});

export const insertVpnConnectionSchema = createInsertSchema(vpnConnections).omit({
  id: true,
  userId: true, // Auto-filled from user session
  createdAt: true,
  updatedAt: true,
  lastConnected: true,
  connectionDuration: true,
  scriptGeneratedAt: true, // Auto-generated when script is created
  scriptValidatedAt: true, // Auto-generated when script is tested
}).extend({
  allowedIpRanges: z.array(z.string()).optional(),
  dnsServers: z.array(z.string()).optional(),
});

export const insertVpnCredentialsSchema = createInsertSchema(vpnCredentials).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  lastUsed: true,
  usageCount: true,
}).extend({
  backupCodes: z.array(z.string()).optional(),
});

export const insertTransportRequestSchema = createInsertSchema(transportRequests).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  releaseDate: true,
  importDate: true,
}).extend({
  includedObjects: z.array(z.string()).optional(),
});

export const insertInterventionDocumentSchema = createInsertSchema(interventionDocuments).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  generatedAt: true,
  reviewedAt: true,
  approvedAt: true,
}).extend({
  sourceFiles: z.array(z.string()).optional(),
  exportedFormats: z.array(z.string()).optional(),
});

// System Credentials Insert Schema
export const insertSystemCredentialsSchema = createInsertSchema(systemCredentials).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  lastUsed: true,
  usageCount: true,
});

// VPN Software Insert Schema
export const insertVpnSoftwareSchema = createInsertSchema(vpnSoftware).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
}).extend({
  supportedPlatforms: z.array(z.string()).optional(),
});

// VPN Systems Insert Schema
export const insertVpnSystemsSchema = createInsertSchema(vpnSystems).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  lastConnected: true,
});

// Discovery VPN Insert Schemas
export const insertDiscoveredVpnSoftwareSchema = createInsertSchema(discoveredVpnSoftware).omit({
  id: true,
  discoveredAt: true,
  updatedAt: true,
});

export const insertDiscoveredVpnConfigurationSchema = createInsertSchema(discoveredVpnConfigurations).omit({
  id: true,
  discoveredAt: true,
  updatedAt: true,
});

// The Hub Up — connection discovery (Modulo F)
export const insertConnectionMethodSignatureSchema = createInsertSchema(connectionMethodSignatures).omit({
  id: true, createdAt: true, updatedAt: true, organizationId: true,
});
export const insertDiscoveredConnectionMethodSchema = createInsertSchema(discoveredConnectionMethods).omit({
  id: true, createdAt: true, updatedAt: true, organizationId: true,
});
export type ConnectionMethodSignature = typeof connectionMethodSignatures.$inferSelect;
export type DiscoveredConnectionMethod = typeof discoveredConnectionMethods.$inferSelect;
export type InsertDiscoveredConnectionMethod = z.infer<typeof insertDiscoveredConnectionMethodSchema>;

// All Types
export type HumanResource = typeof humanResources.$inferSelect;
export type InsertHumanResource = z.infer<typeof insertHumanResourceSchema>;
export type SkillCatalog = typeof skillCatalog.$inferSelect;
export type InsertSkillCatalog = z.infer<typeof insertSkillCatalogSchema>;
export type ResourceSkill = typeof resourceSkills.$inferSelect;
export type InsertResourceSkill = z.infer<typeof insertResourceSkillSchema>;
export type ResourceAvailability = typeof resourceAvailability.$inferSelect;
export type InsertResourceAvailability = z.infer<typeof insertResourceAvailabilitySchema>;
export type TaskRequiredSkill = typeof taskRequiredSkills.$inferSelect;
export type InsertTaskRequiredSkill = z.infer<typeof insertTaskRequiredSkillSchema>;

export const insertResourceSkillAssessmentSchema = createInsertSchema(resourceSkillAssessments).omit({
  id: true,
});
export const insertProjectSkillRequirementSchema = createInsertSchema(projectSkillRequirements).omit({
  id: true,
});
export const insertTaskSkillRequirementSchema = createInsertSchema(taskSkillRequirements).omit({
  id: true,
});
export type ResourceSkillAssessment = typeof resourceSkillAssessments.$inferSelect;
export type InsertResourceSkillAssessment = z.infer<typeof insertResourceSkillAssessmentSchema>;
export type ProjectSkillRequirement = typeof projectSkillRequirements.$inferSelect;
export type InsertProjectSkillRequirement = z.infer<typeof insertProjectSkillRequirementSchema>;
export type TaskSkillRequirement = typeof taskSkillRequirements.$inferSelect;
export type InsertTaskSkillRequirement = z.infer<typeof insertTaskSkillRequirementSchema>;

export type SapSystem = typeof sapSystems.$inferSelect;
export type InsertSapSystem = z.infer<typeof insertSapSystemSchema>;
export type SapSystemCredentials = typeof sapSystemCredentials.$inferSelect;
export type InsertSapSystemCredentials = z.infer<typeof insertSapSystemCredentialsSchema>;
export type VpnConnection = typeof vpnConnections.$inferSelect;
export type InsertVpnConnection = z.infer<typeof insertVpnConnectionSchema>;
export type VpnCredentials = typeof vpnCredentials.$inferSelect;
export type InsertVpnCredentials = z.infer<typeof insertVpnCredentialsSchema>;
export type TransportRequest = typeof transportRequests.$inferSelect;
export type InsertTransportRequest = z.infer<typeof insertTransportRequestSchema>;
export type InterventionDocument = typeof interventionDocuments.$inferSelect;
export type InsertInterventionDocument = z.infer<typeof insertInterventionDocumentSchema>;
export type SystemCredentials = typeof systemCredentials.$inferSelect;
export type InsertSystemCredentials = z.infer<typeof insertSystemCredentialsSchema>;
export type VpnSoftware = typeof vpnSoftware.$inferSelect;
export type InsertVpnSoftware = z.infer<typeof insertVpnSoftwareSchema>;
export type VpnSystems = typeof vpnSystems.$inferSelect;
export type InsertVpnSystems = z.infer<typeof insertVpnSystemsSchema>;
export type DiscoveredVpnSoftware = typeof discoveredVpnSoftware.$inferSelect;
export type InsertDiscoveredVpnSoftware = z.infer<typeof insertDiscoveredVpnSoftwareSchema>;
export type DiscoveredVpnConfiguration = typeof discoveredVpnConfigurations.$inferSelect;
export type InsertDiscoveredVpnConfiguration = z.infer<typeof insertDiscoveredVpnConfigurationSchema>;

// Organization Invitations
export const invitationStatusEnum = pgEnum("invitation_status", ["pending", "accepted", "declined", "expired"]);

export const organizationInvitations = pgTable("organization_invitations", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  organizationId: uuid("organization_id").references(() => organizations.id).notNull(),
  invitedByUserId: uuid("invited_by_user_id").references(() => users.id).notNull(),
  invitedEmail: text("invited_email").notNull(), // Email dell'utente invitato
  invitedUserId: uuid("invited_user_id").references(() => users.id), // Null se l'utente non ha ancora account
  role: organizationRoleEnum("role").default("member").notNull(),
  status: invitationStatusEnum("status").default("pending").notNull(),
  message: text("message"), // Messaggio opzionale dall'invitante
  token: text("token").notNull().unique(), // Token unico per l'invito
  expiresAt: timestamp("expires_at").notNull(), // Data scadenza invito
  acceptedAt: timestamp("accepted_at"),
  declinedAt: timestamp("declined_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export type OrganizationInvitation = typeof organizationInvitations.$inferSelect;
export type InsertOrganizationInvitation = typeof organizationInvitations.$inferInsert;
export const insertOrganizationInvitationSchema = createInsertSchema(organizationInvitations).omit({ id: true, createdAt: true, updatedAt: true });

// Email Verification Tokens
export const emailVerificationTokens = pgTable("email_verification_tokens", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: uuid("user_id").references(() => users.id).notNull(),
  email: text("email").notNull(), // Email da verificare
  token: text("token").notNull().unique(), // Token unico per la verifica
  expiresAt: timestamp("expires_at").notNull(), // Data scadenza token (24 ore)
  verifiedAt: timestamp("verified_at"), // Quando è stato verificato
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export type EmailVerificationToken = typeof emailVerificationTokens.$inferSelect;
export type InsertEmailVerificationToken = typeof emailVerificationTokens.$inferInsert;
export const insertEmailVerificationTokenSchema = createInsertSchema(emailVerificationTokens).omit({ id: true, createdAt: true, updatedAt: true });

// SAP Transport Request System
export const sapTransportStatusEnum = pgEnum("sap_transport_status", ["modifiable", "released", "imported", "error"]);
export const sapTaskTypeEnum = pgEnum("sap_task_type", ["development", "customizing", "repair"]);
export const sapObjectTypeEnum = pgEnum("sap_object_type", ["program", "function", "class", "table", "view", "report", "screen", "smartform", "webdynpro", "other"]);

// Transport Requests - Richieste di trasporto SAP
export const sapTransportRequests = pgTable("sap_transport_requests", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  
  // SAP identifiers
  requestNumber: text("request_number").notNull().unique(), // es. DEVK900123
  description: text("description").notNull(),
  status: sapTransportStatusEnum("status").default("modifiable").notNull(),
  owner: text("owner").notNull(), // SAP username
  targetSystem: text("target_system"), // Sistema target (es. QAS, PRD)
  
  // Project association (opzionale per TR importate da OData)
  projectId: uuid("project_id").references(() => projects.id),
  
  // Organization context
  userId: uuid("user_id").references(() => users.id).notNull(),
  organizationId: uuid("organization_id").references(() => organizations.id).notNull(),
  
  // SAP dates
  createdDate: timestamp("created_date"),
  releasedDate: timestamp("released_date"),
  importedDate: timestamp("imported_date"),
  
  // Metadata
  sapSystemId: uuid("sap_system_id").references(() => sapSystems.id), // Sistema SAP di origine
  category: text("category"), // Categoria trasporto (es. CUST, WORKBENCH)
  
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Transport Tasks - Task associati alle transport request
export const sapTransportTasks = pgTable("sap_transport_tasks", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  
  // SAP identifiers
  taskNumber: text("task_number").notNull().unique(), // es. DEVK900124
  requestId: uuid("request_id").references(() => sapTransportRequests.id, { onDelete: "cascade" }).notNull(),
  description: text("description"),
  taskType: sapTaskTypeEnum("task_type").default("development").notNull(),
  owner: text("owner").notNull(), // SAP username
  status: sapTransportStatusEnum("status").default("modifiable").notNull(),
  
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Transport Objects - Oggetti modificati nelle transport request
export const sapTransportObjects = pgTable("sap_transport_objects", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  
  // SAP identifiers
  requestId: uuid("request_id").references(() => sapTransportRequests.id, { onDelete: "cascade" }).notNull(),
  taskId: uuid("task_id").references(() => sapTransportTasks.id, { onDelete: "cascade" }),
  
  // Object info
  objectType: sapObjectTypeEnum("object_type").default("other").notNull(),
  objectName: text("object_name").notNull(), // Nome oggetto SAP
  objectKey: text("object_key"), // Chiave oggetto (es. per funzioni, classi)
  packageName: text("package_name"), // Package/Devclass
  
  // Lock info
  lockStatus: text("lock_status"), // Stato del lock
  lockedBy: text("locked_by"), // Utente che ha il lock
  
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Object Content - Contenuto degli oggetti SAP
export const sapObjectContent = pgTable("sap_object_content", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  
  objectId: uuid("object_id").references(() => sapTransportObjects.id, { onDelete: "cascade" }).notNull(),
  
  // Content info
  contentType: text("content_type").notNull(), // "source", "documentation", "metadata"
  content: text("content").notNull(), // Contenuto effettivo (codice sorgente, doc, etc.)
  lineNumber: integer("line_number"), // Numero riga per il codice
  
  // Metadata
  language: text("language").default("ABAP"), // Linguaggio
  encoding: text("encoding").default("UTF-8"),
  
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// ========== Project Assignments & Milestones ==========

// Engagement/Assignment Types
export const engagementTypeEnum = pgEnum("engagement_type", ["fixed", "hourly"]);
export const assignmentStatusEnum = pgEnum("assignment_status", ["active", "completed", "cancelled"]);
export const milestoneStatusEnum = pgEnum("milestone_status", ["planned", "in_progress", "completed", "cancelled"]);
export const purchaseOrderStatusEnum = pgEnum("purchase_order_status", ["draft", "approved", "sent", "received", "cancelled"]);
export const vendorInvoiceStatusEnum = pgEnum("vendor_invoice_status", ["draft", "received", "approved", "paid", "cancelled"]);

// Project Assignments - Ingaggi freelance sui progetti
export const projectAssignments = pgTable("project_assignments", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  projectId: uuid("project_id").references(() => projects.id, { onDelete: "cascade" }).notNull(),
  resourceId: uuid("resource_id").references(() => humanResources.id).notNull(), // Il freelance
  userId: uuid("user_id").references(() => users.id).notNull(),
  organizationId: uuid("organization_id").references(() => organizations.id).notNull(), // Data segregation
  
  // Tipo di compenso
  engagementType: engagementTypeEnum("engagement_type").notNull(),
  
  // Importi
  fixedAmount: decimal("fixed_amount", { precision: 10, scale: 2 }), // Se tipo 'fixed'
  hourlyRate: decimal("hourly_rate", { precision: 10, scale: 2 }), // Se tipo 'hourly'
  estimatedHours: decimal("estimated_hours", { precision: 8, scale: 2 }), // Stima ore per budget
  currency: text("currency").default("EUR").notNull(),
  
  // Date e stato
  startDate: timestamp("start_date").notNull(),
  endDate: timestamp("end_date"),
  status: assignmentStatusEnum("status").default("active").notNull(),
  
  // Note e descrizione
  title: text("title").notNull(), // "Sviluppo Feature X"
  description: text("description"),
  notes: text("notes"),
  
  // Auto-generazione Purchase Order
  autoPurchaseOrderGenerated: boolean("auto_purchase_order_generated").default(false).notNull(),
  purchaseOrderId: uuid("purchase_order_id"), // PO generato automaticamente (FK aggiunto dopo)
  
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Project Milestones - Milestone/Gantt per progetti
export const projectMilestones = pgTable("project_milestones", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  projectId: uuid("project_id").references(() => projects.id, { onDelete: "cascade" }).notNull(),
  userId: uuid("user_id").references(() => users.id).notNull(),
  organizationId: uuid("organization_id").references(() => organizations.id).notNull(), // Data segregation
  
  // Informazioni milestone
  name: text("name").notNull(), // "Sprint 1", "Alpha Release", "Go-Live"
  description: text("description"),
  
  // Date e durata (solo stringhe YYYY-MM-DD, no timezone)
  startDate: text("start_date").notNull(),
  endDate: text("end_date").notNull(),
  completedDate: text("completed_date"), // Data effettiva completamento
  
  // Stato e progresso
  status: milestoneStatusEnum("status").default("planned").notNull(),
  progress: integer("progress").default(0).notNull(), // 0-100
  
  // Budget e costi
  budgetAmount: decimal("budget_amount", { precision: 10, scale: 2 }),
  actualCost: decimal("actual_cost", { precision: 10, scale: 2 }),
  currency: text("currency").default("EUR").notNull(),
  
  // Dipendenze
  dependsOnMilestoneId: uuid("depends_on_milestone_id"), // Milestone prerequisito (FK self-reference)
  
  // Ordine di visualizzazione
  displayOrder: integer("display_order").default(0).notNull(),
  
  // Deliverables e note
  deliverables: text("deliverables"), // Cosa deve essere consegnato
  notes: text("notes"),
  
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// ========== Procurement (Acquisti) ==========

// Purchase Orders - Ordini di acquisto
export const purchaseOrders = pgTable("purchase_orders", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: uuid("user_id").references(() => users.id).notNull(),
  organizationId: uuid("organization_id").references(() => organizations.id).notNull(), // Data segregation
  
  // Numero e riferimenti
  orderNumber: text("order_number").notNull().unique(), // PO-2025-001
  vendorOrganizationId: uuid("vendor_organization_id").references(() => organizations.id), // Organizzazione fornitore
  vendorPartnerId: uuid("vendor_partner_id").references(() => partners.id), // Partner fornitore (se non ha org)
  vendorName: text("vendor_name").notNull(), // Nome fornitore (denormalizzato per storico)
  
  // Progetto collegato
  projectId: uuid("project_id").references(() => projects.id),
  projectAssignmentId: uuid("project_assignment_id"), // Se generato da assignment (FK aggiunto dopo)
  
  // Importi
  totalAmount: decimal("total_amount", { precision: 10, scale: 2 }).notNull(),
  taxAmount: decimal("tax_amount", { precision: 10, scale: 2 }).default('0').notNull(),
  currency: text("currency").default("EUR").notNull(),
  
  // Date
  orderDate: timestamp("order_date").defaultNow().notNull(),
  expectedDeliveryDate: timestamp("expected_delivery_date"),
  
  // Stato
  status: purchaseOrderStatusEnum("status").default("draft").notNull(),
  
  // Descrizione e note
  description: text("description").notNull(),
  notes: text("notes"),
  termsAndConditions: text("terms_and_conditions"),
  
  // Tracking
  sentDate: timestamp("sent_date"),
  receivedDate: timestamp("received_date"),
  
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Vendor Invoices - Fatture fornitori
export const vendorInvoices = pgTable("vendor_invoices", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: uuid("user_id").references(() => users.id).notNull(),
  organizationId: uuid("organization_id").references(() => organizations.id).notNull(), // Data segregation
  
  // Numero fattura e riferimenti
  invoiceNumber: text("invoice_number").notNull(), // Numero fattura del fornitore
  purchaseOrderId: uuid("purchase_order_id").references(() => purchaseOrders.id), // PO collegato
  vendorOrganizationId: uuid("vendor_organization_id").references(() => organizations.id), // Organizzazione fornitore
  vendorPartnerId: uuid("vendor_partner_id").references(() => partners.id), // Partner fornitore
  vendorName: text("vendor_name").notNull(), // Nome fornitore (denormalizzato)
  
  // Progetto collegato
  projectId: uuid("project_id").references(() => projects.id),
  
  // Importi
  subtotal: decimal("subtotal", { precision: 10, scale: 2 }).notNull(),
  taxAmount: decimal("tax_amount", { precision: 10, scale: 2 }).default('0').notNull(),
  totalAmount: decimal("total_amount", { precision: 10, scale: 2 }).notNull(),
  currency: text("currency").default("EUR").notNull(),
  
  // Date
  invoiceDate: timestamp("invoice_date").notNull(),
  dueDate: timestamp("due_date").notNull(),
  receivedDate: timestamp("received_date").defaultNow().notNull(), // Quando è arrivata
  paidDate: timestamp("paid_date"), // Quando è stata pagata
  
  // Stato
  status: vendorInvoiceStatusEnum("status").default("received").notNull(),
  
  // Descrizione e allegati
  description: text("description").notNull(),
  notes: text("notes"),
  attachmentUrl: text("attachment_url"), // URL del PDF fattura
  
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// ========== Fatture attive e incassi (voce 412) ==========
// The Hub Up registra numero e importi delle fatture emesse dal gestionale fiscale (niente formato SdI).
// Stato salvato: draft → issued → paid, oppure cancelled. «overdue» non si salva: lo calcola la lettura
// (emessa, non saldata, scadenza passata).
export const customerInvoiceStatusEnum = pgEnum("customer_invoice_status", ["draft", "issued", "paid", "overdue", "cancelled"]);

export const customerInvoices = pgTable("customer_invoices", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: uuid("user_id").references(() => users.id).notNull(), // chi l'ha creata
  organizationId: uuid("organization_id").references(() => organizations.id).notNull(),
  partnerId: uuid("partner_id").references(() => partners.id).notNull(), // cliente
  salesOrderId: uuid("sales_order_id").references(() => salesOrders.id, { onDelete: "set null" }),
  projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),

  // Numero: progressivo per organizzazione e anno, assegnato all'emissione (o quello del gestionale fiscale)
  invoiceNumber: text("invoice_number"),
  fiscalYear: integer("fiscal_year"),
  sequence: integer("sequence"), // valorizzato solo per i numeri assegnati da The Hub Up
  externalReference: text("external_reference"), // riferimento nel gestionale fiscale

  status: customerInvoiceStatusEnum("status").default("draft").notNull(),
  issueDate: date("issue_date", { mode: "string" }).notNull(), // YYYY-MM-DD
  dueDate: date("due_date", { mode: "string" }).notNull(), // YYYY-MM-DD

  subtotal: decimal("subtotal", { precision: 12, scale: 2 }).default("0.00").notNull(),
  taxAmount: decimal("tax_amount", { precision: 12, scale: 2 }).default("0.00").notNull(),
  totalAmount: decimal("total_amount", { precision: 12, scale: 2 }).default("0.00").notNull(),
  paidAmount: decimal("paid_amount", { precision: 12, scale: 2 }).default("0.00").notNull(), // somma degli incassi
  currency: text("currency").default("EUR").notNull(),

  description: text("description"),
  notes: text("notes"),

  issuedAt: timestamp("issued_at"),
  issuedBy: uuid("issued_by").references(() => users.id),
  paidAt: date("paid_at", { mode: "string" }), // data dell'incasso che l'ha saldata
  cancelledAt: timestamp("cancelled_at"),

  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ({
  numberIdx: uniqueIndex("customer_invoices_org_year_number_idx").on(table.organizationId, table.fiscalYear, table.invoiceNumber),
  orgStatusIdx: index("customer_invoices_org_status_idx").on(table.organizationId, table.status),
  salesOrderIdx: index("customer_invoices_sales_order_idx").on(table.salesOrderId),
}));

export const customerInvoiceItems = pgTable("customer_invoice_items", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  customerInvoiceId: uuid("customer_invoice_id").references(() => customerInvoices.id, { onDelete: "cascade" }).notNull(),
  lineNumber: integer("line_number").notNull(),
  description: text("description").notNull(),
  quantity: decimal("quantity", { precision: 10, scale: 2 }).notNull(),
  unitPrice: decimal("unit_price", { precision: 12, scale: 2 }).notNull(),
  vatRate: decimal("vat_rate", { precision: 5, scale: 2 }).notNull(),
  lineTotal: decimal("line_total", { precision: 12, scale: 2 }).notNull(), // imponibile della riga
  taxAmount: decimal("tax_amount", { precision: 12, scale: 2 }).notNull(),
  // Cosa fattura la riga: una riga d'ordine, una milestone (progetti a corpo) o niente (riga libera)
  salesOrderItemId: uuid("sales_order_item_id").references(() => salesOrderItems.id, { onDelete: "set null" }),
  milestoneId: uuid("milestone_id").references(() => projectMilestones.id, { onDelete: "set null" }),
  projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => ({
  invoiceIdx: index("customer_invoice_items_invoice_idx").on(table.customerInvoiceId),
  orderItemIdx: index("customer_invoice_items_order_item_idx").on(table.salesOrderItemId),
  milestoneIdx: index("customer_invoice_items_milestone_idx").on(table.milestoneId),
}));

// Incassi (anche parziali) delle fatture attive
export const customerPayments = pgTable("customer_payments", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  organizationId: uuid("organization_id").references(() => organizations.id).notNull(),
  userId: uuid("user_id").references(() => users.id).notNull(),
  customerInvoiceId: uuid("customer_invoice_id").references(() => customerInvoices.id, { onDelete: "cascade" }).notNull(),
  amount: decimal("amount", { precision: 12, scale: 2 }).notNull(),
  paymentDate: date("payment_date", { mode: "string" }).notNull(), // YYYY-MM-DD
  method: text("method"), // bonifico, RiBa, ...
  reference: text("reference"), // CRO / riferimento bancario
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => ({
  invoiceIdx: index("customer_payments_invoice_idx").on(table.customerInvoiceId),
}));

export type CustomerInvoice = typeof customerInvoices.$inferSelect;
export type CustomerInvoiceItem = typeof customerInvoiceItems.$inferSelect;
export type CustomerPayment = typeof customerPayments.$inferSelect;
export type CustomerInvoiceStatus = (typeof customerInvoiceStatusEnum.enumValues)[number];

// Audit Log System - Universal change tracking for all entities
export const auditActionEnum = pgEnum("audit_action", ["CREATE", "UPDATE", "DELETE"]);

// Email Feedback System
export const feedbackCategoryEnum = pgEnum("feedback_category", [
  "missing-content", 
  "wrong-order", 
  "mixed-threads", 
  "extra-content", 
  "signature-issues",
  "thread-not-collapsed",
  "thread-badly-collapsed", 
  "other"
]);

export const emailFeedbacks = pgTable("email_feedbacks", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  
  // Core feedback data
  messageId: uuid("message_id").references(() => messages.id, { onDelete: "cascade" }).notNull(),
  userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }).notNull(),
  organizationId: uuid("organization_id").references(() => organizations.id, { onDelete: "cascade" }).notNull(),
  
  // Feedback content
  isCorrect: boolean("is_correct").notNull(),
  category: feedbackCategoryEnum("category"), // null for positive feedback
  comment: text("comment"), // Optional user comment
  customReasonId: uuid("custom_reason_id").references(() => customFeedbackReasons.id, { onDelete: "set null" }), // Link to existing custom reason
  
  // Message metadata for analysis
  messageSubject: text("message_subject"),
  fromEmail: text("from_email"),
  messageLength: integer("message_length"), // Length of body text
  hasHtml: boolean("has_html"),
  htmlLength: integer("html_length"), // Length of HTML content
  
  // Tracking
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const auditLogs = pgTable("audit_logs", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  
  // Tracking info
  tableName: text("table_name").notNull(), // "projects", "tasks", "partners", etc.
  recordId: text("record_id").notNull(), // UUID of the modified record
  action: auditActionEnum("action").notNull(),
  
  // Change details
  oldValues: jsonb("old_values"), // JSON object of old field values (null for CREATE)
  newValues: jsonb("new_values"), // JSON object of new field values (null for DELETE)  
  changedFields: text("changed_fields").array(), // Array of field names that changed
  
  // Context
  userId: uuid("user_id").references(() => users.id).notNull(), // Who made the change
  userAgent: text("user_agent"), // Browser/client info
  ipAddress: text("ip_address"), // IP address
  
  // Organization context (for data segregation)
  organizationId: uuid("organization_id").references(() => organizations.id),
  
  // Metadata
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// Custom Feedback Reasons - to store user-defined reasons for "other" category
export const customFeedbackReasons = pgTable("custom_feedback_reasons", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: uuid("user_id").references(() => users.id).notNull(),
  organizationId: uuid("organization_id").references(() => organizations.id).notNull(),
  reason: text("reason").notNull(), // The custom reason text
  usageCount: integer("usage_count").default(1).notNull(), // How many times it's been used
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export type EmailFeedback = typeof emailFeedbacks.$inferSelect;
export type InsertEmailFeedback = typeof emailFeedbacks.$inferInsert;
export const insertEmailFeedbackSchema = createInsertSchema(emailFeedbacks).omit({ id: true, createdAt: true });

export type CustomFeedbackReason = typeof customFeedbackReasons.$inferSelect;
export type InsertCustomFeedbackReason = typeof customFeedbackReasons.$inferInsert;
export const insertCustomFeedbackReasonSchema = createInsertSchema(customFeedbackReasons).omit({ id: true, createdAt: true, updatedAt: true });

export type AuditLog = typeof auditLogs.$inferSelect;
export type InsertAuditLog = typeof auditLogs.$inferInsert;
export const insertAuditLogSchema = createInsertSchema(auditLogs).omit({ id: true, createdAt: true });

export type EmailTrainingSelection = typeof emailTrainingSelections.$inferSelect;
export type InsertEmailTrainingSelection = typeof emailTrainingSelections.$inferInsert;
export const insertEmailTrainingSelectionSchema = createInsertSchema(emailTrainingSelections).omit({ id: true, createdAt: true, updatedAt: true });

// SAP Transport Request types
export type SapTransportRequest = typeof sapTransportRequests.$inferSelect;
export type InsertSapTransportRequest = typeof sapTransportRequests.$inferInsert;
export const insertSapTransportRequestSchema = createInsertSchema(sapTransportRequests).omit({ id: true, createdAt: true, updatedAt: true });

export type SapTransportTask = typeof sapTransportTasks.$inferSelect;
export type InsertSapTransportTask = typeof sapTransportTasks.$inferInsert;
export const insertSapTransportTaskSchema = createInsertSchema(sapTransportTasks).omit({ id: true, createdAt: true, updatedAt: true });

export type SapTransportObject = typeof sapTransportObjects.$inferSelect;
export type InsertSapTransportObject = typeof sapTransportObjects.$inferInsert;
export const insertSapTransportObjectSchema = createInsertSchema(sapTransportObjects).omit({ id: true, createdAt: true, updatedAt: true });

export type SapObjectContent = typeof sapObjectContent.$inferSelect;
export type InsertSapObjectContent = typeof sapObjectContent.$inferInsert;
export const insertSapObjectContentSchema = createInsertSchema(sapObjectContent).omit({ id: true, createdAt: true, updatedAt: true });

// Relations for audit logs
export const auditLogsRelations = relations(auditLogs, ({ one }) => ({
  user: one(users, {
    fields: [auditLogs.userId],
    references: [users.id],
  }),
  organization: one(organizations, {
    fields: [auditLogs.organizationId],
    references: [organizations.id],
  }),
}));

// Relations for message links
export const messageLinksRelations = relations(messageLinks, ({ one }) => ({
  message: one(messages, {
    fields: [messageLinks.messageId],
    references: [messages.id],
  }),
  user: one(users, {
    fields: [messageLinks.userId],
    references: [users.id],
  }),
  organization: one(organizations, {
    fields: [messageLinks.organizationId],
    references: [organizations.id],
  }),
}));

// Relations for email feedbacks
export const emailFeedbacksRelations = relations(emailFeedbacks, ({ one }) => ({
  message: one(messages, {
    fields: [emailFeedbacks.messageId],
    references: [messages.id],
  }),
  user: one(users, {
    fields: [emailFeedbacks.userId],
    references: [users.id],
  }),
  organization: one(organizations, {
    fields: [emailFeedbacks.organizationId],
    references: [organizations.id],
  }),
}));

export const organizationsRelations = relations(organizations, ({ one, many }) => ({
  partner: one(partners, { fields: [organizations.partnerId], references: [partners.id] }),
  userOrganizations: many(userOrganizations),
  projects: many(projects),
  tasks: many(tasks),
  partners: many(partners, { relationName: "organizationPartners" }),
  deals: many(deals),
  calendarEvents: many(calendarEvents),
  messages: many(messages),
  messageLinks: many(messageLinks),
  salesOrders: many(salesOrders),
  sapSystems: many(sapSystems),
  vpnConnections: many(vpnConnections),
  organizationDomains: many(organizationDomains),
  emailConfigs: many(emailConfigs),
  sourceBusinessScenarios: many(businessScenarios, { relationName: "sourceBusinessScenarios" }),
  targetBusinessScenarios: many(businessScenarios, { relationName: "targetBusinessScenarios" }),
}));

// Relations for organization domains
export const organizationDomainsRelations = relations(organizationDomains, ({ one }) => ({
  organization: one(organizations, {
    fields: [organizationDomains.organizationId],
    references: [organizations.id],
  }),
}));

// Relations for email training selections
export const emailTrainingSelectionsRelations = relations(emailTrainingSelections, ({ one }) => ({
  message: one(messages, {
    fields: [emailTrainingSelections.messageId],
    references: [messages.id],
  }),
  user: one(users, {
    fields: [emailTrainingSelections.userId],
    references: [users.id],
  }),
}));

// Relations for SAP Transport Requests
export const sapTransportRequestsRelations = relations(sapTransportRequests, ({ one, many }) => ({
  project: one(projects, {
    fields: [sapTransportRequests.projectId],
    references: [projects.id],
  }),
  user: one(users, {
    fields: [sapTransportRequests.userId],
    references: [users.id],
  }),
  organization: one(organizations, {
    fields: [sapTransportRequests.organizationId],
    references: [organizations.id],
  }),
  sapSystem: one(sapSystems, {
    fields: [sapTransportRequests.sapSystemId],
    references: [sapSystems.id],
  }),
  tasks: many(sapTransportTasks),
  objects: many(sapTransportObjects),
}));

// Relations for SAP Transport Tasks
export const sapTransportTasksRelations = relations(sapTransportTasks, ({ one, many }) => ({
  request: one(sapTransportRequests, {
    fields: [sapTransportTasks.requestId],
    references: [sapTransportRequests.id],
  }),
  objects: many(sapTransportObjects),
}));

// Relations for SAP Transport Objects
export const sapTransportObjectsRelations = relations(sapTransportObjects, ({ one, many }) => ({
  request: one(sapTransportRequests, {
    fields: [sapTransportObjects.requestId],
    references: [sapTransportRequests.id],
  }),
  task: one(sapTransportTasks, {
    fields: [sapTransportObjects.taskId],
    references: [sapTransportTasks.id],
  }),
  contents: many(sapObjectContent),
}));

// Relations for SAP Object Content
export const sapObjectContentRelations = relations(sapObjectContent, ({ one }) => ({
  object: one(sapTransportObjects, {
    fields: [sapObjectContent.objectId],
    references: [sapTransportObjects.id],
  }),
}));

// Relations for Project Assignments
export const projectAssignmentsRelations = relations(projectAssignments, ({ one }) => ({
  project: one(projects, {
    fields: [projectAssignments.projectId],
    references: [projects.id],
  }),
  resource: one(humanResources, {
    fields: [projectAssignments.resourceId],
    references: [humanResources.id],
  }),
  user: one(users, {
    fields: [projectAssignments.userId],
    references: [users.id],
  }),
  organization: one(organizations, {
    fields: [projectAssignments.organizationId],
    references: [organizations.id],
  }),
  purchaseOrder: one(purchaseOrders, {
    fields: [projectAssignments.purchaseOrderId],
    references: [purchaseOrders.id],
  }),
}));

// Relations for Project Milestones
export const projectMilestonesRelations = relations(projectMilestones, ({ one }) => ({
  project: one(projects, {
    fields: [projectMilestones.projectId],
    references: [projects.id],
  }),
  user: one(users, {
    fields: [projectMilestones.userId],
    references: [users.id],
  }),
  organization: one(organizations, {
    fields: [projectMilestones.organizationId],
    references: [organizations.id],
  }),
  dependsOnMilestone: one(projectMilestones, {
    fields: [projectMilestones.dependsOnMilestoneId],
    references: [projectMilestones.id],
    relationName: "milestoneDependency",
  }),
}));

// Relations for Purchase Orders
export const purchaseOrdersRelations = relations(purchaseOrders, ({ one, many }) => ({
  user: one(users, {
    fields: [purchaseOrders.userId],
    references: [users.id],
  }),
  organization: one(organizations, {
    fields: [purchaseOrders.organizationId],
    references: [organizations.id],
  }),
  vendorOrganization: one(organizations, {
    fields: [purchaseOrders.vendorOrganizationId],
    references: [organizations.id],
    relationName: "vendorPurchaseOrders",
  }),
  vendorPartner: one(partners, {
    fields: [purchaseOrders.vendorPartnerId],
    references: [partners.id],
  }),
  project: one(projects, {
    fields: [purchaseOrders.projectId],
    references: [projects.id],
  }),
  projectAssignment: one(projectAssignments, {
    fields: [purchaseOrders.projectAssignmentId],
    references: [projectAssignments.id],
  }),
  vendorInvoices: many(vendorInvoices),
}));

// Relations for Vendor Invoices
export const vendorInvoicesRelations = relations(vendorInvoices, ({ one }) => ({
  user: one(users, {
    fields: [vendorInvoices.userId],
    references: [users.id],
  }),
  organization: one(organizations, {
    fields: [vendorInvoices.organizationId],
    references: [organizations.id],
  }),
  purchaseOrder: one(purchaseOrders, {
    fields: [vendorInvoices.purchaseOrderId],
    references: [purchaseOrders.id],
  }),
  vendorOrganization: one(organizations, {
    fields: [vendorInvoices.vendorOrganizationId],
    references: [organizations.id],
    relationName: "vendorInvoices",
  }),
  vendorPartner: one(partners, {
    fields: [vendorInvoices.vendorPartnerId],
    references: [partners.id],
  }),
  project: one(projects, {
    fields: [vendorInvoices.projectId],
    references: [projects.id],
  }),
}));

// Business Scenarios - Organization relationships for business flows
export const relationshipTypeEnum = pgEnum("relationship_type", [
  "cliente_fattura", // Cliente destinatario fattura
  "cliente_servizio", // Cliente destinatario servizio
  "cliente_timesheet", // Cliente destinatario timesheet
  "fornitore", // Fornitore/vendor
  "partner", // Partner commerciale
  "subappaltatore", // Subcontractor
  "gestisce", // Org sorgente vede i dati dell'org target
]);

export const businessScenarios = pgTable("business_scenarios", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  organizationId: uuid("organization_id").references(() => organizations.id).notNull(),
  sourcePartnerId: uuid("source_partner_id").references(() => partners.id).notNull(),
  targetPartnerId: uuid("target_partner_id").references(() => partners.id).notNull(),
  relationshipType: relationshipTypeEnum("relationship_type").notNull(),
  notes: text("notes"),
  isActive: boolean("is_active").default(true).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const businessScenariosRelations = relations(businessScenarios, ({ one }) => ({
  organization: one(organizations, {
    fields: [businessScenarios.organizationId],
    references: [organizations.id],
  }),
  sourcePartner: one(partners, {
    fields: [businessScenarios.sourcePartnerId],
    references: [partners.id],
    relationName: "sourceBusinessScenarios",
  }),
  targetPartner: one(partners, {
    fields: [businessScenarios.targetPartnerId],
    references: [partners.id],
    relationName: "targetBusinessScenarios",
  }),
}));

// ========================================
// METADATA SYSTEM - Custom Fields & Entities
// ========================================

export const fieldTypeEnum = pgEnum("field_type", [
  "text", "number", "date", "boolean", "select", "relation"
]);

export const fieldStatusEnum = pgEnum("field_status", [
  "active", "retired"
]);

// Custom Entities - User-defined or system entities with extensibility
export const customEntities = pgTable("custom_entities", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  organizationId: uuid("organization_id").references(() => organizations.id).notNull(),
  name: text("name").notNull(), // Display name
  slug: text("slug").notNull(), // Unique identifier (projects, tasks, custom_inventory, etc.)
  description: text("description"),
  baseTable: text("base_table"), // If extending a system table (e.g., "projects", "tasks")
  isSystem: boolean("is_system").default(false).notNull(), // True for core entities (non-deletable)
  icon: text("icon"), // Lucide icon name
  color: text("color"), // Hex color
  config: jsonb("config"), // Additional entity configuration
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ({
  uniqueSlugPerOrg: uniqueIndex("custom_entities_org_slug_idx").on(table.organizationId, table.slug),
}));

// Custom Fields - User-defined fields for entities
export const customFields = pgTable("custom_fields", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  organizationId: uuid("organization_id").references(() => organizations.id).notNull(),
  entityId: uuid("entity_id").references(() => customEntities.id).notNull(),
  fieldKey: text("field_key").notNull(), // Unique identifier within entity
  label: text("label").notNull(), // Display label
  description: text("description"),
  fieldType: fieldTypeEnum("field_type").notNull(),
  isRequired: boolean("is_required").default(false).notNull(),
  isUnique: boolean("is_unique").default(false).notNull(),
  defaultValue: jsonb("default_value"), // Default value for new records
  validationRules: jsonb("validation_rules"), // {min, max, pattern, minLength, maxLength, etc}
  options: jsonb("options"), // For select type: [{value, label}]
  relationTargetEntityId: uuid("relation_target_entity_id").references(() => customEntities.id), // For relation type
  uiSchema: jsonb("ui_schema"), // {placeholder, helpText, width, order, section}
  status: fieldStatusEnum("status").default("active").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ({
  uniqueFieldKeyPerEntity: uniqueIndex("custom_fields_entity_key_idx").on(table.entityId, table.fieldKey),
}));

// Custom Field Mappings - Link custom fields to existing system table columns
export const customFieldMappings = pgTable("custom_field_mappings", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  customFieldId: uuid("custom_field_id").references(() => customFields.id).notNull(),
  systemTable: text("system_table").notNull(), // e.g., "projects", "tasks"
  systemColumn: text("system_column").notNull(), // e.g., "description", "status"
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// Custom Records - Storage for fully custom entities (not extending system tables)
export const customRecords = pgTable("custom_records", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  entityId: uuid("entity_id").references(() => customEntities.id).notNull(),
  organizationId: uuid("organization_id").references(() => organizations.id).notNull(),
  recordId: uuid("record_id").notNull(), // UUID for the custom record
  data: jsonb("data").notNull(), // All field values in JSONB: {fieldKey: {value, display, metadata}}
  version: integer("version").default(1).notNull(), // For optimistic locking
  createdBy: uuid("created_by").references(() => users.id).notNull(),
  updatedBy: uuid("updated_by").references(() => users.id).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ({
  entityRecordIdx: index("custom_records_entity_record_idx").on(table.entityId, table.recordId),
}));

// Custom Record Relations - Storage for relation-type fields
export const customRecordRelations = pgTable("custom_record_relations", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  organizationId: uuid("organization_id").references(() => organizations.id).notNull(),
  sourceEntityId: uuid("source_entity_id").references(() => customEntities.id).notNull(),
  sourceRecordId: uuid("source_record_id").notNull(),
  fieldId: uuid("field_id").references(() => customFields.id).notNull(),
  targetEntityId: uuid("target_entity_id").references(() => customEntities.id).notNull(),
  targetRecordId: uuid("target_record_id").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => ({
  sourceIdx: index("custom_record_relations_source_idx").on(table.sourceEntityId, table.sourceRecordId, table.fieldId),
  targetIdx: index("custom_record_relations_target_idx").on(table.targetEntityId, table.targetRecordId),
}));

// Entity Custom Values - Storage for custom field values on core/system entities
export const entityCustomValues = pgTable("entity_custom_values", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  organizationId: uuid("organization_id").references(() => organizations.id).notNull(),
  entityKey: text("entity_key").notNull(), // "projects", "tasks", etc.
  recordId: uuid("record_id").notNull(), // ID of the record in the entity table
  fieldId: uuid("field_id").references(() => customFields.id).notNull(),
  fieldKey: text("field_key").notNull(), // Denormalized for query performance
  value: jsonb("value").notNull(), // {value, display, metadata}
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ({
  entityRecordIdx: index("entity_custom_values_entity_record_idx").on(table.entityKey, table.recordId),
  fieldIdx: index("entity_custom_values_field_idx").on(table.fieldId),
}));

// ========================================
// WORKFLOW SYSTEM - Event-Driven Automations
// ========================================

export const triggerTypeEnum = pgEnum("trigger_type", [
  "onCreate", "onUpdate", "onDelete", "onFieldChange"
]);

export const workflowStatusEnum = pgEnum("workflow_status", [
  "draft", "active", "inactive", "error"
]);

export const workflowRunStatusEnum = pgEnum("workflow_run_status", [
  "pending", "running", "completed", "failed", "cancelled"
]);

export const actionTypeEnum = pgEnum("action_type", [
  "createRecord", "updateRecord", "deleteRecord", "sendEmail", "sendNotification", "callWebhook"
]);

// Workflow Definitions - User-configured automation rules
export const workflowDefinitions = pgTable("workflow_definitions", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  organizationId: uuid("organization_id").references(() => organizations.id).notNull(),
  name: text("name").notNull(),
  description: text("description"),
  triggerType: triggerTypeEnum("trigger_type").notNull(),
  triggerEntityId: uuid("trigger_entity_id").references(() => customEntities.id).notNull(),
  conditions: jsonb("conditions").notNull(), // {operator: 'AND', rules: [{field, operator, value}]}
  actions: jsonb("actions").notNull(), // [{type, config: {...}}]
  status: workflowStatusEnum("status").default("draft").notNull(),
  version: integer("version").default(1).notNull(),
  executionOrder: integer("execution_order").default(0).notNull(), // For multiple workflows on same trigger
  createdBy: uuid("created_by").references(() => users.id).notNull(),
  updatedBy: uuid("updated_by").references(() => users.id).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ({
  triggerEntityIdx: index("workflow_definitions_trigger_entity_idx").on(table.triggerEntityId, table.status),
}));

// Workflow Runs - Execution history
export const workflowRuns = pgTable("workflow_runs", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  workflowDefinitionId: uuid("workflow_definition_id").references(() => workflowDefinitions.id).notNull(),
  organizationId: uuid("organization_id").references(() => organizations.id).notNull(),
  triggerRecordId: uuid("trigger_record_id").notNull(), // Record that triggered the workflow
  status: workflowRunStatusEnum("status").default("pending").notNull(),
  context: jsonb("context").notNull(), // {record, oldRecord, user, organization, trigger}
  error: text("error"), // Error message if failed
  startedAt: timestamp("started_at").defaultNow().notNull(),
  finishedAt: timestamp("finished_at"),
}, (table) => ({
  workflowIdx: index("workflow_runs_workflow_idx").on(table.workflowDefinitionId, table.status),
}));

// Workflow Action Logs - Individual action execution logs
export const workflowActionLogs = pgTable("workflow_action_logs", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  workflowRunId: uuid("workflow_run_id").references(() => workflowRuns.id).notNull(),
  actionType: actionTypeEnum("action_type").notNull(),
  actionConfig: jsonb("action_config").notNull(), // The action configuration
  status: text("status").notNull(), // success, failed
  result: jsonb("result"), // Result data
  error: text("error"), // Error message if failed
  executedAt: timestamp("executed_at").defaultNow().notNull(),
});

// ========================================
// PERMISSION SYSTEM - Role-Based Access Control
// ========================================

// Custom Roles - User-defined roles with inheritance
export const customRoles = pgTable("custom_roles", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  organizationId: uuid("organization_id").references(() => organizations.id).notNull(),
  name: text("name").notNull(), // e.g., "Project Manager", "Accountant"
  description: text("description"),
  inheritsFromRoleId: uuid("inherits_from_role_id"), // Self-reference for role inheritance
  systemRole: organizationRoleEnum("system_role"), // Link to system role (owner, admin, member, viewer)
  priority: integer("priority").default(0).notNull(), // Higher priority = more permissions
  isSystem: boolean("is_system").default(false).notNull(), // True for default roles (non-deletable)
  createdBy: uuid("created_by").references(() => users.id).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ({
  uniqueNamePerOrg: uniqueIndex("custom_roles_org_name_idx").on(table.organizationId, table.name),
}));

// Role Entity Permissions - CRUD permissions per entity
export const roleEntityPermissions = pgTable("role_entity_permissions", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  roleId: uuid("role_id").references(() => customRoles.id).notNull(),
  entityId: uuid("entity_id").references(() => customEntities.id).notNull(),
  canCreate: boolean("can_create").default(false).notNull(),
  canRead: boolean("can_read").default(false).notNull(),
  canUpdate: boolean("can_update").default(false).notNull(),
  canDelete: boolean("can_delete").default(false).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ({
  uniqueRoleEntity: uniqueIndex("role_entity_permissions_role_entity_idx").on(table.roleId, table.entityId),
}));

// Role Field Permissions - Field-level view/edit permissions
export const roleFieldPermissions = pgTable("role_field_permissions", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  roleId: uuid("role_id").references(() => customRoles.id).notNull(),
  entityId: uuid("entity_id").references(() => customEntities.id).notNull(),
  fieldId: uuid("field_id").references(() => customFields.id).notNull(),
  canViewField: boolean("can_view_field").default(false).notNull(),
  canEditField: boolean("can_edit_field").default(false).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ({
  uniqueRoleField: uniqueIndex("role_field_permissions_role_field_idx").on(table.roleId, table.fieldId),
}));

// User Custom Roles - Assignment of users to custom roles
export const userCustomRoles = pgTable("user_custom_roles", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: uuid("user_id").references(() => users.id).notNull(),
  organizationId: uuid("organization_id").references(() => organizations.id).notNull(),
  roleId: uuid("role_id").references(() => customRoles.id).notNull(),
  assignedBy: uuid("assigned_by").references(() => users.id).notNull(),
  assignedAt: timestamp("assigned_at").defaultNow().notNull(),
}, (table) => ({
  uniqueUserOrgRole: uniqueIndex("user_custom_roles_user_org_role_idx").on(table.userId, table.organizationId, table.roleId),
}));

// ========== Insert Schemas for New Tables ==========

export const insertProjectAssignmentSchema = createInsertSchema(projectAssignments).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertProjectMilestoneSchema = createInsertSchema(projectMilestones, {
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Formato data non valido (richiesto YYYY-MM-DD)"),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Formato data non valido (richiesto YYYY-MM-DD)"),
  completedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Formato data non valido (richiesto YYYY-MM-DD)").optional(),
}).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertPurchaseOrderSchema = createInsertSchema(purchaseOrders).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertVendorInvoiceSchema = createInsertSchema(vendorInvoices).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

// ========== Type Exports for New Tables ==========

export type ProjectAssignment = typeof projectAssignments.$inferSelect;
export type InsertProjectAssignment = z.infer<typeof insertProjectAssignmentSchema>;
export type ProjectMilestone = typeof projectMilestones.$inferSelect;
export type InsertProjectMilestone = z.infer<typeof insertProjectMilestoneSchema>;
export type PurchaseOrder = typeof purchaseOrders.$inferSelect;
export type InsertPurchaseOrder = z.infer<typeof insertPurchaseOrderSchema>;
export type VendorInvoice = typeof vendorInvoices.$inferSelect;
export type InsertVendorInvoice = z.infer<typeof insertVendorInvoiceSchema>;

export const insertBusinessScenarioSchema = createInsertSchema(businessScenarios).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export type BusinessScenario = typeof businessScenarios.$inferSelect;
export type InsertBusinessScenario = z.infer<typeof insertBusinessScenarioSchema>;

// ========== Insert Schemas & Types for Metadata System ==========

export const insertCustomEntitySchema = createInsertSchema(customEntities).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertCustomFieldSchema = createInsertSchema(customFields).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertCustomFieldMappingSchema = createInsertSchema(customFieldMappings).omit({
  id: true,
  createdAt: true,
});

export const insertCustomRecordSchema = createInsertSchema(customRecords).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertCustomRecordRelationSchema = createInsertSchema(customRecordRelations).omit({
  id: true,
  createdAt: true,
});

export const insertEntityCustomValueSchema = createInsertSchema(entityCustomValues).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export type CustomEntity = typeof customEntities.$inferSelect;
export type InsertCustomEntity = z.infer<typeof insertCustomEntitySchema>;
export type CustomField = typeof customFields.$inferSelect;
export type InsertCustomField = z.infer<typeof insertCustomFieldSchema>;
export type CustomFieldMapping = typeof customFieldMappings.$inferSelect;
export type InsertCustomFieldMapping = z.infer<typeof insertCustomFieldMappingSchema>;
export type CustomRecord = typeof customRecords.$inferSelect;
export type InsertCustomRecord = z.infer<typeof insertCustomRecordSchema>;
export type CustomRecordRelation = typeof customRecordRelations.$inferSelect;
export type InsertCustomRecordRelation = z.infer<typeof insertCustomRecordRelationSchema>;
export type EntityCustomValue = typeof entityCustomValues.$inferSelect;
export type InsertEntityCustomValue = z.infer<typeof insertEntityCustomValueSchema>;

// ========== Insert Schemas & Types for Workflow System ==========

export const insertWorkflowDefinitionSchema = createInsertSchema(workflowDefinitions).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertWorkflowRunSchema = createInsertSchema(workflowRuns).omit({
  id: true,
  startedAt: true,
});

export const insertWorkflowActionLogSchema = createInsertSchema(workflowActionLogs).omit({
  id: true,
  executedAt: true,
});

export type WorkflowDefinition = typeof workflowDefinitions.$inferSelect;
export type InsertWorkflowDefinition = z.infer<typeof insertWorkflowDefinitionSchema>;
export type WorkflowRun = typeof workflowRuns.$inferSelect;
export type InsertWorkflowRun = z.infer<typeof insertWorkflowRunSchema>;
export type WorkflowActionLog = typeof workflowActionLogs.$inferSelect;
export type InsertWorkflowActionLog = z.infer<typeof insertWorkflowActionLogSchema>;

// ========== Insert Schemas & Types for Permission System ==========

export const insertCustomRoleSchema = createInsertSchema(customRoles).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertRoleEntityPermissionSchema = createInsertSchema(roleEntityPermissions).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertRoleFieldPermissionSchema = createInsertSchema(roleFieldPermissions).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertUserCustomRoleSchema = createInsertSchema(userCustomRoles).omit({
  id: true,
  assignedAt: true,
});

export type CustomRole = typeof customRoles.$inferSelect;
export type InsertCustomRole = z.infer<typeof insertCustomRoleSchema>;
export type RoleEntityPermission = typeof roleEntityPermissions.$inferSelect;
export type InsertRoleEntityPermission = z.infer<typeof insertRoleEntityPermissionSchema>;
export type RoleFieldPermission = typeof roleFieldPermissions.$inferSelect;
export type InsertRoleFieldPermission = z.infer<typeof insertRoleFieldPermissionSchema>;
export type UserCustomRole = typeof userCustomRoles.$inferSelect;
export type InsertUserCustomRole = z.infer<typeof insertUserCustomRoleSchema>;

// ========== Chat System Tables ==========

export const chatRoomTypeEnum = pgEnum("chat_room_type", ["direct", "group"]);
export const chatEntityTypeEnum = pgEnum("chat_entity_type", ["project", "partner", "deal", "contact", "task", "organization", "human_resource"]);

// Chat Rooms - Both internal team chats and external client chats
export const chatRooms = pgTable("chat_rooms", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name"), // Null for direct chats, required for groups
  type: chatRoomTypeEnum("type").default("direct").notNull(),
  organizationId: uuid("organization_id").references(() => organizations.id).notNull(),
  isExternal: boolean("is_external").default(false).notNull(), // True if includes external contacts
  createdBy: uuid("created_by").references(() => users.id).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Chat Messages
export const chatMessages = pgTable("chat_messages", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  roomId: uuid("room_id").references(() => chatRooms.id).notNull(),
  senderId: uuid("sender_id").references(() => users.id), // Internal user
  senderContactId: uuid("sender_contact_id").references(() => contacts.id), // External contact
  message: text("message").notNull(),
  attachmentUrl: text("attachment_url"), // URL to uploaded file
  attachmentName: text("attachment_name"), // Original filename
  isRead: boolean("is_read").default(false).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// Chat Participants - Links users/contacts to rooms
export const chatParticipants = pgTable("chat_participants", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  roomId: uuid("room_id").references(() => chatRooms.id).notNull(),
  userId: uuid("user_id").references(() => users.id), // Internal user
  contactId: uuid("contact_id").references(() => contacts.id), // External contact
  isActive: boolean("is_active").default(true).notNull(),
  lastReadAt: timestamp("last_read_at"), // Track read status
  joinedAt: timestamp("joined_at").defaultNow().notNull(),
});

// Chat Room Entity Links - Connect chats to projects, partners, deals, etc.
export const chatRoomEntities = pgTable("chat_room_entities", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  roomId: uuid("room_id").references(() => chatRooms.id).notNull(),
  entityType: chatEntityTypeEnum("entity_type").notNull(),
  entityId: uuid("entity_id").notNull(), // ID of the linked entity
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// ========== Insert Schemas & Types for Chat System ==========

export const insertChatRoomSchema = createInsertSchema(chatRooms).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertChatMessageSchema = createInsertSchema(chatMessages).omit({
  id: true,
  createdAt: true,
});

export const insertChatParticipantSchema = createInsertSchema(chatParticipants).omit({
  id: true,
  joinedAt: true,
});

export const insertChatRoomEntitySchema = createInsertSchema(chatRoomEntities).omit({
  id: true,
  createdAt: true,
});

export type ChatRoom = typeof chatRooms.$inferSelect;
export type InsertChatRoom = z.infer<typeof insertChatRoomSchema>;
export type ChatMessage = typeof chatMessages.$inferSelect;
export type InsertChatMessage = z.infer<typeof insertChatMessageSchema>;
export type ChatParticipant = typeof chatParticipants.$inferSelect;
export type InsertChatParticipant = z.infer<typeof insertChatParticipantSchema>;
export type ChatRoomEntity = typeof chatRoomEntities.$inferSelect;
export type InsertChatRoomEntity = z.infer<typeof insertChatRoomEntitySchema>;

// ========== Test Execution System ==========

export const testResultEnum = pgEnum("test_result", ["success", "failed", "partial", "blocked"]);

export const testExecutions = pgTable("test_executions", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  projectId: uuid("project_id").references(() => projects.id).notNull(),
  testName: text("test_name").notNull(),
  testResult: testResultEnum("test_result").notNull(),
  description: text("description"),
  executionLog: text("execution_log"), // Log dettagliato dell'esecuzione
  screenshotPaths: text("screenshot_paths").array().default([]), // Array di path per gli screenshot
  executedBy: uuid("executed_by").references(() => users.id).notNull(),
  executedAt: timestamp("executed_at").defaultNow().notNull(),
  userId: uuid("user_id").references(() => users.id).notNull(), // Owner
  organizationId: uuid("organization_id").references(() => organizations.id).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// ========== Insert Schemas & Types for Test Executions ==========

export const insertTestExecutionSchema = createInsertSchema(testExecutions).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  executedAt: true,
});

export type TestExecution = typeof testExecutions.$inferSelect;
export type InsertTestExecution = z.infer<typeof insertTestExecutionSchema>;

// ========== Entity Field Metadata System ==========
// Metadati dinamici per configurazione layout tabelle

export const metadataFieldTypeEnum = pgEnum("metadata_field_type", [
  "text", "number", "boolean", "date", "datetime", "email", "url", "phone",
  "select", "multiselect", "relation", "image", "currency", "percentage", "json"
]);

export const entityFieldMetadata = pgTable("entity_field_metadata", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  entity: text("entity").notNull(), // Nome entità: "partners", "projects", "tasks", etc.
  fieldKey: text("field_key").notNull(), // Nome campo nel DB/oggetto: "name", "email", "type"
  label: text("label").notNull(), // Etichetta visualizzata: "Nome", "Email", "Tipo"
  fieldType: metadataFieldTypeEnum("metadata_field_type").default("text").notNull(), // Tipo campo per rendering
  defaultVisible: boolean("default_visible").default(true).notNull(), // Visibile di default
  sortable: boolean("sortable").default(true).notNull(), // Può essere ordinato
  filterable: boolean("filterable").default(true).notNull(), // Può essere filtrato
  searchable: boolean("searchable").default(false).notNull(), // Incluso nella ricerca globale
  displayOrder: integer("display_order").default(0).notNull(), // Ordine di visualizzazione
  width: integer("width"), // Larghezza colonna in px (null = auto)
  minWidth: integer("min_width").default(80), // Larghezza minima
  // Configurazione per tipi speciali
  relationEntity: text("relation_entity"), // Per type=relation: entità collegata
  relationDisplayField: text("relation_display_field"), // Campo da mostrare nella relazione
  selectOptions: jsonb("select_options"), // Per type=select/multiselect: [{value, label}]
  formatPattern: text("format_pattern"), // Pattern di formattazione (es. per date, currency)
  // Metadati aggiuntivi
  description: text("description"), // Descrizione per tooltip
  isSystemField: boolean("is_system_field").default(false).notNull(), // Campo di sistema non modificabile
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ({
  entityFieldIdx: uniqueIndex("entity_field_idx").on(table.entity, table.fieldKey),
}));

// ========== Insert Schemas & Types for Entity Field Metadata ==========

export const insertEntityFieldMetadataSchema = createInsertSchema(entityFieldMetadata).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export type EntityFieldMetadata = typeof entityFieldMetadata.$inferSelect;
export type InsertEntityFieldMetadata = z.infer<typeof insertEntityFieldMetadataSchema>;

// Relations for entityFieldMetadata (empty relations - standalone table)
export const entityFieldMetadataRelations = relations(entityFieldMetadata, ({}) => ({}));

// ========== AI Learning Patterns System ==========
// Sistema di apprendimento AI per migliorare le proposte nel tempo

export const aiPatternTypeEnum = pgEnum("ai_pattern_type", [
  "partner_match",      // Pattern per abbinamento partner (es. dominio email → partner specifico)
  "project_match",      // Pattern per abbinamento progetto (es. keyword → progetto)
  "task_creation",      // Pattern per creazione task (es. tipo messaggio → task type)
  "estimate_adjustment", // Pattern per aggiustamento stime (es. cliente → moltiplicatore)
  "calendar_assignment", // Pattern per assegnazione calendario (es. dominio → calendario)
  "field_mapping"       // Pattern per mapping campi DevOps → nostri campi
]);

export const aiLearningPatterns = pgTable("ai_learning_patterns", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  organizationId: uuid("organization_id").references(() => organizations.id).notNull(),
  userId: uuid("user_id").references(() => users.id).notNull(),
  patternType: aiPatternTypeEnum("pattern_type").notNull(),
  // Caratteristiche input che attivano questo pattern
  inputFeatures: jsonb("input_features").notNull(), // { senderDomain?, subjectKeywords?, partnerType?, workItemType?, etc. }
  // Azione scelta dall'utente
  chosenAction: jsonb("chosen_action").notNull(), // { partnerId?, projectId?, taskType?, calendarId?, fieldMapping?, estimateMultiplier? }
  // Feedback
  wasAccepted: boolean("was_accepted").default(true).notNull(), // Se l'utente ha accettato la proposta
  acceptanceCount: integer("acceptance_count").default(1).notNull(), // Quante volte questo pattern è stato confermato
  rejectionCount: integer("rejection_count").default(0).notNull(), // Quante volte è stato rifiutato
  lastUsedAt: timestamp("last_used_at").defaultNow().notNull(),
  // Metadata
  sourceProposalId: uuid("source_proposal_id").references(() => proposals.id), // Proposta originale
  notes: text("notes"), // Note opzionali dell'utente
  isActive: boolean("is_active").default(true).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ({
  patternTypeIdx: index("ai_learning_patterns_type_idx").on(table.organizationId, table.patternType),
}));

// ========== AI ABAP Code Patterns System ==========
// Pattern di codice ABAP appresi dalle soluzioni e generazioni approvate

export const abapPatternCategoryEnum = pgEnum("abap_pattern_category", [
  "report",           // Report classici ABAP
  "function_module",  // Function Modules
  "class",            // Classi ABAP OO
  "enhancement",      // Enhancement/BAdI
  "form",             // Form routine
  "selection_screen", // Selection screens
  "alv",              // ALV Grid/List
  "bapi",             // BAPI wrapper
  "data_extraction",  // Estrazione dati
  "bdc",              // Batch Data Communication
  "idoc",             // IDoc processing
  "smartform",        // SmartForms
  "workflow",         // SAP Workflow
  "fiori",            // Fiori/UI5
  "cds_view",         // CDS Views
  "amdp",             // AMDP HANA
  "other"             // Altro
]);

export const abapPatternSourceEnum = pgEnum("abap_pattern_source", [
  "transport_import",  // Importato da Transport Request
  "manual_upload",     // Caricato manualmente
  "ai_generated",      // Generato da AI e approvato
  "external_source"    // Sorgente esterna (GitHub, etc.)
]);

export const aiAbapPatterns = pgTable("ai_abap_patterns", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  organizationId: uuid("organization_id").references(() => organizations.id).notNull(),
  userId: uuid("user_id").references(() => users.id).notNull(),
  
  // Categorizzazione
  category: abapPatternCategoryEnum("category").notNull(),
  source: abapPatternSourceEnum("source").default("manual_upload").notNull(),
  
  // Identificazione
  name: text("name").notNull(), // Nome pattern (es. "ALV con ordinamento dinamico")
  description: text("description"), // Descrizione funzionale
  tags: text("tags").array().default([]), // Tag per ricerca (es. ["alv", "sorting", "oo"])
  
  // Codice sorgente
  codeTemplate: text("code_template").notNull(), // Template codice ABAP (può contenere placeholder {{variable}})
  codeExamples: jsonb("code_examples").default([]), // Array di esempi concreti derivati
  
  // Contesto d'uso
  useCaseDescription: text("use_case_description"), // Quando usare questo pattern
  prerequisites: text("prerequisites").array().default([]), // Prerequisiti (es. ["Tabella MARA", "FM BAPI_..."])
  sapModules: text("sap_modules").array().default([]), // Moduli SAP (MM, SD, FI, etc.)
  
  // Relazioni con entità esistenti
  sourceTransportId: uuid("source_transport_id").references(() => sapTransportRequests.id), // Se importato da TR
  sourceObjectId: uuid("source_object_id").references(() => sapTransportObjects.id), // Oggetto SAP sorgente
  
  // Statistiche e qualità
  usageCount: integer("usage_count").default(0).notNull(), // Quante volte usato per generazione
  successCount: integer("success_count").default(0).notNull(), // Generazioni approvate
  failureCount: integer("failure_count").default(0).notNull(), // Generazioni rifiutate
  qualityScore: decimal("quality_score", { precision: 3, scale: 2 }).default("1.00"), // Score 0.00-1.00
  
  // Metadata
  isActive: boolean("is_active").default(true).notNull(),
  lastUsedAt: timestamp("last_used_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ({
  categoryIdx: index("ai_abap_patterns_category_idx").on(table.organizationId, table.category),
  tagsIdx: index("ai_abap_patterns_tags_idx").on(table.organizationId),
}));

// AI Task Execution Results - Risultati delle esecuzioni AI sui task
export const aiTaskExecutionStatusEnum = pgEnum("ai_task_execution_status", [
  "pending",        // In attesa di elaborazione
  "processing",     // In elaborazione
  "completed",      // Completato con successo
  "failed",         // Fallito
  "approved",       // Approvato dall'utente
  "rejected",       // Rifiutato dall'utente
  "paused_budget",  // Sospeso per superamento budget cap
  "awaiting_approval", // In attesa di approvazione umana per tool write MCP
]);

export const aiTaskExecutions = pgTable("ai_task_executions", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  organizationId: uuid("organization_id").references(() => organizations.id).notNull(),
  userId: uuid("user_id").references(() => users.id).notNull(),
  
  // Task collegato
  taskId: uuid("task_id").references(() => tasks.id, { onDelete: "cascade" }).notNull(),
  
  // Stato esecuzione
  status: aiTaskExecutionStatusEnum("status").default("pending").notNull(),
  
  // Input per AI
  taskContext: jsonb("task_context").notNull(), // { title, description, projectContext, sapSystem, etc. }
  patternsUsed: uuid("patterns_used").array().default([]), // ID dei pattern ABAP usati
  
  // Output generato
  generatedFiles: jsonb("generated_files").default([]), // [{ filename, content, language, description }]
  analysisResult: jsonb("analysis_result"), // Risultato analisi AI
  suggestedActions: jsonb("suggested_actions").default([]), // Azioni suggerite
  
  // AI metadata
  aiModel: text("ai_model").default("gpt-4o").notNull(),
  modelKey: text("model_key"),
  promptTokens: integer("prompt_tokens"),
  completionTokens: integer("completion_tokens"),
  totalCost: decimal("total_cost", { precision: 10, scale: 6 }),
  totalCostEur: decimal("total_cost_eur", { precision: 10, scale: 6 }),
  
  // Feedback utente
  userFeedback: text("user_feedback"), // Feedback testuale
  userRating: integer("user_rating"), // 1-5 stelle
  
  // Timing
  startedAt: timestamp("started_at"),
  completedAt: timestamp("completed_at"),
  // MCP tool call log (Phase 3) — array di {toolName, configId, args, result, ok, durationMs, ts}
  toolCallsLog: jsonb("tool_calls_log").default([]),
  // Phase 4: serialized loop state for approval resume
  loopState: jsonb("loop_state"),
  
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Registro delle esecuzioni di agenti esterni sul task (es. una squadra di Botcave): chi ha lavorato, come è
// andata e dove trovare il risultato. Scritto via API da chi esegue, nessuna AI interna.
// status: running | done | blocked | failed (i tre finali come l'esito dei compiti di Botcave).
export const taskAgentRuns = pgTable("task_agent_runs", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  taskId: uuid("task_id").references(() => tasks.id, { onDelete: "cascade" }).notNull(),
  organizationId: uuid("organization_id").references(() => organizations.id).notNull(),
  userId: uuid("user_id").references(() => users.id).notNull(), // chi ha registrato l'esecuzione
  agent: text("agent").notNull(), // es. "botcave/sviluppatore"
  externalRunId: text("external_run_id"), // id dell'esecuzione nel sistema esterno: rende la registrazione idempotente
  status: text("status").notNull(),
  outcome: text("outcome"), // esito in una riga (max 300)
  detail: text("detail"), // dettaglio (max 20 000)
  links: jsonb("links").$type<Array<{ url: string; label?: string }>>().notNull().default([]), // PR, branch, trasporti...
  startedAt: timestamp("started_at"),
  finishedAt: timestamp("finished_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => ({
  taskIdx: index("task_agent_runs_task_idx").on(t.taskId, t.createdAt),
  externalRunIdx: uniqueIndex("task_agent_runs_external_run_idx").on(t.taskId, t.externalRunId),
}));

export type TaskAgentRun = typeof taskAgentRuns.$inferSelect;

// ========== DevOps Field Mappings System ==========
// Mapping dinamico valori DevOps → campi del nostro DB

export const devopsTargetEntityEnum = pgEnum("devops_target_entity", ["task", "project"]);

export const devopsFieldMappings = pgTable("devops_field_mappings", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  organizationId: uuid("organization_id").references(() => organizations.id).notNull(),
  // Campo sorgente DevOps
  devopsField: text("devops_field").notNull(), // es. 'workItemType', 'state', 'priority', 'severity'
  devopsValue: text("devops_value").notNull(), // es. 'Bug', 'Task', 'Active', 'Resolved', 'High'
  // Campo target nel nostro DB
  targetEntity: devopsTargetEntityEnum("target_entity").notNull(),
  targetField: text("target_field").notNull(), // es. 'taskType', 'status', 'priority'
  targetValue: text("target_value").notNull(), // es. 'maintenance', 'in_progress', 'high'
  // Metadata
  isAutoLearned: boolean("is_auto_learned").default(false).notNull(), // Se appreso automaticamente
  confidence: decimal("confidence", { precision: 3, scale: 2 }).default("1.00"), // Livello di confidenza
  usageCount: integer("usage_count").default(1).notNull(), // Quante volte è stato usato
  lastUsedAt: timestamp("last_used_at").defaultNow().notNull(),
  notes: text("notes"),
  isActive: boolean("is_active").default(true).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ({
  uniqueMappingIdx: uniqueIndex("devops_field_mappings_unique_idx").on(
    table.organizationId, table.devopsField, table.devopsValue
  ),
}));

// ========== Calendar Relations (aggiunta) ==========
export const calendarsRelations = relations(calendars, ({ one, many }) => ({
  parentCalendar: one(calendars, {
    fields: [calendars.parentCalendarId],
    references: [calendars.id],
    relationName: "CalendarHierarchy",
  }),
  childCalendars: many(calendars, { relationName: "CalendarHierarchy" }),
  partner: one(partners, {
    fields: [calendars.partnerId],
    references: [partners.id],
  }),
  project: one(projects, {
    fields: [calendars.projectId],
    references: [projects.id],
  }),
  user: one(users, {
    fields: [calendars.userId],
    references: [users.id],
  }),
  organization: one(organizations, {
    fields: [calendars.organizationId],
    references: [organizations.id],
  }),
  events: many(calendarEvents),
}));

// ========== Dashboard Widget Templates ==========

export const widgetTypeEnum = pgEnum("widget_type", [
  "entity_list",
  "pie_chart", 
  "bar_chart",
  "line_chart",
  "area_chart",
  "stat_card",
  "counter",
  "timer"
]);

export const dashboardWidgetTemplates = pgTable("dashboard_widget_templates", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  description: text("description"),
  widgetType: widgetTypeEnum("widget_type").notNull(),
  entityKey: text("entity_key"), // tasks, projects, partners, deals, etc.
  
  // Configurazione visualizzazione
  config: jsonb("config").$type<{
    // Per liste
    filterField?: string;
    filterValues?: string[];
    sortField?: string;
    sortDirection?: "asc" | "desc";
    visibleColumns?: string[];
    
    // Per grafici
    groupByField?: string;
    valueField?: string;
    aggregation?: "count" | "sum" | "avg" | "min" | "max";
    chartColors?: string[];
    showLegend?: boolean;
    showLabels?: boolean;
    
    // Per stat cards
    statLabel?: string;
    statIcon?: string;
    statColor?: string;
  }>().default({}),
  
  // Layout predefinito
  defaultWidth: integer("default_width").default(400).notNull(),
  defaultHeight: integer("default_height").default(300).notNull(),
  
  // Organizzazione e ownership
  isPublic: boolean("is_public").default(false).notNull(), // Template condiviso con tutti
  userId: uuid("user_id").references(() => users.id).notNull(),
  organizationId: uuid("organization_id").references(() => organizations.id).notNull(),
  
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const insertDashboardWidgetTemplateSchema = createInsertSchema(dashboardWidgetTemplates).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  userId: true,
  organizationId: true,
});

export type DashboardWidgetTemplate = typeof dashboardWidgetTemplates.$inferSelect;
export type InsertDashboardWidgetTemplate = z.infer<typeof insertDashboardWidgetTemplateSchema>;

// ========== Insert Schemas & Types for AI Learning & DevOps Mappings ==========

export const insertAiLearningPatternSchema = createInsertSchema(aiLearningPatterns).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  organizationId: true,
  lastUsedAt: true,
});

export const insertDevopsFieldMappingSchema = createInsertSchema(devopsFieldMappings).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  organizationId: true,
  lastUsedAt: true,
});

export type AiLearningPattern = typeof aiLearningPatterns.$inferSelect;
export type InsertAiLearningPattern = z.infer<typeof insertAiLearningPatternSchema>;
export type DevopsFieldMapping = typeof devopsFieldMappings.$inferSelect;
export type InsertDevopsFieldMapping = z.infer<typeof insertDevopsFieldMappingSchema>;

// ========== Insert Schemas & Types for AI Gateway ==========

export const insertAiProviderSchema = createInsertSchema(aiProviders).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertAiModelSchema = createInsertSchema(aiModels).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export type AiProvider = typeof aiProviders.$inferSelect;
export type InsertAiProvider = z.infer<typeof insertAiProviderSchema>;
export type AiModel = typeof aiModels.$inferSelect;
export type InsertAiModel = z.infer<typeof insertAiModelSchema>;

// ========== Insert Schemas & Types for AI ABAP Patterns & Task Executions ==========

export const insertAiAbapPatternSchema = createInsertSchema(aiAbapPatterns).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  organizationId: true,
  lastUsedAt: true,
  usageCount: true,
  successCount: true,
  failureCount: true,
  qualityScore: true,
});

export const insertAiTaskExecutionSchema = createInsertSchema(aiTaskExecutions).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  organizationId: true,
  startedAt: true,
  completedAt: true,
  promptTokens: true,
  completionTokens: true,
  totalCost: true,
});

export type AiAbapPattern = typeof aiAbapPatterns.$inferSelect;
export type InsertAiAbapPattern = z.infer<typeof insertAiAbapPatternSchema>;
export type AiTaskExecution = typeof aiTaskExecutions.$inferSelect;
export type InsertAiTaskExecution = z.infer<typeof insertAiTaskExecutionSchema>;

// ========== MCP (Model Context Protocol) — Phase 3 ==========

export const mcpCatalog = pgTable("mcp_catalog", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  source: text("source").notNull().default("registry"),
  repoUrl: text("repo_url"),
  category: text("category"),
  description: text("description"),
  transport: text("transport").notNull().default("http"),
  authModel: text("auth_model").default("none"),
  writeCapable: boolean("write_capable").default(false),
  maturity: jsonb("maturity").default({}),
  stale: boolean("stale").notNull().default(false),
  // Schema dei campi richiesti per la configurazione (es. { "SAP_HOST": { type: "string", description: "SAP server hostname", required: true } })
  requiredSchema: jsonb("required_schema").default({}),
  defaultLaunchCommand: text("default_launch_command"),
  defaultLaunchArgs: jsonb("default_launch_args").$type<string[]>().default([]),
  readmeMd: text("readme_md"),
  readmeFetchedAt: timestamp("readme_fetched_at"),
  syncedAt: timestamp("synced_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const mcpCatalogValidations = pgTable("mcp_catalog_validations", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  catalogId: uuid("catalog_id").notNull().references(() => mcpCatalog.id, { onDelete: "cascade" }),
  validated: boolean("validated").notNull().default(false),
  validatedBy: uuid("validated_by").references(() => users.id),
  validatedAt: timestamp("validated_at"),
}, (t) => ({
  orgCatalogUnique: unique().on(t.organizationId, t.catalogId),
}));

export const mcpServerConfigs = pgTable("mcp_server_configs", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  organizationId: uuid("organization_id").references(() => organizations.id, { onDelete: "cascade" }).notNull(),
  catalogId: uuid("catalog_id").references(() => mcpCatalog.id),
  sapSystemId: uuid("sap_system_id").references(() => sapSystems.id),
  projectId: uuid("project_id").references(() => projects.id),
  name: text("name").notNull(),
  endpoint: text("endpoint").notNull(),
  credentialsRef: uuid("credentials_ref").references(() => systemCredentials.id),
  toolAllowlist: text("tool_allowlist").array().default([]),
  readOnly: boolean("read_only").notNull().default(true),
  environment: text("environment").notNull().default("DEV"),
  enabled: boolean("enabled").default(true),
  lastHealth: jsonb("last_health"),
  toolClassificationOverrides: jsonb("tool_classification_overrides").default({}),
  // Phase 5: stdio transport + template-based config resolution
  transportType: text("transport_type").notNull().default("http"), // "http" | "sse" | "stdio"
  launchCommand: text("launch_command"), // e.g. "node mcp-sap-server.js" (stdio only)
  launchArgs: jsonb("launch_args").default([]), // CLI args array (stdio only)
  configTemplate: jsonb("config_template").default({}), // env var template with ${placeholder} syntax
  fieldMappings: jsonb("field_mappings").default({}), // resolved mapping: { "SAP_HOST": { source: "sap_systems", field: "serverHost" }, ... }
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const insertMcpCatalogSchema = createInsertSchema(mcpCatalog).omit({ id: true, createdAt: true });
export const insertMcpServerConfigSchema = createInsertSchema(mcpServerConfigs).omit({ id: true, createdAt: true, updatedAt: true });
export const insertMcpCatalogValidationSchema = createInsertSchema(mcpCatalogValidations).omit({ id: true });

export type McpCatalog = typeof mcpCatalog.$inferSelect;
export type InsertMcpCatalog = z.infer<typeof insertMcpCatalogSchema>;
export type McpServerConfig = typeof mcpServerConfigs.$inferSelect;
export type InsertMcpServerConfig = z.infer<typeof insertMcpServerConfigSchema>;
export type McpCatalogValidation = typeof mcpCatalogValidations.$inferSelect;

export type McpCatalogWithValidation = McpCatalog & { validated: boolean };

// Phase 4: Pending human-approval MCP write-tool actions
export const aiPendingActions = pgTable("ai_pending_actions", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  executionId: uuid("execution_id").notNull().references(() => aiTaskExecutions.id, { onDelete: "cascade" }),
  taskId: uuid("task_id").notNull().references(() => tasks.id, { onDelete: "cascade" }),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  configId: uuid("config_id").notNull().references(() => mcpServerConfigs.id),
  toolName: text("tool_name").notNull(),
  toolArgs: jsonb("tool_args").notNull().default({}),
  modelRationale: text("model_rationale"),
  // pending | approved | rejected | expired
  status: text("status").notNull().default("pending"),
  decidedBy: uuid("decided_by").references(() => users.id),
  decidedAt: timestamp("decided_at"),
  decisionNote: text("decision_note"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const insertAiPendingActionSchema = createInsertSchema(aiPendingActions).omit({ id: true, createdAt: true });
export type AiPendingAction = typeof aiPendingActions.$inferSelect;
export type InsertAiPendingAction = z.infer<typeof insertAiPendingActionSchema>;

// ========== Generated File Type for AI Task Executions ==========
// ========== Context Packs (Phase 5) ==========
export const contextPacks = pgTable("context_packs", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  scopeType: text("scope_type").notNull(), // "organization" | "project"
  scopeId: uuid("scope_id"), // projects.id if scopeType=project, null if organization
  brief: text("brief"),
  decisions: jsonb("decisions").notNull().default([]),
  glossary: jsonb("glossary").notNull().default({}),
  conventions: text("conventions"),
  updatedAt: timestamp("updated_at"),
  updatedBy: text("updated_by"), // "agent" | userId
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => ({
  uniqScope: uniqueIndex("context_packs_unique_scope").on(t.organizationId, t.scopeType, t.scopeId),
}));

export const insertContextPackSchema = createInsertSchema(contextPacks).omit({ id: true, createdAt: true });
export type ContextPack = typeof contextPacks.$inferSelect;
export type InsertContextPack = z.infer<typeof insertContextPackSchema>;

// ========== AI Spec interface (Phase 5) ==========
export interface AiTaskSpec {
  objective: string;
  inputs: string[];
  acceptanceCriteria: string[];
  requiredMcpCategories: string[];
  complexity: "S" | "M" | "L";
  openQuestions: string[];
  confidence: number; // 0.0-1.0
  suggestedModelKey?: string; // analytics-driven, never auto-applied
}

export interface AiGeneratedFile {
  filename: string;
  content: string;
  language: "ABAP" | "SQL" | "JSON" | "XML" | "TEXT";
  description?: string;
  objectType?: string; // PROG, FUGR, CLAS, etc.
}

export interface AiTaskContext {
  taskTitle: string;
  taskDescription?: string;
  projectName?: string;
  projectDescription?: string;
  sapSystemId?: string;
  sapSystemName?: string;
  sapModules?: string[];
  relatedTransports?: string[];
  customInstructions?: string;
  chatClarifications?: string;
}

// ── Connection Workflows — step model ───────────────────────────────────────

export const connectionStepTypeSchema = z.enum([
  "vpn_connect",
  "open_url_await_download",
  "extract_cookie_from_shortcut",
  "launch_process",
  "run_local_script",
  "mcp_health_check",
  "manual_confirm",
]);
export type ConnectionStepType = z.infer<typeof connectionStepTypeSchema>;

// Per-type params validation
const vpnConnectParams = z.object({ vpnConnectionId: z.string().uuid() });
const openUrlParams = z.object({ url: z.string().url(), pattern: z.string().min(1) });
const extractCookieParams = z.object({ pattern: z.string().optional(), systemMatch: z.string().optional() });
const launchProcessParams = z.object({ command: z.string().min(1), args: z.array(z.string()).optional() });
const runScriptParams = z.object({ script: z.string().min(1), scriptType: z.string().optional() });
const mcpHealthParams = z.object({ mcpConfigId: z.string().uuid() });
const manualConfirmParams = z.object({ message: z.string().optional() });

const stepParamsValidator: Record<ConnectionStepType, z.ZodTypeAny> = {
  vpn_connect: vpnConnectParams,
  open_url_await_download: openUrlParams,
  extract_cookie_from_shortcut: extractCookieParams,
  launch_process: launchProcessParams,
  run_local_script: runScriptParams,
  mcp_health_check: mcpHealthParams,
  manual_confirm: manualConfirmParams,
};

export const connectionStepSchema = z.object({
  id: z.string().min(1),
  type: connectionStepTypeSchema,
  actor: z.enum(["auto", "human"]),
  label: z.string().min(1),
  params: z.record(z.any()),
  onFailure: z.enum(["abort", "retry", "ask_user"]),
}).superRefine((step, ctx) => {
  const validator = stepParamsValidator[step.type];
  if (validator) {
    const result = validator.safeParse(step.params);
    if (!result.success) {
      result.error.issues.forEach(issue => {
        ctx.addIssue({ ...issue, path: ["params", ...issue.path] });
      });
    }
  }
});
export type ConnectionStep = z.infer<typeof connectionStepSchema>;

export const insertConnectionWorkflowSchema = createInsertSchema(connectionWorkflows).omit({
  id: true, createdAt: true, updatedAt: true,
}).extend({
  steps: z.array(connectionStepSchema).default([]),
});

export type ConnectionWorkflow = typeof connectionWorkflows.$inferSelect;
export type InsertConnectionWorkflow = z.infer<typeof insertConnectionWorkflowSchema>;

