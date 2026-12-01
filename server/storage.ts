import { 
  users, projects, tasks, partners, contacts, deals, calendarEvents, timeEntries, planningWindows, messages, comments, messageLinks, emailConfigs,
  timeNormalizationConfigs, salesOrders, salesOrderItems, timesheets, rateAgreements, humanResources, quotes, quoteItems,
  sapSystems, sapSystemCredentials, vpnConnections, vpnCredentials, transportRequests, interventionDocuments, systemCredentials,
  vpnSoftware, vpnSystems, discoveredVpnSoftware, discoveredVpnConfigurations, organizations, userOrganizations, organizationInvitations,
  emailVerificationTokens, organizationDomains, emailFeedbacks, customFeedbackReasons, emailTrainingSelections, proposals,
  sapTransportRequests, sapTransportTasks, sapTransportObjects, sapObjectContent, businessScenarios, projectShares,
  apiTokens, type ApiTokenRow, apiTokenWriteAudit, type ApiTokenWriteAuditRow, type InsertApiTokenWriteAudit,
  customEntities, customFields, entityCustomValues,
  chatRooms, chatMessages, chatParticipants, chatRoomEntities,
  calendars, aiLearningPatterns, devopsFieldMappings,
  type User, type InsertUser,
  type Organization, type InsertOrganization,
  type UserOrganization, type InsertUserOrganization,
  type OrganizationInvitation, type InsertOrganizationInvitation,
  type Project, type InsertProject,
  type ProjectShare, type InsertProjectShare,
  type Task, type InsertTask,
  type Partner, type InsertPartner,
  type Contact, type InsertContact,
  type Deal, type InsertDeal,
  type CalendarEvent, type InsertCalendarEvent,
  type Calendar, type InsertCalendar,
  type PlanningWindow, type InsertPlanningWindow,
  type TimeEntry, type InsertTimeEntry,
  type Message, type InsertMessage,
  type Comment, type InsertComment,
  type MessageLink, type InsertMessageLink,
  type EmailConfig, type InsertEmailConfig,
  type TimeNormalizationConfig, type InsertTimeNormalizationConfig,
  type SalesOrder, type InsertSalesOrder,
  type SalesOrderItem, type InsertSalesOrderItem,
  type Quote, type InsertQuote,
  type QuoteItem, type InsertQuoteItem,
  type Timesheet, type InsertTimesheet,
  type RateAgreement, type InsertRateAgreement,
  type HumanResource, type InsertHumanResource,
  type SapSystem, type InsertSapSystem,
  type SapSystemCredentials, type InsertSapSystemCredentials,
  type VpnConnection, type InsertVpnConnection,
  type VpnCredentials, type InsertVpnCredentials,
  type TransportRequest, type InsertTransportRequest,
  type InterventionDocument, type InsertInterventionDocument,
  type SystemCredentials, type InsertSystemCredentials,
  type VpnSoftware, type InsertVpnSoftware,
  type VpnSystems, type InsertVpnSystems,
  type DiscoveredVpnSoftware, type InsertDiscoveredVpnSoftware,
  type DiscoveredVpnConfiguration, type InsertDiscoveredVpnConfiguration,
  type EmailVerificationToken, type InsertEmailVerificationToken,
  type OrganizationDomain, type InsertOrganizationDomain,
  type EmailFeedback, type InsertEmailFeedback,
  type CustomFeedbackReason, type InsertCustomFeedbackReason,
  type EmailTrainingSelection, type InsertEmailTrainingSelection,
  type Proposal, type InsertProposal,
  type SapTransportRequest, type InsertSapTransportRequest,
  type SapTransportTask, type InsertSapTransportTask,
  type SapTransportObject, type InsertSapTransportObject,
  type SapObjectContent, type InsertSapObjectContent,
  type BusinessScenario, type InsertBusinessScenario,
  type CustomEntity, type InsertCustomEntity,
  type CustomField, type InsertCustomField,
  type EntityCustomValue, type InsertEntityCustomValue,
  type ChatRoom, type InsertChatRoom,
  type ChatMessage, type InsertChatMessage,
  type ChatParticipant, type InsertChatParticipant,
  type ChatRoomEntity, type InsertChatRoomEntity,
  type AiLearningPattern, type InsertAiLearningPattern,
  type DevopsFieldMapping, type InsertDevopsFieldMapping,
  testExecutions, type TestExecution, type InsertTestExecution,
  partnerEmails, type PartnerEmail, type InsertPartnerEmail,
  partnerPhones, type PartnerPhone, type InsertPartnerPhone,
  entityFieldMetadata, type EntityFieldMetadata, type InsertEntityFieldMetadata,
  skillCatalog, type SkillCatalog, type InsertSkillCatalog,
  resourceSkills, type ResourceSkill, type InsertResourceSkill,
  resourceAvailability, type ResourceAvailability, type InsertResourceAvailability,
  taskRequiredSkills, type TaskRequiredSkill, type InsertTaskRequiredSkill,
  resourceSkillAssessments, type ResourceSkillAssessment, type InsertResourceSkillAssessment,
  projectSkillRequirements, type ProjectSkillRequirement, type InsertProjectSkillRequirement,
  taskSkillRequirements, type TaskSkillRequirement, type InsertTaskSkillRequirement
} from "@shared/schema";
import { db } from "./db";
import { eq, and, desc, asc, isNotNull, inArray, isNull, gt, lt } from "drizzle-orm";
import session from "express-session";
import connectPg from "connect-pg-simple";
import MemoryStore from "memorystore";
import { pool } from "./db";
import { sql } from "drizzle-orm";
import { resolveVpnMethod } from "./lib/vpnCatalog";
import { matchRateAgreement, TimeEntriesAlreadyOrderedError, type TimesheetOrderPlan } from "./timesheet-order";
import scrypt from "scrypt-js";
import { AuditService } from "./audit-service";
import { ThreadingService } from "./threading-service";

const PostgresSessionStore = connectPg(session);
const MemorySessionStore = MemoryStore(session);

export interface IStorage {
  // Organizations
  getOrganizations(userId: string): Promise<any[]>;
  getOrganization(id: string): Promise<Organization | undefined>;
  createOrganization(organization: InsertOrganization, auditContext?: { userId: string; userAgent?: string; ipAddress?: string }): Promise<Organization>;
  updateOrganization(id: string, organization: Partial<InsertOrganization>, auditContext?: { userId: string; userAgent?: string; ipAddress?: string }): Promise<Organization | undefined>;
  deleteOrganization(id: string): Promise<boolean>;
  
  // Business Scenarios
  getAllBusinessScenarios(): Promise<BusinessScenario[]>;
  getBusinessScenariosByOrganization(organizationId: string): Promise<BusinessScenario[]>;
  getBusinessScenariosBySourcePartner(sourcePartnerId: string): Promise<BusinessScenario[]>;
  getBusinessScenario(id: string): Promise<BusinessScenario | undefined>;
  createBusinessScenario(scenario: InsertBusinessScenario): Promise<BusinessScenario>;
  updateBusinessScenario(id: string, scenario: Partial<InsertBusinessScenario>): Promise<BusinessScenario | undefined>;
  deleteBusinessScenario(id: string): Promise<boolean>;
  deleteBusinessScenarios(ids: string[]): Promise<number>;
  
  // User-Organization relationships
  getUserOrganizations(userId: string): Promise<any[]>;
  addUserToOrganization(userOrganization: InsertUserOrganization): Promise<UserOrganization>;
  removeUserFromOrganization(userId: string, organizationId: string): Promise<boolean>;
  
  // Organization Invitations
  createInvitation(invitation: InsertOrganizationInvitation): Promise<OrganizationInvitation>;
  getInvitationsByEmail(email: string): Promise<OrganizationInvitation[]>;
  getUserInvitations(email: string): Promise<any[]>;
  getInvitationByToken(token: string): Promise<OrganizationInvitation | undefined>;
  updateInvitationStatus(token: string, status: 'accepted' | 'declined'): Promise<OrganizationInvitation | undefined>;
  acceptInvitation(token: string, userId: string, userEmail: string): Promise<any>;
  
  // Users
  getUsers(): Promise<User[]>;
  getUser(id: string): Promise<User | undefined>;
  getUserByUsername(username: string): Promise<User | undefined>;
  getUserByEmail(email: string): Promise<User | undefined>;
  getUserByProvider(provider: string, externalId: string): Promise<User | undefined>;
  linkOAuthProvider(userId: string, provider: string, externalId: string, profileImageUrl?: string): Promise<User>;
  createUser(user: InsertUser): Promise<User>;
  updateUser(id: string, userData: Partial<InsertUser>): Promise<User | undefined>;

  // Projects
  getProjects(userId: string, organizationId: string): Promise<Project[]>;
  getProject(id: string, userId: string, organizationId: string): Promise<Project | undefined>;
  createProject(project: InsertProject & { organizationId: string }): Promise<Project>;
  updateProject(id: string, project: Partial<InsertProject>, userId: string, organizationId: string): Promise<Project | undefined>;
  deleteProject(id: string, userId: string, organizationId: string): Promise<boolean>;
  
  // Project Shares
  getProjectShares(projectId: string): Promise<ProjectShare[]>;
  getProjectsSharedWithOrganization(targetOrganizationId: string): Promise<(Project & { shareInfo: ProjectShare })[]>;
  createProjectShare(share: { projectId: string; targetOrganizationId: string; permission?: 'read' | 'edit' }, userId: string): Promise<ProjectShare>;
  deleteProjectShare(projectId: string, targetOrganizationId: string): Promise<boolean>;
  isProjectSharedWithOrganization(projectId: string, organizationId: string): Promise<boolean>;

  // Tasks
  getTasks(userId: string, organizationId: string): Promise<Task[]>;
  getTasksByProject(projectId: string, userId: string, organizationId: string): Promise<Task[]>;
  getTask(id: string, userId: string, organizationId: string): Promise<Task | undefined>;
  getTaskConnectionInfo(taskId: string, userId: string): Promise<any>;
  resolveTaskSapSystem(taskId: string, userId: string): Promise<{ systemId: string; source: 'task' | 'partner-default' } | null>;
  createTask(task: InsertTask & { organizationId: string }): Promise<Task>;
  updateTask(id: string, task: Partial<InsertTask>, userId: string, organizationId: string): Promise<Task | undefined>;
  deleteTask(id: string, userId: string, organizationId: string): Promise<boolean>;

  // Partners
  getPartners(userId: string, organizationId: string): Promise<Partner[]>;
  getPartner(id: string, userId: string, organizationId: string): Promise<Partner | undefined>;
  createPartner(partner: InsertPartner & { organizationId: string }): Promise<Partner>;
  updatePartner(id: string, partner: Partial<InsertPartner>, userId: string, organizationId: string): Promise<Partner | undefined>;
  deletePartner(id: string, userId: string, organizationId: string): Promise<boolean>;

  // Partner Emails (1:N)
  getPartnerEmails(partnerId: string): Promise<PartnerEmail[]>;
  createPartnerEmail(email: InsertPartnerEmail): Promise<PartnerEmail>;
  updatePartnerEmail(id: string, email: Partial<InsertPartnerEmail>): Promise<PartnerEmail | undefined>;
  deletePartnerEmail(id: string): Promise<boolean>;
  setPartnerEmailPrimary(id: string, partnerId: string): Promise<boolean>;

  // Partner Phones (1:N)
  getPartnerPhones(partnerId: string): Promise<PartnerPhone[]>;
  createPartnerPhone(phone: InsertPartnerPhone): Promise<PartnerPhone>;
  updatePartnerPhone(id: string, phone: Partial<InsertPartnerPhone>): Promise<PartnerPhone | undefined>;
  deletePartnerPhone(id: string): Promise<boolean>;
  setPartnerPhonePrimary(id: string, partnerId: string): Promise<boolean>;

  // Contacts
  getContacts(userId: string, organizationId: string): Promise<Contact[]>;
  getContact(id: string, userId: string, organizationId: string): Promise<Contact | undefined>;
  getContactByEmail(email: string, userId: string, organizationId: string): Promise<Contact | undefined>;
  createContact(contact: InsertContact & { organizationId: string }): Promise<Contact>;
  updateContact(id: string, contact: Partial<InsertContact>, userId: string, organizationId: string): Promise<Contact | undefined>;
  deleteContact(id: string, userId: string, organizationId: string): Promise<boolean>;

  // Deals
  getDeals(userId: string, organizationId: string): Promise<Deal[]>;
  getDeal(id: string, userId: string, organizationId: string): Promise<Deal | undefined>;
  createDeal(deal: InsertDeal & { organizationId: string }): Promise<Deal>;
  updateDeal(id: string, deal: Partial<InsertDeal>, userId: string, organizationId: string): Promise<Deal | undefined>;
  deleteDeal(id: string, userId: string, organizationId: string): Promise<boolean>;

  // Calendar Events
  getCalendarEvents(userId: string): Promise<CalendarEvent[]>;
  getCalendarEvent(id: string, userId: string): Promise<CalendarEvent | undefined>;
  createCalendarEvent(event: InsertCalendarEvent): Promise<CalendarEvent>;
  updateCalendarEvent(id: string, event: Partial<InsertCalendarEvent>, userId: string): Promise<CalendarEvent | undefined>;
  deleteCalendarEvent(id: string, userId: string): Promise<boolean>;

  // Planning Windows
  getAllPlanningWindowsForUser(userId: string): Promise<(PlanningWindow & { project: Project | null })[]>;
  getPlanningWindows(projectId: string, userId: string): Promise<PlanningWindow[]>;
  getPlanningWindow(id: string, userId: string): Promise<PlanningWindow | undefined>;
  createPlanningWindow(window: InsertPlanningWindow): Promise<PlanningWindow>;
  updatePlanningWindow(id: string, window: Partial<InsertPlanningWindow>, userId: string): Promise<PlanningWindow | undefined>;
  deletePlanningWindow(id: string, userId: string): Promise<boolean>;

  // Time Entries
  getTimeEntries(userId: string): Promise<TimeEntry[]>;
  getTimeEntriesByTask(taskId: string, userId: string): Promise<TimeEntry[]>;
  getTimeEntry(id: string, userId: string): Promise<TimeEntry | undefined>;
  createTimeEntry(entry: InsertTimeEntry): Promise<TimeEntry>;
  updateTimeEntry(id: string, entry: Partial<InsertTimeEntry>, userId: string): Promise<TimeEntry | undefined>;
  deleteTimeEntry(id: string, userId: string): Promise<boolean>;
  stopTimeEntry(id: string, userId: string): Promise<TimeEntry | undefined>;
  getRunningTimeEntry(userId: string): Promise<TimeEntry | undefined>;
  
  // Time Normalization Configs
  getTimeNormalizationConfigs(userId: string): Promise<TimeNormalizationConfig[]>;
  getTimeNormalizationConfig(id: string, userId: string): Promise<TimeNormalizationConfig | undefined>;
  createTimeNormalizationConfig(config: InsertTimeNormalizationConfig): Promise<TimeNormalizationConfig>;
  updateTimeNormalizationConfig(id: string, config: Partial<InsertTimeNormalizationConfig>, userId: string): Promise<TimeNormalizationConfig | undefined>;
  deleteTimeNormalizationConfig(id: string, userId: string): Promise<boolean>;
  getDefaultTimeNormalizationConfig(userId: string): Promise<TimeNormalizationConfig | undefined>;
  
  // Sales Orders
  getSalesOrders(userId: string): Promise<SalesOrder[]>;
  getSalesOrder(id: string, userId: string): Promise<SalesOrder | undefined>;
  createSalesOrder(order: InsertSalesOrder): Promise<SalesOrder>;
  updateSalesOrder(id: string, order: Partial<InsertSalesOrder>, userId: string): Promise<SalesOrder | undefined>;
  deleteSalesOrder(id: string, userId: string): Promise<boolean>;
  
  // Sales Order Items
  getSalesOrderItems(salesOrderId: string, userId: string): Promise<SalesOrderItem[]>;
  getSalesOrderItem(id: string, userId: string): Promise<SalesOrderItem | undefined>;
  createSalesOrderItem(item: InsertSalesOrderItem): Promise<SalesOrderItem>;
  updateSalesOrderItem(id: string, item: Partial<InsertSalesOrderItem>, userId: string): Promise<SalesOrderItem | undefined>;
  deleteSalesOrderItem(id: string, userId: string): Promise<boolean>;
  getAllRunningTimeEntries(userId: string): Promise<TimeEntry[]>;
  
  // Quotes (Offerte/Preventivi)
  getQuotes(userId: string, organizationId: string): Promise<Quote[]>;
  getQuote(id: string, userId: string, organizationId: string): Promise<Quote | undefined>;
  createQuote(quote: InsertQuote): Promise<Quote>;
  updateQuote(id: string, quote: Partial<InsertQuote>, userId: string, organizationId: string): Promise<Quote | undefined>;
  deleteQuote(id: string, userId: string, organizationId: string): Promise<boolean>;
  deleteQuotes(ids: string[], userId: string, organizationId: string): Promise<number>;
  convertQuoteToSalesOrder(quoteId: string, userId: string, organizationId: string): Promise<SalesOrder | undefined>;
  
  // Quote Items (Righe offerta)
  getQuoteItems(quoteId: string, userId: string, organizationId: string): Promise<QuoteItem[]>;
  getQuoteItem(id: string, userId: string, organizationId: string): Promise<QuoteItem | undefined>;
  createQuoteItem(item: InsertQuoteItem): Promise<QuoteItem>;
  updateQuoteItem(id: string, item: Partial<InsertQuoteItem>, userId: string, organizationId: string): Promise<QuoteItem | undefined>;
  deleteQuoteItem(id: string, userId: string, organizationId: string): Promise<boolean>;

  // Timesheets
  getTimesheets(userId: string): Promise<Timesheet[]>;
  getTimesheet(id: string, userId: string): Promise<Timesheet | undefined>;
  createTimesheet(timesheet: InsertTimesheet): Promise<Timesheet>;
  updateTimesheet(id: string, timesheet: Partial<InsertTimesheet>, userId: string): Promise<Timesheet | undefined>;
  deleteTimesheet(id: string, userId: string): Promise<boolean>;

  // Messages
  getMessages(userId: string): Promise<Message[]>;
  getMessageThreads(userId: string, limit?: number, offset?: number): Promise<any[]>;
  getMessage(id: string, userId: string): Promise<Message | undefined>;
  getMessageByMessageId(messageId: string, userId: string): Promise<Message | undefined>;
  messageExistsByMessageId(messageId: string, userId: string): Promise<boolean>;
  createMessage(message: InsertMessage): Promise<Message>;
  updateMessage(id: string, message: Partial<InsertMessage>, userId: string): Promise<Message | undefined>;
  deleteMessage(id: string, userId: string): Promise<boolean>;
  getUnreadMessages(userId: string): Promise<Message[]>;
  markMessageAsRead(id: string, userId: string): Promise<Message | undefined>;
  backfillThreadIds(userId: string): Promise<{updated: number, errors: number, total: number}>;

  // Proposals
  getProposals(userId: string, organizationId: string): Promise<Proposal[]>;
  getProposal(id: string, userId: string, organizationId: string): Promise<Proposal | undefined>;
  getProposalsByMessage(messageId: string, userId: string): Promise<Proposal[]>;
  createProposal(proposal: InsertProposal): Promise<Proposal>;
  updateProposal(id: string, proposal: Partial<InsertProposal>, userId: string, organizationId: string): Promise<Proposal | undefined>;
  deleteProposal(id: string, userId: string, organizationId: string): Promise<boolean>;

  // Email Feedbacks
  createEmailFeedback(feedback: InsertEmailFeedback): Promise<EmailFeedback>;
  getEmailFeedbacks(userId: string, organizationId: string): Promise<EmailFeedback[]>;
  getFeedbacksByMessage(messageId: string): Promise<EmailFeedback[]>;

  // Custom Feedback Reasons
  createCustomFeedbackReason(reason: InsertCustomFeedbackReason): Promise<CustomFeedbackReason>;
  getCustomFeedbackReasons(userId: string, organizationId: string): Promise<CustomFeedbackReason[]>;
  findOrCreateCustomFeedbackReason(userId: string, organizationId: string, reasonText: string): Promise<CustomFeedbackReason>;
  incrementCustomFeedbackReasonUsage(id: string): Promise<CustomFeedbackReason | undefined>;

  // Comments
  getComments(userId: string): Promise<Comment[]>;
  getCommentsByProject(projectId: string, userId: string): Promise<Comment[]>;
  getCommentsByTask(taskId: string, userId: string): Promise<Comment[]>;
  getCommentsByMessage(messageId: string, userId: string): Promise<Comment[]>;
  getComment(id: string, userId: string): Promise<Comment | undefined>;
  createComment(comment: InsertComment): Promise<Comment>;
  updateComment(id: string, comment: Partial<InsertComment>, userId: string): Promise<Comment | undefined>;
  deleteComment(id: string, userId: string): Promise<boolean>;

  // Email Configs
  getEmailConfigs(userId: string): Promise<EmailConfig[]>;
  getEmailConfig(id: string, userId: string): Promise<EmailConfig | undefined>;
  getActiveEmailConfig(userId: string): Promise<EmailConfig | undefined>;
  createEmailConfig(config: InsertEmailConfig): Promise<EmailConfig>;
  updateEmailConfig(id: string, config: Partial<InsertEmailConfig>, userId: string): Promise<EmailConfig | undefined>;
  deleteEmailConfig(id: string, userId: string): Promise<boolean>;
  deactivateAllEmailConfigs(userId: string): Promise<void>;
  
  // Rate Agreements
  getRateAgreements(userId: string): Promise<RateAgreement[]>;
  getRateAgreement(id: string, userId: string): Promise<RateAgreement | undefined>;
  createRateAgreement(agreement: InsertRateAgreement): Promise<RateAgreement>;
  updateRateAgreement(id: string, agreement: Partial<InsertRateAgreement>, userId: string): Promise<RateAgreement | undefined>;
  deleteRateAgreement(id: string, userId: string): Promise<boolean>;
  getActiveRateAgreements(userId: string): Promise<RateAgreement[]>;
  resolveRateForContext(userId: string, context: { partnerId?: string; projectId?: string; taskId?: string; taskType?: string; humanResourceId?: string }): Promise<RateAgreement | undefined>;
  createSalesOrderFromTimesheet(plan: TimesheetOrderPlan, owner: { userId: string; organizationId: string }): Promise<{ order: SalesOrder; items: SalesOrderItem[] }>;

  // Human Resources
  getHumanResources(userId: string): Promise<HumanResource[]>;
  getHumanResource(id: string, userId: string): Promise<HumanResource | undefined>;
  createHumanResource(resource: InsertHumanResource): Promise<HumanResource>;
  updateHumanResource(id: string, resource: Partial<InsertHumanResource>, userId: string): Promise<HumanResource | undefined>;
  deleteHumanResource(id: string, userId: string): Promise<boolean>;
  getHumanResourceByLinkedUser(userId: string, linkedUserId: string): Promise<HumanResource | undefined>;

  // Skill Catalog
  getSkillCatalog(organizationId: string): Promise<SkillCatalog[]>;
  createSkillCatalogEntry(entry: InsertSkillCatalog): Promise<SkillCatalog>;
  updateSkillCatalogEntry(id: string, data: Partial<InsertSkillCatalog>): Promise<SkillCatalog | undefined>;
  deleteSkillCatalogEntry(id: string): Promise<boolean>;

  // Resource Skills
  getResourceSkills(humanResourceId: string): Promise<ResourceSkill[]>;
  createResourceSkill(skill: InsertResourceSkill): Promise<ResourceSkill>;
  deleteResourceSkill(id: string): Promise<boolean>;

  // Task Required Skills
  getTaskRequiredSkills(taskId: string): Promise<TaskRequiredSkill[]>;
  createTaskRequiredSkill(skill: InsertTaskRequiredSkill): Promise<TaskRequiredSkill>;
  deleteTaskRequiredSkill(id: string): Promise<boolean>;
  getTaskRequiredSkillsByOrganization(organizationId: string): Promise<TaskRequiredSkill[]>;

  // Resource Skill Assessments (new skill engine)
  getResourceAssessments(resourceId: string): Promise<ResourceSkillAssessment[]>;
  upsertResourceAssessment(data: InsertResourceSkillAssessment): Promise<ResourceSkillAssessment>;
  deleteResourceAssessment(resourceId: string, skillId: string): Promise<boolean>;

  // Project Skill Requirements (new skill engine)
  getProjectSkillRequirements(projectId: string): Promise<ProjectSkillRequirement[]>;
  upsertProjectSkillRequirement(data: InsertProjectSkillRequirement): Promise<ProjectSkillRequirement>;
  deleteProjectSkillRequirement(projectId: string, skillId: string): Promise<boolean>;

  // Task Skill Requirements v2 (new skill engine)
  getTaskSkillRequirementsV2(taskId: string): Promise<TaskSkillRequirement[]>;
  upsertTaskSkillRequirement(data: InsertTaskSkillRequirement): Promise<TaskSkillRequirement>;
  deleteTaskSkillRequirementV2(taskId: string, skillId: string): Promise<boolean>;

  // Resource Availability
  getResourceAvailability(humanResourceId: string): Promise<ResourceAvailability[]>;
  createResourceAvailability(availability: InsertResourceAvailability): Promise<ResourceAvailability>;
  updateResourceAvailability(id: string, data: Partial<InsertResourceAvailability>): Promise<ResourceAvailability | undefined>;
  deleteResourceAvailability(id: string): Promise<boolean>;

  // SAP Systems
  getSapSystems(userId: string): Promise<SapSystem[]>;
  getSapSystemsByPartner(partnerId: string, userId: string): Promise<SapSystem[]>;
  getSapSystem(id: string, userId: string): Promise<SapSystem | undefined>;
  createSapSystem(system: InsertSapSystem): Promise<SapSystem>;
  updateSapSystem(id: string, system: Partial<InsertSapSystem>, userId: string): Promise<SapSystem | undefined>;
  deleteSapSystem(id: string, userId: string): Promise<boolean>;

  // SAP System Credentials
  getSapSystemCredentials(sapSystemId: string, userId: string): Promise<SapSystemCredentials[]>;
  getSapSystemCredential(id: string, userId: string): Promise<SapSystemCredentials | undefined>;
  createSapSystemCredential(credential: InsertSapSystemCredentials): Promise<SapSystemCredentials>;
  updateSapSystemCredential(id: string, credential: Partial<InsertSapSystemCredentials>, userId: string): Promise<SapSystemCredentials | undefined>;
  deleteSapSystemCredential(id: string, userId: string): Promise<boolean>;
  getActiveSapSystemCredentials(sapSystemId: string, userId: string): Promise<SapSystemCredentials[]>;

  // VPN Connections
  getVpnConnections(userId: string): Promise<VpnConnection[]>;
  getVpnConnectionsByPartner(partnerId: string, userId: string): Promise<VpnConnection[]>;
  getVpnConnection(id: string, userId: string): Promise<VpnConnection | undefined>;
  createVpnConnection(connection: InsertVpnConnection, userId: string): Promise<VpnConnection>;
  updateVpnConnection(id: string, connection: Partial<InsertVpnConnection>, userId: string): Promise<VpnConnection | undefined>;
  deleteVpnConnection(id: string, userId: string): Promise<boolean>;

  // VPN Credentials
  getVpnCredentials(vpnConnectionId: string, userId: string): Promise<VpnCredentials[]>;
  getVpnCredential(id: string, userId: string): Promise<VpnCredentials | undefined>;
  createVpnCredential(credential: InsertVpnCredentials): Promise<VpnCredentials>;
  updateVpnCredential(id: string, credential: Partial<InsertVpnCredentials>, userId: string): Promise<VpnCredentials | undefined>;
  deleteVpnCredential(id: string, userId: string): Promise<boolean>;
  getActiveVpnCredentials(vpnConnectionId: string, userId: string): Promise<VpnCredentials[]>;

  // System Credentials (unified SAP + VPN)
  getSystemCredentials(userId: string): Promise<SystemCredentials[]>;
  getSystemCredential(id: string, userId: string): Promise<SystemCredentials | undefined>;
  getSystemCredentialsBySystem(systemId: string, systemType: "sap" | "vpn", userId: string): Promise<SystemCredentials[]>;
  createSystemCredential(credential: InsertSystemCredentials): Promise<SystemCredentials>;
  updateSystemCredential(id: string, credential: Partial<InsertSystemCredentials>, userId: string): Promise<SystemCredentials | undefined>;
  deleteSystemCredential(id: string, userId: string): Promise<boolean>;

  // Transport Requests
  getTransportRequests(userId: string): Promise<TransportRequest[]>;
  getTransportRequestsBySapSystem(sapSystemId: string, userId: string): Promise<TransportRequest[]>;
  getTransportRequestsByProject(projectId: string, userId: string): Promise<TransportRequest[]>;
  getTransportRequest(id: string, userId: string): Promise<TransportRequest | undefined>;
  createTransportRequest(request: InsertTransportRequest): Promise<TransportRequest>;
  updateTransportRequest(id: string, request: Partial<InsertTransportRequest>, userId: string): Promise<TransportRequest | undefined>;
  deleteTransportRequest(id: string, userId: string): Promise<boolean>;
  getTransportRequestByNumber(requestNumber: string, userId: string): Promise<TransportRequest | undefined>;

  // Intervention Documents
  getInterventionDocuments(userId: string): Promise<InterventionDocument[]>;
  getInterventionDocumentsByProject(projectId: string, userId: string): Promise<InterventionDocument[]>;
  getInterventionDocumentsByTransportRequest(transportRequestId: string, userId: string): Promise<InterventionDocument[]>;
  getInterventionDocument(id: string, userId: string): Promise<InterventionDocument | undefined>;
  createInterventionDocument(document: InsertInterventionDocument): Promise<InterventionDocument>;
  updateInterventionDocument(id: string, document: Partial<InsertInterventionDocument>, userId: string): Promise<InterventionDocument | undefined>;
  deleteInterventionDocument(id: string, userId: string): Promise<boolean>;
  getInterventionDocumentsByStatus(status: string, userId: string): Promise<InterventionDocument[]>;

  // VPN Software (Master Data)
  getVpnSoftware(): Promise<VpnSoftware[]>;
  getVpnSoftwareById(id: string): Promise<VpnSoftware | undefined>;
  createVpnSoftware(software: InsertVpnSoftware): Promise<VpnSoftware>;
  updateVpnSoftware(id: string, software: Partial<InsertVpnSoftware>): Promise<VpnSoftware | undefined>;
  deleteVpnSoftware(id: string): Promise<boolean>;

  // VPN Systems
  getVpnSystems(userId: string): Promise<VpnSystems[]>;
  getVpnSystemsByPartner(partnerId: string, userId: string): Promise<VpnSystems[]>;
  getVpnSystem(id: string, userId: string): Promise<VpnSystems | undefined>;
  createVpnSystem(system: InsertVpnSystems): Promise<VpnSystems>;
  updateVpnSystem(id: string, system: Partial<InsertVpnSystems>, userId: string): Promise<VpnSystems | undefined>;
  deleteVpnSystem(id: string, userId: string): Promise<boolean>;

  // Discovery VPN Software - Pre-caricamento risultati discovery
  getDiscoveredVpnSoftware(userId: string): Promise<DiscoveredVpnSoftware[]>;
  getDiscoveredVpnSoftwareById(id: string, userId: string): Promise<DiscoveredVpnSoftware | undefined>;
  createDiscoveredVpnSoftware(software: InsertDiscoveredVpnSoftware): Promise<DiscoveredVpnSoftware>;
  updateDiscoveredVpnSoftware(id: string, software: Partial<InsertDiscoveredVpnSoftware>, userId: string): Promise<DiscoveredVpnSoftware | undefined>;
  deleteDiscoveredVpnSoftware(id: string, userId: string): Promise<boolean>;
  clearDiscoveredVpnSoftware(userId: string): Promise<boolean>; // Per rifare discovery completo

  // Discovery VPN Configurations - Configurazioni trovate per ogni software
  getDiscoveredVpnConfigurations(userId: string): Promise<DiscoveredVpnConfiguration[]>;
  getDiscoveredVpnConfigurationsBySoftware(discoveredSoftwareId: string, userId: string): Promise<DiscoveredVpnConfiguration[]>;
  getDiscoveredVpnConfigurationById(id: string, userId: string): Promise<DiscoveredVpnConfiguration | undefined>;
  createDiscoveredVpnConfiguration(config: InsertDiscoveredVpnConfiguration): Promise<DiscoveredVpnConfiguration>;
  updateDiscoveredVpnConfiguration(id: string, config: Partial<InsertDiscoveredVpnConfiguration>, userId: string): Promise<DiscoveredVpnConfiguration | undefined>;
  deleteDiscoveredVpnConfiguration(id: string, userId: string): Promise<boolean>;

  // Email Verification Tokens
  createEmailVerificationToken(userId: string, email: string, token: string): Promise<EmailVerificationToken>;
  getEmailVerificationToken(token: string): Promise<EmailVerificationToken | undefined>;
  verifyEmailToken(token: string): Promise<boolean>;
  deleteExpiredEmailTokens(): Promise<boolean>;

  // Message Links
  getLinkedMessages(tableName: string, recordId: string, organizationId: string): Promise<MessageLink[]>;
  getMessageLinks(messageId: string): Promise<MessageLink[]>;
  createMessageLink(link: InsertMessageLink): Promise<MessageLink>;
  updateMessageLink(id: string, updates: Partial<InsertMessageLink>, userId: string): Promise<MessageLink | undefined>;
  deleteMessageLink(id: string, userId: string): Promise<boolean>;

  // Email Training Selections
  // ✅ MODULAR: Now returns array of individual selections  
  getEmailTrainingSelection(messageId: string, userId: string): Promise<EmailTrainingSelection[]>;
  getEmailTrainingSelections(userId: string): Promise<EmailTrainingSelection[]>;
  createEmailTrainingSelection(selection: InsertEmailTrainingSelection): Promise<EmailTrainingSelection>;
  deleteEmailTrainingSelection(messageId: string, userId: string): Promise<boolean>;
  deleteEmailTrainingSelectionById(selectionId: string): Promise<boolean>;

  // Organization Domains
  getOrganizationDomains(organizationId: string): Promise<OrganizationDomain[]>;
  getOrganizationDomain(id: string): Promise<OrganizationDomain | undefined>;
  createOrganizationDomain(domain: InsertOrganizationDomain, auditContext?: { userId: string; userAgent?: string; ipAddress?: string }): Promise<OrganizationDomain>;
  updateOrganizationDomain(id: string, domain: Partial<InsertOrganizationDomain>, auditContext?: { userId: string; userAgent?: string; ipAddress?: string }): Promise<OrganizationDomain | undefined>;
  deleteOrganizationDomain(id: string): Promise<boolean>;
  deleteOrganizationDomains(ids: string[]): Promise<number>;

  // Email Configurations Extended
  getEmailConfigsByOrganization(organizationId: string): Promise<EmailConfig[]>;

  // Password Reset Methods
  setResetToken(userId: string, token: string, expiry: Date): Promise<void>;
  getUserByResetToken(token: string): Promise<User | undefined>;
  clearResetToken(userId: string): Promise<void>;

  // SAP Transport Requests
  createSapTransportRequest(request: InsertSapTransportRequest): Promise<SapTransportRequest>;
  createSapTransportTask(task: InsertSapTransportTask): Promise<SapTransportTask>;
  createSapTransportObject(object: InsertSapTransportObject): Promise<SapTransportObject>;
  createSapObjectContent(content: InsertSapObjectContent): Promise<SapObjectContent>;
  getSapTransportRequests(userId: string): Promise<SapTransportRequest[]>;
  getSapTransportRequest(id: string, userId: string): Promise<SapTransportRequest | undefined>;
  getSapTransportTasks(requestId: string, userId: string): Promise<SapTransportTask[]>;
  getSapTransportObjects(requestId: string, userId: string): Promise<SapTransportObject[]>;
  deleteSapTransportRequest(id: string, userId: string): Promise<boolean>;

  // Custom Entities (Metadata System)
  getCustomEntities(organizationId: string): Promise<CustomEntity[]>;
  getCustomEntity(id: string, organizationId: string): Promise<CustomEntity | undefined>;
  getCustomEntityBySlug(slug: string, organizationId: string): Promise<CustomEntity | undefined>;
  createCustomEntity(entity: InsertCustomEntity): Promise<CustomEntity>;
  updateCustomEntity(id: string, entity: Partial<InsertCustomEntity>, organizationId: string): Promise<CustomEntity | undefined>;
  deleteCustomEntity(id: string, organizationId: string): Promise<boolean>;
  
  // Custom Fields (Metadata System)
  getCustomFields(entityId: string, organizationId: string): Promise<CustomField[]>;
  getCustomField(id: string, organizationId: string): Promise<CustomField | undefined>;
  createCustomField(field: InsertCustomField): Promise<CustomField>;
  updateCustomField(id: string, field: Partial<InsertCustomField>, organizationId: string): Promise<CustomField | undefined>;
  deleteCustomField(id: string, organizationId: string): Promise<boolean>;
  
  // Entity Custom Values (Store custom field values for core entities)
  getEntityCustomValues(entityKey: string, recordId: string, organizationId: string): Promise<EntityCustomValue[]>;
  setEntityCustomValue(value: InsertEntityCustomValue): Promise<EntityCustomValue>;
  deleteEntityCustomValues(entityKey: string, recordId: string, organizationId: string): Promise<boolean>;

  // Entity Field Metadata (Dynamic Table Configuration)
  getEntityFieldMetadata(entity: string): Promise<EntityFieldMetadata[]>;
  upsertEntityFieldMetadata(metadata: InsertEntityFieldMetadata): Promise<EntityFieldMetadata>;
  deleteEntityFieldMetadata(entity: string, fieldKey: string): Promise<boolean>;

  // Calendars (hierarchical structure)
  getCalendars(userId: string, organizationId: string): Promise<Calendar[]>;
  getCalendar(id: string, userId: string, organizationId: string): Promise<Calendar | undefined>;
  getCalendarsByPartner(partnerId: string, organizationId: string): Promise<Calendar[]>;
  getChildCalendars(parentId: string, organizationId: string): Promise<Calendar[]>;
  createCalendar(calendar: InsertCalendar & { organizationId: string }): Promise<Calendar>;
  updateCalendar(id: string, calendar: Partial<InsertCalendar>, userId: string, organizationId: string): Promise<Calendar | undefined>;
  deleteCalendar(id: string, userId: string, organizationId: string): Promise<boolean>;

  // AI Learning Patterns
  getAiLearningPatterns(organizationId: string, patternType?: string): Promise<AiLearningPattern[]>;
  getAiLearningPattern(id: string, organizationId: string): Promise<AiLearningPattern | undefined>;
  createAiLearningPattern(pattern: InsertAiLearningPattern & { organizationId: string }): Promise<AiLearningPattern>;
  updateAiLearningPattern(id: string, pattern: Partial<InsertAiLearningPattern>, organizationId: string): Promise<AiLearningPattern | undefined>;
  incrementPatternUsage(id: string, accepted: boolean): Promise<AiLearningPattern | undefined>;
  deleteAiLearningPattern(id: string, organizationId: string): Promise<boolean>;

  // DevOps Field Mappings
  getDevopsFieldMappings(organizationId: string): Promise<DevopsFieldMapping[]>;
  getDevopsFieldMapping(id: string, organizationId: string): Promise<DevopsFieldMapping | undefined>;
  findDevopsFieldMapping(organizationId: string, devopsField: string, devopsValue: string): Promise<DevopsFieldMapping | undefined>;
  createDevopsFieldMapping(mapping: InsertDevopsFieldMapping & { organizationId: string }): Promise<DevopsFieldMapping>;
  updateDevopsFieldMapping(id: string, mapping: Partial<InsertDevopsFieldMapping>, organizationId: string): Promise<DevopsFieldMapping | undefined>;
  incrementMappingUsage(id: string): Promise<DevopsFieldMapping | undefined>;
  deleteDevopsFieldMapping(id: string, organizationId: string): Promise<boolean>;

  // Chat System
  // Chat Rooms
  getChatRooms(userId: string, organizationId: string): Promise<ChatRoom[]>;
  getChatRoom(id: string, userId: string): Promise<ChatRoom | undefined>;
  createChatRoom(room: InsertChatRoom): Promise<ChatRoom>;
  updateChatRoom(id: string, room: Partial<InsertChatRoom>): Promise<ChatRoom | undefined>;
  deleteChatRoom(id: string): Promise<boolean>;
  findOrCreateDirectRoom(userId: string, targetUserId: string | null, targetContactId: string | null, organizationId: string): Promise<ChatRoom>;
  
  // Chat Messages
  getChatMessages(roomId: string, userId: string, limit?: number, offset?: number): Promise<ChatMessage[]>;
  getChatMessage(id: string, userId: string): Promise<ChatMessage | undefined>;
  createChatMessage(message: InsertChatMessage): Promise<ChatMessage>;
  markMessagesAsRead(roomId: string, userId: string): Promise<boolean>;
  getUnreadMessageCount(userId: string, organizationId: string): Promise<number>;
  
  // Chat Participants
  getChatParticipants(roomId: string): Promise<ChatParticipant[]>;
  addChatParticipant(participant: InsertChatParticipant): Promise<ChatParticipant>;
  removeChatParticipant(roomId: string, userId: string | null, contactId: string | null): Promise<boolean>;
  isUserInRoom(roomId: string, userId: string): Promise<boolean>;
  updateParticipantLastRead(roomId: string, userId: string): Promise<boolean>;
  
  // Chat Room Entities
  getChatRoomEntities(roomId: string): Promise<ChatRoomEntity[]>;
  linkChatRoomEntity(link: InsertChatRoomEntity): Promise<ChatRoomEntity>;
  unlinkChatRoomEntity(roomId: string, entityType: string, entityId: string): Promise<boolean>;
  getChatRoomsByEntity(entityType: string, entityId: string, userId: string): Promise<ChatRoom[]>;

  // Test Executions
  getTestExecutions(userId: string, organizationId: string): Promise<TestExecution[]>;
  getTestExecutionsByProject(projectId: string, userId: string, organizationId: string): Promise<TestExecution[]>;
  getTestExecution(id: string, userId: string, organizationId: string): Promise<TestExecution | undefined>;
  createTestExecution(execution: InsertTestExecution): Promise<TestExecution>;
  updateTestExecution(id: string, execution: Partial<InsertTestExecution>, userId: string, organizationId: string): Promise<TestExecution | undefined>;
  deleteTestExecution(id: string, userId: string, organizationId: string): Promise<boolean>;
  deleteTestExecutions(ids: string[], userId: string, organizationId: string): Promise<number>;

  // Token personali API
  createApiToken(input: { userId: string; organizationId: string | null; name: string; tokenHash: string; prefix: string; expiresAt: Date }): Promise<ApiTokenRow>;
  listApiTokens(userId: string): Promise<ApiTokenRow[]>;
  revokeApiToken(userId: string, id: number): Promise<boolean>;
  findActiveApiTokenByHash(hash: string, now: Date): Promise<ApiTokenRow | undefined>;
  touchApiTokenLastUsed(id: number, now: Date): Promise<void>;
  getApiTokenOfUser(userId: string, id: number): Promise<ApiTokenRow | undefined>;
  recordApiTokenWrite(entry: InsertApiTokenWriteAudit): Promise<void>;
  listApiTokenWrites(tokenId: number, opts: { limit: number; beforeId?: number }): Promise<ApiTokenWriteAuditRow[]>;

  sessionStore: session.Store;
}

export class DatabaseStorage implements IStorage {
  sessionStore: session.Store;

  // Token personali API
  async createApiToken(input: { userId: string; organizationId: string | null; name: string; tokenHash: string; prefix: string; expiresAt: Date }): Promise<ApiTokenRow> {
    const [row] = await db.insert(apiTokens).values(input).returning();
    return row;
  }

  async listApiTokens(userId: string): Promise<ApiTokenRow[]> {
    return db.select().from(apiTokens)
      .where(and(eq(apiTokens.userId, userId), isNull(apiTokens.revokedAt)))
      .orderBy(desc(apiTokens.createdAt), desc(apiTokens.id));
  }

  async revokeApiToken(userId: string, id: number): Promise<boolean> {
    const rows = await db.update(apiTokens)
      .set({ revokedAt: new Date() })
      .where(and(eq(apiTokens.id, id), eq(apiTokens.userId, userId), isNull(apiTokens.revokedAt)))
      .returning({ id: apiTokens.id });
    return rows.length > 0;
  }

  async findActiveApiTokenByHash(hash: string, now: Date): Promise<ApiTokenRow | undefined> {
    const [row] = await db.select().from(apiTokens)
      .where(and(eq(apiTokens.tokenHash, hash), isNull(apiTokens.revokedAt), gt(apiTokens.expiresAt, now)))
      .limit(1);
    return row;
  }

  async touchApiTokenLastUsed(id: number, now: Date): Promise<void> {
    await db.update(apiTokens).set({ lastUsedAt: now }).where(eq(apiTokens.id, id));
  }

  /** Token dell'utente, anche revocato o scaduto (serve a consultarne l'audit). */
  async getApiTokenOfUser(userId: string, id: number): Promise<ApiTokenRow | undefined> {
    const [row] = await db.select().from(apiTokens)
      .where(and(eq(apiTokens.id, id), eq(apiTokens.userId, userId)))
      .limit(1);
    return row;
  }

  async recordApiTokenWrite(entry: InsertApiTokenWriteAudit): Promise<void> {
    await db.insert(apiTokenWriteAudit).values(entry);
  }

  /** Scritture del token, dalla più recente; `beforeId` per la pagina successiva. */
  async listApiTokenWrites(tokenId: number, opts: { limit: number; beforeId?: number }): Promise<ApiTokenWriteAuditRow[]> {
    const where = opts.beforeId
      ? and(eq(apiTokenWriteAudit.tokenId, tokenId), lt(apiTokenWriteAudit.id, opts.beforeId))
      : eq(apiTokenWriteAudit.tokenId, tokenId);
    return db.select().from(apiTokenWriteAudit).where(where).orderBy(desc(apiTokenWriteAudit.id)).limit(opts.limit);
  }

  constructor() {
    // Use PostgreSQL session store for persistent sessions across server restarts
    this.sessionStore = new PostgresSessionStore({
      pool: pool, // PostgreSQL connection pool
      tableName: 'session', // Table name for sessions
      createTableIfMissing: false, // Table already exists
    });
    
    console.log("[SESSION] Using PostgreSQL session store for persistent sessions");
  }

  // Check if user data is already cached
  isUserDataCached(userId: string): boolean {
    const userCached = this.userCache.has(userId);
    const orgCached = this.orgCache.has(userId);
    return userCached && orgCached;
  }

  // Preload ALL user data at login for instant cache performance
  async preloadUserData(userId: string): Promise<void> {
    try {
      // 1. Preload user data (if not already cached)
      await this.getUser(userId);
      
      // 2. Preload ALL organizations for this user
      const organizations = await this.getOrganizations(userId);
      
      // 3. Preload ALL projects, partners, tasks for ALL organizations in parallel
      const preloadPromises = organizations.map(async (org) => {
        try {
          await Promise.all([
            this.getProjects(userId, org.id),
            this.getPartners(userId, org.id),
            this.getTasks(userId, org.id)
          ]);
        } catch (orgError) {
          // Ignore individual org errors
        }
      });
      
      await Promise.all(preloadPromises);
      
    } catch (error) {
      // Ignore preload errors - non-critical
    }
  }

  // Users with in-memory cache for performance
  private userCache = new Map<string, { user: User | undefined; timestamp: number }>();
  private USER_CACHE_TTL = 60 * 1000; // 1 minute cache

  async getUser(id: string): Promise<User | undefined> {
    // Check cache first
    const cached = this.userCache.get(id);
    if (cached && (Date.now() - cached.timestamp) < this.USER_CACHE_TTL) {
      return cached.user;
    }

    // Cache miss - query database
    const [user] = await db.select().from(users).where(eq(users.id, id));
    const result = user || undefined;
    
    // Cache the result
    this.userCache.set(id, { user: result, timestamp: Date.now() });
    
    return result;
  }

  async getUserByUsername(username: string): Promise<User | undefined> {
    const [user] = await db.select().from(users).where(eq(users.username, username));
    return user || undefined;
  }

  async getUsers(): Promise<User[]> {
    return await db.select().from(users).orderBy(asc(users.firstName));
  }

  async getUserByEmail(email: string): Promise<User | undefined> {
    const [user] = await db.select().from(users).where(sql`LOWER(${users.email}) = LOWER(${email.trim()})`);
    return user || undefined;
  }

  async getUserByProvider(provider: string, externalId: string): Promise<User | undefined> {
    const [user] = await db.select().from(users).where(
      and(
        eq(users.provider, provider as any),
        eq(users.externalId, externalId)
      )
    );
    return user || undefined;
  }

  async linkOAuthProvider(userId: string, provider: string, externalId: string, profileImageUrl?: string): Promise<User> {
    const updateData: any = {
      provider: provider as any,
      externalId,
      isEmailVerified: true
    };
    
    if (profileImageUrl) {
      updateData.profileImageUrl = profileImageUrl;
    }

    const [user] = await db
      .update(users)
      .set(updateData)
      .where(eq(users.id, userId))
      .returning();
    
    return user;
  }

  async createUser(insertUser: InsertUser): Promise<User> {
    const [user] = await db
      .insert(users)
      .values(insertUser)
      .returning();
    
    // Create default "Personal" organization for new user
    const [personalOrg] = await db
      .insert(organizations)
      .values({
        name: "Personal",
        isActive: true,
        theme: "blue"
      })
      .returning();
    
    // Add user as admin of their personal organization
    await db
      .insert(userOrganizations)
      .values({
        userId: user.id,
        organizationId: personalOrg.id,
        role: "admin"
      });
    
    return user;
  }

  async updateUser(id: string, userData: Partial<InsertUser>): Promise<User | undefined> {
    const [updatedUser] = await db
      .update(users)
      .set(userData)
      .where(eq(users.id, id))
      .returning();
    return updatedUser || undefined;
  }

  // Password Reset Methods Implementation
  async setResetToken(userId: string, token: string, expiry: Date): Promise<void> {
    await db.update(users)
      .set({ 
        resetToken: token, 
        resetTokenExpiry: expiry 
      })
      .where(eq(users.id, userId));
  }

  async getUserByResetToken(token: string): Promise<User | undefined> {
    // Hash the provided token to compare with stored hashed token
    const crypto = await import('crypto');
    const hashedToken = crypto.createHash('sha256').update(token).digest('hex');
    
    const [user] = await db.select().from(users).where(
      and(
        eq(users.resetToken, hashedToken),
        sql`reset_token_expiry > NOW()`
      )
    );
    return user || undefined;
  }

  async clearResetToken(userId: string): Promise<void> {
    await db.update(users)
      .set({ 
        resetToken: null, 
        resetTokenExpiry: null 
      })
      .where(eq(users.id, userId));
  }

  // Organizations
  // Cache for organizations, projects, partners, and tasks
  private orgCache = new Map<string, { orgs: any[]; timestamp: number }>();
  private projectCache = new Map<string, { projects: any[]; timestamp: number }>();
  private partnerCache = new Map<string, { partners: any[]; timestamp: number }>();
  private taskCache = new Map<string, { tasks: any[]; timestamp: number }>();
  private ORG_CACHE_TTL = 5 * 60 * 1000; // 5 minutes cache for preloaded data
  private PROJECT_CACHE_TTL = 5 * 60 * 1000; // 5 minutes cache for preloaded data
  private PARTNER_CACHE_TTL = 5 * 60 * 1000; // 5 minutes cache for preloaded data
  private TASK_CACHE_TTL = 5 * 60 * 1000; // 5 minutes cache for preloaded data

  async getOrganizations(userId: string): Promise<any[]> {
    try {
      // Check cache first
      const cached = this.orgCache.get(userId);
      if (cached && (Date.now() - cached.timestamp) < this.ORG_CACHE_TTL) {
        return cached.orgs;
      }

      // Cache miss - query database
      const result = await db
        .select({
          id: organizations.id,
          name: organizations.name,
          isActive: organizations.isActive,
          theme: organizations.theme,
          partnerId: organizations.partnerId,
          userRole: userOrganizations.role,
          createdAt: organizations.createdAt,
          updatedAt: organizations.updatedAt,
        })
        .from(organizations)
        .innerJoin(userOrganizations, eq(organizations.id, userOrganizations.organizationId))
        .where(and(
          eq(userOrganizations.userId, userId),
          eq(userOrganizations.isActive, true)
        ))
        .orderBy(desc(organizations.updatedAt));
      
      // Cache the result
      this.orgCache.set(userId, { orgs: result, timestamp: Date.now() });
      
      return result;
    } catch (error) {
      console.error('Error fetching organizations:', error);
      // Return empty array on database errors to prevent frontend crashes
      return [];
    }
  }

  async getOrganization(id: string): Promise<Organization | undefined> {
    const [organization] = await db
      .select()
      .from(organizations)
      .where(eq(organizations.id, id));
    return organization || undefined;
  }

  async createOrganization(organization: InsertOrganization, auditContext?: { userId: string; userAgent?: string; ipAddress?: string }): Promise<Organization> {
    const [newOrganization] = await db
      .insert(organizations)
      .values(organization)
      .returning();
    
    // Log audit trail for organization creation
    if (auditContext) {
      await AuditService.logCreate(
        'organizations',
        newOrganization.id,
        newOrganization,
        {
          userId: auditContext.userId,
          organizationId: newOrganization.id,
          userAgent: auditContext.userAgent,
          ipAddress: auditContext.ipAddress,
        }
      );
    }
    
    return newOrganization;
  }

  async updateOrganization(id: string, organization: Partial<InsertOrganization>, auditContext?: { userId: string; userAgent?: string; ipAddress?: string }): Promise<Organization | undefined> {
    // Get old values for audit trail
    const oldOrganization = auditContext ? await this.getOrganization(id) : null;
    
    const [updatedOrganization] = await db
      .update(organizations)
      .set({ ...organization, updatedAt: new Date() })
      .where(eq(organizations.id, id))
      .returning();
    
    // Log audit trail for organization update
    if (auditContext && updatedOrganization && oldOrganization) {
      await AuditService.logUpdate(
        'organizations',
        updatedOrganization.id,
        oldOrganization,
        updatedOrganization,
        {
          userId: auditContext.userId,
          organizationId: updatedOrganization.id,
          userAgent: auditContext.userAgent,
          ipAddress: auditContext.ipAddress,
        }
      );
    }
    
    return updatedOrganization || undefined;
  }

  async deleteOrganization(id: string): Promise<boolean> {
    try {
      // 🚨 PROTECTION: Prevent deletion of Personal organizations
      const org = await db.select().from(organizations).where(eq(organizations.id, id)).limit(1);
      if (org.length > 0 && org[0].name === "Personal") {
        console.log("🚨 Blocked deletion of Personal organization:", id);
        return false;
      }

      // Delete all related data in the correct order
      
      // 1. Delete time entries
      await db
        .delete(timeEntries)
        .where(eq(timeEntries.organizationId, id));
      
      // 2. Delete tasks
      await db
        .delete(tasks)
        .where(eq(tasks.organizationId, id));
      
      // 3. Delete projects
      await db
        .delete(projects)
        .where(eq(projects.organizationId, id));
      
      // 4. Delete deals
      await db
        .delete(deals)
        .where(eq(deals.organizationId, id));
      
      // 5. Delete partners
      await db
        .delete(partners)
        .where(eq(partners.organizationId, id));
      
      // 6. Delete organization invitations
      await db
        .delete(organizationInvitations)
        .where(eq(organizationInvitations.organizationId, id));
      
      // 7. Delete user-organization relationships
      await db
        .delete(userOrganizations)
        .where(eq(userOrganizations.organizationId, id));
      
      // 8. Finally delete the organization
      const result = await db
        .delete(organizations)
        .where(eq(organizations.id, id));
      
      return (result.rowCount || 0) > 0;
    } catch (error) {
      console.error("Error deleting organization:", error);
      return false;
    }
  }

  // Business Scenarios
  async getAllBusinessScenarios(): Promise<BusinessScenario[]> {
    const scenarios = await db
      .select()
      .from(businessScenarios)
      .orderBy(desc(businessScenarios.createdAt));
    return scenarios;
  }

  async getBusinessScenariosByOrganization(organizationId: string): Promise<BusinessScenario[]> {
    const scenarios = await db
      .select()
      .from(businessScenarios)
      .where(eq(businessScenarios.organizationId, organizationId))
      .orderBy(desc(businessScenarios.createdAt));
    return scenarios;
  }

  async getBusinessScenariosBySourcePartner(sourcePartnerId: string): Promise<BusinessScenario[]> {
    const scenarios = await db
      .select()
      .from(businessScenarios)
      .where(eq(businessScenarios.sourcePartnerId, sourcePartnerId))
      .orderBy(desc(businessScenarios.createdAt));
    return scenarios;
  }

  async getBusinessScenario(id: string): Promise<BusinessScenario | undefined> {
    const [scenario] = await db
      .select()
      .from(businessScenarios)
      .where(eq(businessScenarios.id, id))
      .limit(1);
    return scenario;
  }

  async createBusinessScenario(scenario: InsertBusinessScenario): Promise<BusinessScenario> {
    const [newScenario] = await db
      .insert(businessScenarios)
      .values(scenario)
      .returning();
    return newScenario;
  }

  async updateBusinessScenario(id: string, scenario: Partial<InsertBusinessScenario>): Promise<BusinessScenario | undefined> {
    const [updatedScenario] = await db
      .update(businessScenarios)
      .set({ ...scenario, updatedAt: new Date() })
      .where(eq(businessScenarios.id, id))
      .returning();
    return updatedScenario || undefined;
  }

  async deleteBusinessScenario(id: string): Promise<boolean> {
    const result = await db
      .delete(businessScenarios)
      .where(eq(businessScenarios.id, id));
    return (result.rowCount || 0) > 0;
  }

  async deleteBusinessScenarios(ids: string[]): Promise<number> {
    if (ids.length === 0) return 0;
    const result = await db
      .delete(businessScenarios)
      .where(sql`${businessScenarios.id} = ANY(${ids})`);
    return result.rowCount || 0;
  }

  // User-Organization relationships
  async getUserOrganizations(userId: string): Promise<any[]> {
    const userOrgs = await db
      .select({
        id: organizations.id,
        name: organizations.name,
        userRole: userOrganizations.role,
        createdAt: userOrganizations.createdAt,
        logoUrl: organizations.logoUrl,
        partnerId: organizations.partnerId,
        theme: organizations.theme,
        isActive: organizations.isActive,
      })
      .from(userOrganizations)
      .leftJoin(organizations, eq(userOrganizations.organizationId, organizations.id))
      .where(and(
        eq(userOrganizations.userId, userId),
        eq(userOrganizations.isActive, true)
      ))
      .orderBy(desc(userOrganizations.createdAt));
    
    return userOrgs;
  }

  async addUserToOrganization(userOrganization: InsertUserOrganization): Promise<UserOrganization> {
    const [newUserOrganization] = await db
      .insert(userOrganizations)
      .values(userOrganization)
      .returning();
    return newUserOrganization;
  }

  async removeUserFromOrganization(userId: string, organizationId: string): Promise<boolean> {
    const result = await db
      .update(userOrganizations)
      .set({ isActive: false })
      .where(and(
        eq(userOrganizations.userId, userId),
        eq(userOrganizations.organizationId, organizationId)
      ));
    return (result.rowCount || 0) > 0;
  }

  // Organization Invitations
  async createInvitation(invitation: InsertOrganizationInvitation): Promise<OrganizationInvitation> {
    const [newInvitation] = await db
      .insert(organizationInvitations)
      .values(invitation)
      .returning();
    return newInvitation;
  }

  async getInvitationsByEmail(email: string): Promise<OrganizationInvitation[]> {
    return await db
      .select()
      .from(organizationInvitations)
      .where(and(
        eq(organizationInvitations.invitedEmail, email),
        eq(organizationInvitations.status, "pending")
      ))
      .orderBy(desc(organizationInvitations.createdAt));
  }

  async getInvitationByToken(token: string): Promise<OrganizationInvitation | undefined> {
    const [invitation] = await db
      .select()
      .from(organizationInvitations)
      .where(eq(organizationInvitations.token, token));
    return invitation || undefined;
  }

  async updateInvitationStatus(token: string, status: 'accepted' | 'declined'): Promise<OrganizationInvitation | undefined> {
    const updateData: any = { 
      status, 
      updatedAt: new Date() 
    };
    
    if (status === 'accepted') {
      updateData.acceptedAt = new Date();
    } else if (status === 'declined') {
      updateData.declinedAt = new Date();
    }

    const [updatedInvitation] = await db
      .update(organizationInvitations)
      .set(updateData)
      .where(eq(organizationInvitations.token, token))
      .returning();
    return updatedInvitation || undefined;
  }

  async getUserInvitations(email: string): Promise<any[]> {
    const invitations = await db
      .select({
        id: organizationInvitations.id,
        token: organizationInvitations.token,
        role: organizationInvitations.role,
        message: organizationInvitations.message,
        organizationName: organizations.name,
        createdAt: organizationInvitations.createdAt,
      })
      .from(organizationInvitations)
      .leftJoin(organizations, eq(organizationInvitations.organizationId, organizations.id))
      .where(and(
        eq(organizationInvitations.invitedEmail, email),
        eq(organizationInvitations.status, "pending")
      ))
      .orderBy(desc(organizationInvitations.createdAt));
    
    return invitations;
  }

  async acceptInvitation(token: string, userId: string, userEmail: string): Promise<any> {
    const invitation = await this.getInvitationByToken(token);
    if (!invitation) {
      throw new Error("Invitation not found");
    }
    
    if (invitation.invitedEmail !== userEmail) {
      throw new Error("Email does not match invitation");
    }
    
    if (invitation.status !== "pending") {
      throw new Error("Invitation already processed");
    }
    
    // Accept the invitation
    await this.updateInvitationStatus(token, 'accepted');
    
    // Add user to organization
    await this.addUserToOrganization({
      userId,
      organizationId: invitation.organizationId,
      role: invitation.role,
      isActive: true,
    });
    
    return { success: true, organizationId: invitation.organizationId };
  }

  // Projects with caching
  async getProjects(userId: string, organizationId: string): Promise<Project[]> {
    const cacheKey = `${userId}-${organizationId}`;
    
    // Check cache first
    const cached = this.projectCache.get(cacheKey);
    if (cached && (Date.now() - cached.timestamp) < this.PROJECT_CACHE_TTL) {
      return cached.projects;
    }

    // Cache miss - query database
    const result = await db.select().from(projects)
      .where(and(eq(projects.userId, userId), eq(projects.organizationId, organizationId)))
      .orderBy(desc(projects.updatedAt));
    
    // Cache the result
    this.projectCache.set(cacheKey, { projects: result, timestamp: Date.now() });
    
    return result;
  }

  async getProject(id: string, userId: string, organizationId: string): Promise<Project | undefined> {
    const [project] = await db.select().from(projects)
      .where(and(eq(projects.id, id), eq(projects.userId, userId), eq(projects.organizationId, organizationId)));
    return project || undefined;
  }

  async createProject(project: InsertProject & { organizationId: string }, auditContext?: { userId: string; userAgent?: string; ipAddress?: string }): Promise<Project> {
    const [newProject] = await db
      .insert(projects)
      .values(project)
      .returning();
    
    // Log audit trail for project creation
    if (auditContext) {
      await AuditService.logCreate(
        'projects',
        newProject.id,
        newProject,
        {
          userId: auditContext.userId,
          organizationId: project.organizationId,
          userAgent: auditContext.userAgent,
          ipAddress: auditContext.ipAddress,
        }
      );
    }
    
    return newProject;
  }

  async updateProject(id: string, project: Partial<InsertProject>, userId: string, organizationId: string, auditContext?: { userId: string; userAgent?: string; ipAddress?: string }): Promise<Project | undefined> {
    // Get old values for audit trail
    const oldProject = auditContext ? await this.getProject(id, userId, organizationId) : null;

    const [updatedProject] = await db
      .update(projects)
      .set({ ...project, updatedAt: new Date() })
      .where(and(eq(projects.id, id), eq(projects.userId, userId), eq(projects.organizationId, organizationId)))
      .returning();
    
    // Log audit trail for project update
    if (auditContext && updatedProject && oldProject) {
      await AuditService.logUpdate(
        'projects',
        updatedProject.id,
        oldProject,
        updatedProject,
        {
          userId: auditContext.userId,
          organizationId: organizationId,
          userAgent: auditContext.userAgent,
          ipAddress: auditContext.ipAddress,
        }
      );
    }
    
    return updatedProject || undefined;
  }

  async deleteProject(id: string, userId: string, organizationId: string): Promise<boolean> {
    const result = await db
      .delete(projects)
      .where(and(eq(projects.id, id), eq(projects.userId, userId), eq(projects.organizationId, organizationId)));
    return (result.rowCount || 0) > 0;
  }

  // Project Shares
  async getProjectShares(projectId: string): Promise<ProjectShare[]> {
    return await db.select().from(projectShares)
      .where(eq(projectShares.projectId, projectId))
      .orderBy(desc(projectShares.sharedAt));
  }

  async getProjectsSharedWithOrganization(targetOrganizationId: string): Promise<(Project & { shareInfo: ProjectShare })[]> {
    const shares = await db.select({
      share: projectShares,
      project: projects,
    }).from(projectShares)
      .innerJoin(projects, eq(projectShares.projectId, projects.id))
      .where(eq(projectShares.targetOrganizationId, targetOrganizationId));
    
    return shares.map(row => ({
      ...row.project,
      shareInfo: row.share,
    }));
  }

  async createProjectShare(share: { projectId: string; targetOrganizationId: string; permission?: 'read' | 'edit' }, userId: string): Promise<ProjectShare> {
    // Get the source organization from the project
    const [project] = await db.select({ organizationId: projects.organizationId })
      .from(projects)
      .where(eq(projects.id, share.projectId));
    
    if (!project) {
      throw new Error('Project not found');
    }

    const [newShare] = await db.insert(projectShares).values({
      projectId: share.projectId,
      sourceOrganizationId: project.organizationId,
      targetOrganizationId: share.targetOrganizationId,
      sharedByUserId: userId,
      permission: share.permission || 'read',
    }).returning();
    
    return newShare;
  }

  async deleteProjectShare(projectId: string, targetOrganizationId: string): Promise<boolean> {
    const result = await db.delete(projectShares)
      .where(and(
        eq(projectShares.projectId, projectId),
        eq(projectShares.targetOrganizationId, targetOrganizationId)
      ));
    return (result.rowCount || 0) > 0;
  }

  async isProjectSharedWithOrganization(projectId: string, organizationId: string): Promise<boolean> {
    const [share] = await db.select({ id: projectShares.id })
      .from(projectShares)
      .where(and(
        eq(projectShares.projectId, projectId),
        eq(projectShares.targetOrganizationId, organizationId)
      ))
      .limit(1);
    return !!share;
  }

  // Tasks with caching
  async getTasks(userId: string, organizationId: string): Promise<Task[]> {
    const cacheKey = `${userId}-${organizationId}`;
    
    // Check cache first
    const cached = this.taskCache.get(cacheKey);
    if (cached && (Date.now() - cached.timestamp) < this.TASK_CACHE_TTL) {
      return cached.tasks;
    }

    // Cache miss - query database
    const result = await db.select({
      id: tasks.id,
      title: tasks.title,
      description: tasks.description,
      status: tasks.status,
      priority: tasks.priority,
      taskType: tasks.taskType,
      projectId: tasks.projectId,
      parentTaskId: tasks.parentTaskId,
      userId: tasks.userId,
      assignedTo: tasks.assignedTo,
      sapSystemId: tasks.sapSystemId,
      milestoneId: tasks.milestoneId,
      startDate: tasks.startDate,
      dueDate: tasks.dueDate,
      completedAt: tasks.completedAt,
      estimatedEffort: tasks.estimatedEffort,
      remainingEffort: tasks.remainingEffort,
      completionPercentage: tasks.completionPercentage,
      agentModelId: tasks.agentModelId,
      budgetCapEur: tasks.budgetCapEur,
      mcpConfigIds: tasks.mcpConfigIds,
      connectionWorkflowId: tasks.connectionWorkflowId,
      createdAt: tasks.createdAt,
      updatedAt: tasks.updatedAt,
      projectName: projects.name,
    }).from(tasks)
      .leftJoin(projects, eq(tasks.projectId, projects.id))
      .where(and(eq(tasks.userId, userId), eq(tasks.organizationId, organizationId)))
      .orderBy(desc(tasks.updatedAt));
    
    // Cache the result
    this.taskCache.set(cacheKey, { tasks: result as any[], timestamp: Date.now() });
    
    return result as any[];
  }

  async getTasksByProject(projectId: string, userId: string, organizationId: string): Promise<Task[]> {
    return await db.select().from(tasks)
      .where(and(eq(tasks.projectId, projectId), eq(tasks.userId, userId), eq(tasks.organizationId, organizationId)))
      .orderBy(asc(tasks.createdAt));
  }

  async getTask(id: string, userId: string, organizationId: string): Promise<Task | undefined> {
    const [task] = await db.select().from(tasks)
      .where(and(eq(tasks.id, id), eq(tasks.userId, userId), eq(tasks.organizationId, organizationId)));
    return task || undefined;
  }

  // Risolve il sistema SAP EFFETTIVO di un task: l'override esplicito sul task,
  // altrimenti il default del partner del progetto = landscapeLevel più basso
  // (1 = sviluppo). Ritorna anche la fonte, per UI e diagnosi.
  async resolveTaskSapSystem(taskId: string, userId: string): Promise<{ systemId: string; source: 'task' | 'partner-default' } | null> {
    const [task] = await db.select({ sapSystemId: tasks.sapSystemId, projectId: tasks.projectId })
      .from(tasks)
      .where(and(eq(tasks.id, taskId), eq(tasks.userId, userId)));
    if (!task) return null;
    if (task.sapSystemId) return { systemId: task.sapSystemId, source: 'task' };
    if (!task.projectId) return null;
    const [project] = await db.select({ clientId: projects.clientId }).from(projects)
      .where(eq(projects.id, task.projectId));
    if (!project?.clientId) return null;
    const systems = await db.select({ id: sapSystems.id, landscapeLevel: sapSystems.landscapeLevel })
      .from(sapSystems)
      .where(and(
        eq(sapSystems.partnerId, project.clientId),
        eq(sapSystems.userId, userId),
        eq(sapSystems.isActive, true),
      ));
    if (systems.length === 0) return null;
    // livello più basso vince (1 = sviluppo); i senza livello vanno in coda
    systems.sort((a, b) => (a.landscapeLevel ?? 99) - (b.landscapeLevel ?? 99));
    return { systemId: systems[0].id, source: 'partner-default' };
  }

  async getTaskConnectionInfo(taskId: string, userId: string): Promise<any> {
    // Sistema effettivo: override del task o default del partner (livello 1).
    const resolved = await this.resolveTaskSapSystem(taskId, userId);
    if (!resolved) return null;

    const [result] = await db
      .select({
        // Task info
        taskId: tasks.id,
        taskTitle: tasks.title,
        taskDescription: tasks.description,
        taskStatus: tasks.status,
        
        // SAP System info
        sapSystemId: sapSystems.id,
        sapSystemName: sapSystems.name,
        sapSystemSid: sapSystems.systemId,
        sapSystemDescription: sapSystems.description,
        sapSystemType: sapSystems.systemType,
        sapServerHost: sapSystems.serverHost,
        sapSystemNumber: sapSystems.systemNumber,
        sapRouterString: sapSystems.sapRouterString,
        sapApplicationServerPort: sapSystems.applicationServerPort,
        sapMessageServerPort: sapSystems.messageServerPort,
        sapReleaseVersion: sapSystems.sapReleaseVersion,
        sapKernelVersion: sapSystems.kernelVersion,
        sapLandscape: sapSystems.landscape,
        
        // VPN Connection info
        vpnConnectionId: vpnConnections.id,
        vpnConnectionName: vpnConnections.name,
        vpnMethodId: vpnConnections.methodId,
        vpnRole: vpnConnections.role,
        vpnConnectionType: vpnConnections.connectionType,
        vpnServerHost: vpnConnections.serverHost,
        vpnServerPort: vpnConnections.serverPort,
        vpnProtocol: vpnConnections.protocol,
        vpnConfigFileContent: vpnConnections.configFileContent,
        vpnAllowedIpRanges: vpnConnections.allowedIpRanges,
        vpnDnsServers: vpnConnections.dnsServers,
        
        // VPN Software info
        vpnSoftwareId: vpnSoftware.id,
        vpnSoftwareName: vpnSoftware.name,
        vpnSoftwareVendor: vpnSoftware.vendor,
        vpnSoftwareVersion: vpnSoftware.version,
        vpnSoftwareIconUrl: vpnSoftware.iconUrl,
        vpnSoftwareDownloadUrl: vpnSoftware.downloadUrl,
        vpnSoftwareDocumentationUrl: vpnSoftware.documentationUrl,
        vpnSupportedPlatforms: vpnSoftware.supportedPlatforms,
        
        // Partner info
        partnerId: partners.id,
        partnerName: partners.name,
        partnerCompany: partners.company,
        partnerEmail: partners.email,
      })
      .from(tasks)
      // Join sul sistema RISOLTO (override del task o default del partner),
      // non più solo su tasks.sapSystemId.
      .leftJoin(sapSystems, eq(sapSystems.id, resolved.systemId))
      .leftJoin(vpnConnections, eq(sapSystems.vpnConnectionId, vpnConnections.id))
      .leftJoin(vpnSoftware, eq(tasks.id, tasks.id)) // Remove invalid join - vpnConnections doesn't have vpnSoftwareId
      .leftJoin(partners, eq(sapSystems.partnerId, partners.id))
      .where(and(
        eq(tasks.id, taskId),
        eq(tasks.userId, userId)
      ));

    if (!result) {
      return null;
    }
    (result as any).sapSystemSource = resolved.source;

    // Get SAP credentials for this system
    const credentials = await db
      .select({
        credentialId: sapSystemCredentials.id,
        username: sapSystemCredentials.username,
        password: sapSystemCredentials.password,
        description: sapSystemCredentials.description,
        userType: sapSystemCredentials.userType,
        authorizationProfile: sapSystemCredentials.authorizationProfile,
        validFrom: sapSystemCredentials.validFrom,
        validTo: sapSystemCredentials.validTo,
        isActive: sapSystemCredentials.isActive,
      })
      .from(sapSystemCredentials)
      .where(and(
        eq(sapSystemCredentials.sapSystemId, result.sapSystemId!),
        eq(sapSystemCredentials.userId, userId),
        eq(sapSystemCredentials.isActive, true)
      ));

    return {
      ...result,
      sapCredentials: credentials
    };
  }

  async createTask(task: InsertTask & { organizationId: string }, auditContext?: { userId: string; userAgent?: string; ipAddress?: string }): Promise<Task> {
    const [newTask] = await db
      .insert(tasks)
      .values(task)
      .returning();

    const cacheKey = `${task.userId}-${task.organizationId}`;
    this.taskCache.delete(cacheKey);

    // Log audit trail for task creation
    if (auditContext) {
      await AuditService.logCreate(
        'tasks',
        newTask.id,
        newTask,
        {
          userId: auditContext.userId,
          organizationId: task.organizationId,
          userAgent: auditContext.userAgent,
          ipAddress: auditContext.ipAddress,
        }
      );
    }
    
    return newTask;
  }

  async updateTask(id: string, task: Partial<InsertTask>, userId: string, organizationId: string, auditContext?: { userId: string; userAgent?: string; ipAddress?: string }): Promise<Task | undefined> {
    // Get old values for audit trail
    const oldTask = auditContext ? await this.getTask(id, userId, organizationId) : null;
    
    const updateData: any = { ...task, updatedAt: new Date() };
    if (task.status === 'completed') {
      updateData.completedAt = new Date();
    }
    
    const [updatedTask] = await db
      .update(tasks)
      .set(updateData)
      .where(and(eq(tasks.id, id), eq(tasks.userId, userId), eq(tasks.organizationId, organizationId)))
      .returning();

    // Invalidate task list cache
    const cacheKey = `${userId}-${organizationId}`;
    this.taskCache.delete(cacheKey);

    // Log audit trail for task update
    if (auditContext && updatedTask && oldTask) {
      await AuditService.logUpdate(
        'tasks',
        updatedTask.id,
        oldTask,
        updatedTask,
        {
          userId: auditContext.userId,
          organizationId: organizationId,
          userAgent: auditContext.userAgent,
          ipAddress: auditContext.ipAddress,
        }
      );
    }
    
    return updatedTask || undefined;
  }

  async deleteTask(id: string, userId: string, organizationId: string, auditContext?: { userId: string; userAgent?: string; ipAddress?: string }): Promise<boolean> {
    // Get old values for audit trail
    const oldTask = auditContext ? await this.getTask(id, userId, organizationId) : null;
    
    const result = await db
      .delete(tasks)
      .where(and(eq(tasks.id, id), eq(tasks.userId, userId), eq(tasks.organizationId, organizationId)));

    this.taskCache.delete(`${userId}-${organizationId}`);

    // Log audit trail for task deletion
    if (auditContext && oldTask && (result.rowCount || 0) > 0) {
      await AuditService.logDelete(
        'tasks',
        oldTask.id,
        oldTask,
        {
          userId: auditContext.userId,
          organizationId: organizationId,
          userAgent: auditContext.userAgent,
          ipAddress: auditContext.ipAddress,
        }
      );
    }
    
    return (result.rowCount || 0) > 0;
  }

  // Partners with caching
  async getPartners(userId: string, organizationId: string): Promise<Partner[]> {
    const cacheKey = `${userId}-${organizationId}`;
    
    // Check cache first
    const cached = this.partnerCache.get(cacheKey);
    if (cached && (Date.now() - cached.timestamp) < this.PARTNER_CACHE_TTL) {
      return cached.partners;
    }

    // Cache miss - query database
    const result = await db.select().from(partners)
      .where(and(eq(partners.userId, userId), eq(partners.organizationId, organizationId)))
      .orderBy(desc(partners.updatedAt));
    
    // Cache the result
    this.partnerCache.set(cacheKey, { partners: result, timestamp: Date.now() });
    
    return result;
  }

  async getPartner(id: string, userId: string, organizationId: string): Promise<Partner | undefined> {
    const [partner] = await db.select().from(partners)
      .where(and(eq(partners.id, id), eq(partners.userId, userId), eq(partners.organizationId, organizationId)));
    return partner || undefined;
  }

  async createPartner(partner: InsertPartner & { organizationId: string }, auditContext?: { userId: string; userAgent?: string; ipAddress?: string }): Promise<Partner> {
    const [newPartner] = await db
      .insert(partners)
      .values(partner)
      .returning();
    
    // Log audit trail for partner creation
    if (auditContext) {
      await AuditService.logCreate(
        'partners',
        newPartner.id,
        newPartner,
        {
          userId: auditContext.userId,
          organizationId: partner.organizationId,
          userAgent: auditContext.userAgent,
          ipAddress: auditContext.ipAddress,
        }
      );
    }
    
    return newPartner;
  }

  async updatePartner(id: string, partner: Partial<InsertPartner>, userId: string, organizationId: string, auditContext?: { userId: string; userAgent?: string; ipAddress?: string }): Promise<Partner | undefined> {
    // Get old values for audit trail
    const oldPartner = auditContext ? await this.getPartner(id, userId, organizationId) : null;
    
    const [updatedPartner] = await db
      .update(partners)
      .set({ ...partner, updatedAt: new Date() })
      .where(and(eq(partners.id, id), eq(partners.userId, userId), eq(partners.organizationId, organizationId)))
      .returning();
    
    // Log audit trail for partner update
    if (auditContext && updatedPartner && oldPartner) {
      await AuditService.logUpdate(
        'partners',
        updatedPartner.id,
        oldPartner,
        updatedPartner,
        {
          userId: auditContext.userId,
          organizationId: organizationId,
          userAgent: auditContext.userAgent,
          ipAddress: auditContext.ipAddress,
        }
      );
    }
    
    return updatedPartner || undefined;
  }

  async deletePartner(id: string, userId: string, organizationId: string, auditContext?: { userId: string; userAgent?: string; ipAddress?: string }): Promise<boolean> {
    // Get old values for audit trail - don't filter by userId for multi-org support
    const [oldPartner] = auditContext ? await db.select().from(partners).where(and(eq(partners.id, id), eq(partners.organizationId, organizationId))) : [null];
    
    // Delete by id and organizationId only (not userId) to support multi-org access
    const result = await db
      .delete(partners)
      .where(and(eq(partners.id, id), eq(partners.organizationId, organizationId)));
    
    // Log audit trail for partner deletion
    if (auditContext && oldPartner && (result.rowCount || 0) > 0) {
      await AuditService.logDelete(
        'partners',
        oldPartner.id,
        oldPartner,
        {
          userId: auditContext.userId,
          organizationId: organizationId,
          userAgent: auditContext.userAgent,
          ipAddress: auditContext.ipAddress,
        }
      );
    }
    
    return (result.rowCount || 0) > 0;
  }

  async getPartnerRelatedData(partnerId: string, organizationId: string): Promise<{
    contacts: number;
    projects: number;
    deals: number;
    childPartners: number;
    messages: number;
    hasRelations: boolean;
  }> {
    const [contactCount] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(contacts)
      .where(eq(contacts.partnerId, partnerId));
    
    const [projectCount] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(projects)
      .where(eq(projects.clientId, partnerId));
    
    const [dealCount] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(deals)
      .where(eq(deals.partnerId, partnerId));
    
    const [childCount] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(partners)
      .where(eq(partners.parentPartnerId, partnerId));
    
    const [messageCount] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(messages)
      .where(eq(messages.partnerId, partnerId));
    
    const contactsNum = contactCount?.count || 0;
    const projectsNum = projectCount?.count || 0;
    const dealsNum = dealCount?.count || 0;
    const childrenNum = childCount?.count || 0;
    const messagesNum = messageCount?.count || 0;
    
    return {
      contacts: contactsNum,
      projects: projectsNum,
      deals: dealsNum,
      childPartners: childrenNum,
      messages: messagesNum,
      hasRelations: contactsNum + projectsNum + dealsNum + childrenNum + messagesNum > 0,
    };
  }

  async deletePartnerCascade(id: string, userId: string, organizationId: string, auditContext?: { userId: string; userAgent?: string; ipAddress?: string }): Promise<boolean> {
    // Get partner for audit
    const [oldPartner] = await db.select().from(partners).where(and(eq(partners.id, id), eq(partners.organizationId, organizationId)));
    if (!oldPartner) return false;

    // Delete child partners first (recursive - they might have their own relations)
    const childPartnersList = await db.select().from(partners).where(eq(partners.parentPartnerId, id));
    for (const child of childPartnersList) {
      await this.deletePartnerCascade(child.id, userId, organizationId, auditContext);
    }

    // Delete contacts associated with this partner
    await db.delete(contacts).where(eq(contacts.partnerId, id));

    // Update messages to remove partner reference (set to null instead of deleting)
    await db.update(messages).set({ partnerId: null }).where(eq(messages.partnerId, id));

    // Update projects to remove client reference (set to null instead of deleting)
    await db.update(projects).set({ clientId: null }).where(eq(projects.clientId, id));

    // Update deals to remove partner reference
    await db.update(deals).set({ partnerId: null }).where(eq(deals.partnerId, id));

    // Now delete the partner
    const result = await db.delete(partners).where(and(eq(partners.id, id), eq(partners.organizationId, organizationId)));

    // Log audit trail
    if (auditContext && (result.rowCount || 0) > 0) {
      await AuditService.logDelete(
        'partners',
        oldPartner.id,
        oldPartner,
        {
          userId: auditContext.userId,
          organizationId: organizationId,
          userAgent: auditContext.userAgent,
          ipAddress: auditContext.ipAddress,
        }
      );
    }

    return (result.rowCount || 0) > 0;
  }

  // Partner Emails (1:N)
  async getPartnerEmails(partnerId: string): Promise<PartnerEmail[]> {
    return await db.select().from(partnerEmails)
      .where(eq(partnerEmails.partnerId, partnerId))
      .orderBy(desc(partnerEmails.isPrimary), asc(partnerEmails.createdAt));
  }

  async createPartnerEmail(email: InsertPartnerEmail): Promise<PartnerEmail> {
    // If this is the first email or marked as primary, reset other primaries
    if (email.isPrimary) {
      await db.update(partnerEmails)
        .set({ isPrimary: false })
        .where(eq(partnerEmails.partnerId, email.partnerId));
    }
    const [newEmail] = await db.insert(partnerEmails).values(email).returning();
    return newEmail;
  }

  async updatePartnerEmail(id: string, email: Partial<InsertPartnerEmail>): Promise<PartnerEmail | undefined> {
    const [updatedEmail] = await db.update(partnerEmails)
      .set(email)
      .where(eq(partnerEmails.id, id))
      .returning();
    return updatedEmail || undefined;
  }

  async deletePartnerEmail(id: string): Promise<boolean> {
    const result = await db.delete(partnerEmails).where(eq(partnerEmails.id, id));
    return (result.rowCount || 0) > 0;
  }

  async setPartnerEmailPrimary(id: string, partnerId: string): Promise<boolean> {
    // Reset all to non-primary
    await db.update(partnerEmails)
      .set({ isPrimary: false })
      .where(eq(partnerEmails.partnerId, partnerId));
    // Set the selected one as primary
    const result = await db.update(partnerEmails)
      .set({ isPrimary: true })
      .where(eq(partnerEmails.id, id));
    return (result.rowCount || 0) > 0;
  }

  // Partner Phones (1:N)
  async getPartnerPhones(partnerId: string): Promise<PartnerPhone[]> {
    return await db.select().from(partnerPhones)
      .where(eq(partnerPhones.partnerId, partnerId))
      .orderBy(desc(partnerPhones.isPrimary), asc(partnerPhones.createdAt));
  }

  async createPartnerPhone(phone: InsertPartnerPhone): Promise<PartnerPhone> {
    // If marked as primary, reset other primaries
    if (phone.isPrimary) {
      await db.update(partnerPhones)
        .set({ isPrimary: false })
        .where(eq(partnerPhones.partnerId, phone.partnerId));
    }
    const [newPhone] = await db.insert(partnerPhones).values(phone).returning();
    return newPhone;
  }

  async updatePartnerPhone(id: string, phone: Partial<InsertPartnerPhone>): Promise<PartnerPhone | undefined> {
    const [updatedPhone] = await db.update(partnerPhones)
      .set(phone)
      .where(eq(partnerPhones.id, id))
      .returning();
    return updatedPhone || undefined;
  }

  async deletePartnerPhone(id: string): Promise<boolean> {
    const result = await db.delete(partnerPhones).where(eq(partnerPhones.id, id));
    return (result.rowCount || 0) > 0;
  }

  async setPartnerPhonePrimary(id: string, partnerId: string): Promise<boolean> {
    // Reset all to non-primary
    await db.update(partnerPhones)
      .set({ isPrimary: false })
      .where(eq(partnerPhones.partnerId, partnerId));
    // Set the selected one as primary
    const result = await db.update(partnerPhones)
      .set({ isPrimary: true })
      .where(eq(partnerPhones.id, id));
    return (result.rowCount || 0) > 0;
  }

  // Contacts
  async getContacts(userId: string, organizationId: string): Promise<Contact[]> {
    return await db.select().from(contacts)
      .where(and(eq(contacts.userId, userId), eq(contacts.organizationId, organizationId)))
      .orderBy(desc(contacts.updatedAt));
  }

  async getContact(id: string, userId: string, organizationId: string): Promise<Contact | undefined> {
    const [contact] = await db.select().from(contacts)
      .where(and(eq(contacts.id, id), eq(contacts.userId, userId), eq(contacts.organizationId, organizationId)));
    return contact || undefined;
  }

  async getContactByEmail(email: string, userId: string, organizationId: string): Promise<Contact | undefined> {
    const [contact] = await db.select().from(contacts)
      .where(and(eq(contacts.email, email), eq(contacts.userId, userId), eq(contacts.organizationId, organizationId)));
    return contact || undefined;
  }

  async createContact(contact: InsertContact & { organizationId: string }, auditContext?: { userId: string; userAgent?: string; ipAddress?: string }): Promise<Contact> {
    const [newContact] = await db
      .insert(contacts)
      .values(contact)
      .returning();
    
    // Log audit trail for contact creation
    if (auditContext) {
      await AuditService.logCreate(
        'contacts',
        newContact.id,
        newContact,
        {
          userId: auditContext.userId,
          organizationId: contact.organizationId,
          userAgent: auditContext.userAgent,
          ipAddress: auditContext.ipAddress,
        }
      );
    }
    
    return newContact;
  }

  async updateContact(id: string, contact: Partial<InsertContact>, userId: string, organizationId: string, auditContext?: { userId: string; userAgent?: string; ipAddress?: string }): Promise<Contact | undefined> {
    // Get old values for audit trail
    const oldContact = auditContext ? await this.getContact(id, userId, organizationId) : null;
    
    const [updatedContact] = await db
      .update(contacts)
      .set({ ...contact, updatedAt: new Date() })
      .where(and(eq(contacts.id, id), eq(contacts.userId, userId), eq(contacts.organizationId, organizationId)))
      .returning();
    
    // Log audit trail for contact update
    if (auditContext && updatedContact && oldContact) {
      await AuditService.logUpdate(
        'contacts',
        updatedContact.id,
        oldContact,
        updatedContact,
        {
          userId: auditContext.userId,
          organizationId: organizationId,
          userAgent: auditContext.userAgent,
          ipAddress: auditContext.ipAddress,
        }
      );
    }
    
    return updatedContact || undefined;
  }

  async deleteContact(id: string, userId: string, organizationId: string, auditContext?: { userId: string; userAgent?: string; ipAddress?: string }): Promise<boolean> {
    // Get old values for audit trail
    const oldContact = auditContext ? await this.getContact(id, userId, organizationId) : null;
    
    const result = await db
      .delete(contacts)
      .where(and(eq(contacts.id, id), eq(contacts.userId, userId), eq(contacts.organizationId, organizationId)));
    
    // Log audit trail for contact deletion
    if (auditContext && oldContact && (result.rowCount || 0) > 0) {
      await AuditService.logDelete(
        'contacts',
        oldContact.id,
        oldContact,
        {
          userId: auditContext.userId,
          organizationId: organizationId,
          userAgent: auditContext.userAgent,
          ipAddress: auditContext.ipAddress,
        }
      );
    }
    
    return (result.rowCount || 0) > 0;
  }

  // Deals
  async getDeals(userId: string, organizationId: string): Promise<Deal[]> {
    return await db.select().from(deals)
      .where(and(eq(deals.userId, userId), eq(deals.organizationId, organizationId)))
      .orderBy(desc(deals.updatedAt));
  }

  async getDeal(id: string, userId: string, organizationId: string): Promise<Deal | undefined> {
    const [deal] = await db.select().from(deals)
      .where(and(eq(deals.id, id), eq(deals.userId, userId), eq(deals.organizationId, organizationId)));
    return deal || undefined;
  }

  async createDeal(deal: InsertDeal & { organizationId: string }, auditContext?: { userId: string; userAgent?: string; ipAddress?: string }): Promise<Deal> {
    const [newDeal] = await db
      .insert(deals)
      .values(deal)
      .returning();
    
    // Log audit trail for deal creation
    if (auditContext) {
      await AuditService.logCreate(
        'deals',
        newDeal.id,
        newDeal,
        {
          userId: auditContext.userId,
          organizationId: deal.organizationId,
          userAgent: auditContext.userAgent,
          ipAddress: auditContext.ipAddress,
        }
      );
    }
    
    return newDeal;
  }

  async updateDeal(id: string, deal: Partial<InsertDeal>, userId: string, organizationId: string, auditContext?: { userId: string; userAgent?: string; ipAddress?: string }): Promise<Deal | undefined> {
    // Get old values for audit trail
    const oldDeal = auditContext ? await this.getDeal(id, userId, organizationId) : null;
    
    const updateData: any = { ...deal, updatedAt: new Date() };
    if (deal.stage === 'won' || deal.stage === 'lost') {
      updateData.actualCloseDate = new Date();
    }

    const [updatedDeal] = await db
      .update(deals)
      .set(updateData)
      .where(and(eq(deals.id, id), eq(deals.userId, userId), eq(deals.organizationId, organizationId)))
      .returning();
    
    // Log audit trail for deal update
    if (auditContext && updatedDeal && oldDeal) {
      await AuditService.logUpdate(
        'deals',
        updatedDeal.id,
        oldDeal,
        updatedDeal,
        {
          userId: auditContext.userId,
          organizationId: organizationId,
          userAgent: auditContext.userAgent,
          ipAddress: auditContext.ipAddress,
        }
      );
    }
    
    return updatedDeal || undefined;
  }

  async deleteDeal(id: string, userId: string, organizationId: string, auditContext?: { userId: string; userAgent?: string; ipAddress?: string }): Promise<boolean> {
    // Get old values for audit trail
    const oldDeal = auditContext ? await this.getDeal(id, userId, organizationId) : null;
    
    const result = await db
      .delete(deals)
      .where(and(eq(deals.id, id), eq(deals.userId, userId), eq(deals.organizationId, organizationId)));
    
    // Log audit trail for deal deletion
    if (auditContext && oldDeal && (result.rowCount || 0) > 0) {
      await AuditService.logDelete(
        'deals',
        oldDeal.id,
        oldDeal,
        {
          userId: auditContext.userId,
          organizationId: organizationId,
          userAgent: auditContext.userAgent,
          ipAddress: auditContext.ipAddress,
        }
      );
    }
    
    return (result.rowCount || 0) > 0;
  }

  // Calendar Events
  async getCalendarEvents(userId: string): Promise<CalendarEvent[]> {
    return await db.select().from(calendarEvents)
      .where(eq(calendarEvents.userId, userId))
      .orderBy(asc(calendarEvents.startTime));
  }

  async getCalendarEvent(id: string, userId: string): Promise<CalendarEvent | undefined> {
    const [event] = await db.select().from(calendarEvents)
      .where(and(eq(calendarEvents.id, id), eq(calendarEvents.userId, userId)));
    return event || undefined;
  }

  async createCalendarEvent(event: InsertCalendarEvent, auditContext?: { userId: string; userAgent?: string; ipAddress?: string }): Promise<CalendarEvent> {
    const [newEvent] = await db
      .insert(calendarEvents)
      .values(event)
      .returning();
    
    // Log audit trail for calendar event creation
    if (auditContext) {
      await AuditService.logCreate(
        'calendar_events',
        newEvent.id,
        newEvent,
        {
          userId: auditContext.userId,
          organizationId: undefined, // Calendar events might not have organizationId
          userAgent: auditContext.userAgent,
          ipAddress: auditContext.ipAddress,
        }
      );
    }
    
    return newEvent;
  }

  async updateCalendarEvent(id: string, event: Partial<InsertCalendarEvent>, userId: string, auditContext?: { userId: string; userAgent?: string; ipAddress?: string }): Promise<CalendarEvent | undefined> {
    // Get old values for audit trail
    const oldEvent = auditContext ? await this.getCalendarEvent(id, userId) : null;
    
    const [updatedEvent] = await db
      .update(calendarEvents)
      .set({ ...event, updatedAt: new Date() })
      .where(and(eq(calendarEvents.id, id), eq(calendarEvents.userId, userId)))
      .returning();
    
    // Log audit trail for calendar event update
    if (auditContext && updatedEvent && oldEvent) {
      await AuditService.logUpdate(
        'calendar_events',
        updatedEvent.id,
        oldEvent,
        updatedEvent,
        {
          userId: auditContext.userId,
          organizationId: (updatedEvent as any).organizationId || (oldEvent as any).organizationId,
          userAgent: auditContext.userAgent,
          ipAddress: auditContext.ipAddress,
        }
      );
    }

    return updatedEvent || undefined;
  }

  async deleteCalendarEvent(id: string, userId: string, auditContext?: { userId: string; userAgent?: string; ipAddress?: string }): Promise<boolean> {
    // Get old values for audit trail
    const oldEvent = auditContext ? await this.getCalendarEvent(id, userId) : null;
    
    const result = await db
      .delete(calendarEvents)
      .where(and(eq(calendarEvents.id, id), eq(calendarEvents.userId, userId)));
    
    // Log audit trail for calendar event deletion
    if (auditContext && oldEvent && (result.rowCount || 0) > 0) {
      await AuditService.logDelete(
        'calendar_events',
        oldEvent.id,
        oldEvent,
        {
          userId: auditContext.userId,
          organizationId: (oldEvent as any).organizationId,
          userAgent: auditContext.userAgent,
          ipAddress: auditContext.ipAddress,
        }
      );
    }

    return (result.rowCount || 0) > 0;
  }

  // Planning Windows
  async getAllPlanningWindowsForUser(userId: string): Promise<(PlanningWindow & { project: Project | null })[]> {
    // Use leftJoin to include windows without projects (standalone planning windows)
    const result = await db
      .select()
      .from(planningWindows)
      .leftJoin(projects, eq(projects.id, planningWindows.projectId))
      .where(eq(planningWindows.userId, userId))
      .orderBy(asc(planningWindows.startDate));
    
    return result.map(row => ({
      ...row.planning_windows,
      project: row.projects
    }));
  }

  async getPlanningWindows(projectId: string, userId: string): Promise<PlanningWindow[]> {
    // Verify project exists - since planning windows are not organization-specific
    // we'll just check if the project exists and belongs to user
    const [projectCheck] = await db.select().from(projects).where(
      and(eq(projects.id, projectId), eq(projects.userId, userId))
    );
    if (!projectCheck) return [];
    
    return await db.select().from(planningWindows)
      .where(eq(planningWindows.projectId, projectId))
      .orderBy(asc(planningWindows.startDate));
  }

  async getPlanningWindow(id: string, userId: string): Promise<PlanningWindow | undefined> {
    const [window] = await db
      .select()
      .from(planningWindows)
      .innerJoin(projects, eq(projects.id, planningWindows.projectId))
      .where(and(eq(planningWindows.id, id), eq(projects.userId, userId)));
    return window?.planning_windows || undefined;
  }

  async createPlanningWindow(window: InsertPlanningWindow): Promise<PlanningWindow> {
    // Transform the data to match database schema
    const insertData = {
      ...window,
      excludedDates: window.excludedDates ? window.excludedDates.map(date => new Date(date)) : null,
    };
    const [newWindow] = await db
      .insert(planningWindows)
      .values(insertData)
      .returning();
    return newWindow;
  }

  async updatePlanningWindow(id: string, window: Partial<InsertPlanningWindow>, userId: string): Promise<PlanningWindow | undefined> {
    // Verify ownership first
    const existingWindow = await this.getPlanningWindow(id, userId);
    if (!existingWindow) return undefined;
    
    // Transform the data to match database schema
    const updateData = {
      ...window,
      excludedDates: window.excludedDates ? window.excludedDates.map(date => new Date(date)) : undefined,
      updatedAt: new Date()
    };
    const [updated] = await db
      .update(planningWindows)
      .set(updateData)
      .where(eq(planningWindows.id, id))
      .returning();
    return updated || undefined;
  }

  async deletePlanningWindow(id: string, userId: string): Promise<boolean> {
    // Verify ownership first
    const existingWindow = await this.getPlanningWindow(id, userId);
    if (!existingWindow) return false;
    
    const result = await db
      .delete(planningWindows)
      .where(eq(planningWindows.id, id));
    return (result.rowCount || 0) > 0;
  }

  // Time Entries
  async getTimeEntries(userId: string): Promise<TimeEntry[]> {
    return await db
      .select()
      .from(timeEntries)
      .where(eq(timeEntries.userId, userId))
      .orderBy(desc(timeEntries.startTime));
  }

  async getTimeEntriesByTask(taskId: string, userId: string): Promise<TimeEntry[]> {
    return await db
      .select()
      .from(timeEntries)
      .where(and(eq(timeEntries.taskId, taskId), eq(timeEntries.userId, userId)))
      .orderBy(desc(timeEntries.startTime));
  }

  async getTimeEntry(id: string, userId: string): Promise<TimeEntry | undefined> {
    const [entry] = await db
      .select()
      .from(timeEntries)
      .where(and(eq(timeEntries.id, id), eq(timeEntries.userId, userId)));
    return entry || undefined;
  }

  async createTimeEntry(entry: InsertTimeEntry): Promise<TimeEntry> {
    const [newEntry] = await db
      .insert(timeEntries)
      .values(entry)
      .returning();
    return newEntry;
  }

  async updateTimeEntry(id: string, entry: Partial<InsertTimeEntry>, userId: string): Promise<TimeEntry | undefined> {
    const [updated] = await db
      .update(timeEntries)
      .set({ ...entry, updatedAt: new Date() })
      .where(and(eq(timeEntries.id, id), eq(timeEntries.userId, userId)))
      .returning();
    return updated || undefined;
  }

  async deleteTimeEntry(id: string, userId: string): Promise<boolean> {
    const result = await db
      .delete(timeEntries)
      .where(and(eq(timeEntries.id, id), eq(timeEntries.userId, userId)));
    return (result.rowCount || 0) > 0;
  }

  async stopTimeEntry(id: string, userId: string): Promise<TimeEntry | undefined> {
    const now = new Date();
    const [updated] = await db
      .update(timeEntries)
      .set({ 
        endTime: now,
        isRunning: false,
        duration: sql`EXTRACT(EPOCH FROM (${now}::timestamp - start_time)) / 60`,
        updatedAt: now
      })
      .where(and(eq(timeEntries.id, id), eq(timeEntries.userId, userId)))
      .returning();
    return updated || undefined;
  }

  async getRunningTimeEntry(userId: string): Promise<TimeEntry | undefined> {
    const [entry] = await db
      .select()
      .from(timeEntries)
      .where(and(eq(timeEntries.userId, userId), eq(timeEntries.isRunning, true)));
    return entry || undefined;
  }

  async getAllRunningTimeEntries(userId: string): Promise<TimeEntry[]> {
    return await db
      .select()
      .from(timeEntries)
      .where(and(eq(timeEntries.userId, userId), eq(timeEntries.isRunning, true)))
      .orderBy(desc(timeEntries.startTime));
  }

  // Time Normalization Configs
  async getTimeNormalizationConfigs(userId: string): Promise<TimeNormalizationConfig[]> {
    return await db
      .select()
      .from(timeNormalizationConfigs)
      .where(eq(timeNormalizationConfigs.userId, userId))
      .orderBy(asc(timeNormalizationConfigs.minMinutes));
  }

  async getTimeNormalizationConfig(id: string, userId: string): Promise<TimeNormalizationConfig | undefined> {
    const [config] = await db
      .select()
      .from(timeNormalizationConfigs)
      .where(and(eq(timeNormalizationConfigs.id, id), eq(timeNormalizationConfigs.userId, userId)));
    return config || undefined;
  }

  async createTimeNormalizationConfig(config: InsertTimeNormalizationConfig): Promise<TimeNormalizationConfig> {
    const [newConfig] = await db
      .insert(timeNormalizationConfigs)
      .values(config)
      .returning();
    return newConfig;
  }

  async updateTimeNormalizationConfig(id: string, config: Partial<InsertTimeNormalizationConfig>, userId: string): Promise<TimeNormalizationConfig | undefined> {
    const [updated] = await db
      .update(timeNormalizationConfigs)
      .set({ ...config, updatedAt: new Date() })
      .where(and(eq(timeNormalizationConfigs.id, id), eq(timeNormalizationConfigs.userId, userId)))
      .returning();
    return updated || undefined;
  }

  async deleteTimeNormalizationConfig(id: string, userId: string): Promise<boolean> {
    const result = await db
      .delete(timeNormalizationConfigs)
      .where(and(eq(timeNormalizationConfigs.id, id), eq(timeNormalizationConfigs.userId, userId)));
    return (result.rowCount || 0) > 0;
  }

  async getDefaultTimeNormalizationConfig(userId: string): Promise<TimeNormalizationConfig | undefined> {
    const [config] = await db
      .select()
      .from(timeNormalizationConfigs)
      .where(and(eq(timeNormalizationConfigs.userId, userId), eq(timeNormalizationConfigs.isDefault, true)));
    return config || undefined;
  }

  // Sales Orders
  async getSalesOrders(userId: string): Promise<SalesOrder[]> {
    return await db
      .select()
      .from(salesOrders)
      .where(eq(salesOrders.userId, userId))
      .orderBy(desc(salesOrders.issueDate));
  }

  async getSalesOrder(id: string, userId: string): Promise<SalesOrder | undefined> {
    const [order] = await db
      .select()
      .from(salesOrders)
      .where(and(eq(salesOrders.id, id), eq(salesOrders.userId, userId)));
    return order || undefined;
  }

  async createSalesOrder(order: InsertSalesOrder): Promise<SalesOrder> {
    // Generate order number
    const year = new Date().getFullYear();
    const count = await db
      .select({ count: sql<number>`count(*)` })
      .from(salesOrders)
      .where(and(
        eq(salesOrders.userId, order.userId),
        sql`EXTRACT(YEAR FROM issue_date) = ${year}`
      ));
    
    const orderNumber = `OV-${year}-${String((count[0]?.count || 0) + 1).padStart(3, '0')}`;
    
    const [newOrder] = await db
      .insert(salesOrders)
      .values({ ...order, orderNumber })
      .returning();
    return newOrder;
  }

  async updateSalesOrder(id: string, order: Partial<InsertSalesOrder>, userId: string): Promise<SalesOrder | undefined> {
    const [updated] = await db
      .update(salesOrders)
      .set({ ...order, updatedAt: new Date() })
      .where(and(eq(salesOrders.id, id), eq(salesOrders.userId, userId)))
      .returning();
    return updated || undefined;
  }

  async deleteSalesOrder(id: string, userId: string): Promise<boolean> {
    const result = await db
      .delete(salesOrders)
      .where(and(eq(salesOrders.id, id), eq(salesOrders.userId, userId)));
    return (result.rowCount || 0) > 0;
  }

  // Sales Order Items
  async getSalesOrderItems(salesOrderId: string, userId: string): Promise<SalesOrderItem[]> {
    // Verify ownership through sales order
    const order = await this.getSalesOrder(salesOrderId, userId);
    if (!order) return [];
    
    return await db
      .select()
      .from(salesOrderItems)
      .where(eq(salesOrderItems.salesOrderId, salesOrderId))
      .orderBy(asc(salesOrderItems.createdAt));
  }

  async getSalesOrderItem(id: string, userId: string): Promise<SalesOrderItem | undefined> {
    const [item] = await db
      .select()
      .from(salesOrderItems)
      .innerJoin(salesOrders, eq(salesOrders.id, salesOrderItems.salesOrderId))
      .where(and(eq(salesOrderItems.id, id), eq(salesOrders.userId, userId)));
    return item?.sales_order_items || undefined;
  }

  async createSalesOrderItem(item: InsertSalesOrderItem): Promise<SalesOrderItem> {
    const [newItem] = await db
      .insert(salesOrderItems)
      .values(item)
      .returning();
    return newItem;
  }

  async updateSalesOrderItem(id: string, item: Partial<InsertSalesOrderItem>, userId: string): Promise<SalesOrderItem | undefined> {
    // Verify ownership through sales order
    const existingItem = await this.getSalesOrderItem(id, userId);
    if (!existingItem) return undefined;
    
    const [updated] = await db
      .update(salesOrderItems)
      .set({ ...item, updatedAt: new Date() })
      .where(eq(salesOrderItems.id, id))
      .returning();
    return updated || undefined;
  }

  async deleteSalesOrderItem(id: string, userId: string): Promise<boolean> {
    // Verify ownership through sales order
    const existingItem = await this.getSalesOrderItem(id, userId);
    if (!existingItem) return false;
    
    const result = await db
      .delete(salesOrderItems)
      .where(eq(salesOrderItems.id, id));
    return (result.rowCount || 0) > 0;
  }

  // Quotes (Offerte/Preventivi)
  async getQuotes(userId: string, organizationId: string): Promise<Quote[]> {
    return await db
      .select()
      .from(quotes)
      .where(and(eq(quotes.userId, userId), eq(quotes.organizationId, organizationId)))
      .orderBy(desc(quotes.issueDate));
  }

  async getQuote(id: string, userId: string, organizationId: string): Promise<Quote | undefined> {
    const [quote] = await db
      .select()
      .from(quotes)
      .where(and(
        eq(quotes.id, id),
        eq(quotes.userId, userId),
        eq(quotes.organizationId, organizationId)
      ));
    return quote || undefined;
  }

  async createQuote(quote: InsertQuote): Promise<Quote> {
    // Generate quote number: OFF-YYYY-NNN using MAX to avoid duplicates
    const year = new Date().getFullYear();
    const prefix = `OFF-${year}-`;
    
    // Get the max quote number for this year
    const [maxResult] = await db
      .select({ maxNum: sql<string>`MAX(${quotes.quoteNumber})` })
      .from(quotes)
      .where(sql`${quotes.quoteNumber} LIKE ${prefix + '%'}`);
    
    let nextNum = 1;
    if (maxResult?.maxNum) {
      // Extract the numeric part from OFF-YYYY-NNN
      const match = maxResult.maxNum.match(/OFF-\d{4}-(\d+)/);
      if (match) {
        nextNum = parseInt(match[1], 10) + 1;
      }
    }
    
    const quoteNumber = `${prefix}${String(nextNum).padStart(3, '0')}`;

    const [newQuote] = await db
      .insert(quotes)
      .values({ ...quote, quoteNumber })
      .returning();
    return newQuote;
  }

  async updateQuote(id: string, quote: Partial<InsertQuote>, userId: string, organizationId: string): Promise<Quote | undefined> {
    const [updated] = await db
      .update(quotes)
      .set({ ...quote, updatedAt: new Date() })
      .where(and(
        eq(quotes.id, id),
        eq(quotes.userId, userId),
        eq(quotes.organizationId, organizationId)
      ))
      .returning();
    return updated || undefined;
  }

  async deleteQuote(id: string, userId: string, organizationId: string): Promise<boolean> {
    // First delete all quote items
    await db.delete(quoteItems).where(eq(quoteItems.quoteId, id));
    
    const result = await db
      .delete(quotes)
      .where(and(
        eq(quotes.id, id),
        eq(quotes.userId, userId),
        eq(quotes.organizationId, organizationId)
      ));
    return (result.rowCount || 0) > 0;
  }

  async deleteQuotes(ids: string[], userId: string, organizationId: string): Promise<number> {
    let deletedCount = 0;
    for (const id of ids) {
      const deleted = await this.deleteQuote(id, userId, organizationId);
      if (deleted) deletedCount++;
    }
    return deletedCount;
  }

  async convertQuoteToSalesOrder(quoteId: string, userId: string, organizationId: string): Promise<SalesOrder | undefined> {
    const quote = await this.getQuote(quoteId, userId, organizationId);
    if (!quote || quote.status !== 'accepted') return undefined;

    // Create sales order from quote
    const salesOrder = await this.createSalesOrder({
      userId: quote.userId,
      organizationId: quote.organizationId,
      partnerId: quote.partnerId,
      contactId: quote.contactId,
      quoteId: quote.id,
      quoteVersion: quote.version,
      description: `Ordine da offerta ${quote.quoteNumber}`,
      subtotal: quote.subtotal,
      discountPercent: quote.discountPercent,
      discountAmount: quote.discountAmount,
      taxes: quote.taxes,
      total: quote.total,
      currency: quote.currency,
      paymentTerms: quote.paymentTerms,
      deliveryMode: quote.deliveryMode,
      internalNotes: quote.internalNotes,
      externalNotes: quote.externalNotes,
      isBillable: true,
    });

    // Copy quote items to sales order items
    const items = await this.getQuoteItems(quoteId, userId, organizationId);
    for (const item of items) {
      await this.createSalesOrderItem({
        salesOrderId: salesOrder.id,
        lineNumber: item.lineNumber,
        itemType: item.itemType,
        description: item.description,
        quantity: item.quantity,
        unitOfMeasure: item.unitOfMeasure,
        unitPrice: item.unitPrice,
        discountPercent: item.discountPercent,
        lineTotal: item.lineTotal,
        projectId: item.projectId,
        humanResourceId: item.humanResourceId,
        quoteItemId: item.id,
        notes: item.notes,
        timeEntryIds: [],
      });
    }

    // Update quote with conversion reference
    await this.updateQuote(quoteId, {
      convertedToOrderId: salesOrder.id,
      convertedAt: new Date(),
    } as any, userId, organizationId);

    return salesOrder;
  }

  // Quote Items (Righe offerta)
  async getQuoteItems(quoteId: string, userId: string, organizationId: string): Promise<QuoteItem[]> {
    // Verify quote ownership
    const quote = await this.getQuote(quoteId, userId, organizationId);
    if (!quote) return [];

    return await db
      .select()
      .from(quoteItems)
      .where(eq(quoteItems.quoteId, quoteId))
      .orderBy(asc(quoteItems.lineNumber));
  }

  async getQuoteItem(id: string, userId: string, organizationId: string): Promise<QuoteItem | undefined> {
    const [item] = await db
      .select()
      .from(quoteItems)
      .innerJoin(quotes, eq(quotes.id, quoteItems.quoteId))
      .where(and(
        eq(quoteItems.id, id),
        eq(quotes.userId, userId),
        eq(quotes.organizationId, organizationId)
      ));
    return item?.quote_items || undefined;
  }

  async createQuoteItem(item: InsertQuoteItem): Promise<QuoteItem> {
    const [newItem] = await db
      .insert(quoteItems)
      .values(item)
      .returning();
    return newItem;
  }

  async updateQuoteItem(id: string, item: Partial<InsertQuoteItem>, userId: string, organizationId: string): Promise<QuoteItem | undefined> {
    // Verify ownership through quote
    const existingItem = await this.getQuoteItem(id, userId, organizationId);
    if (!existingItem) return undefined;

    const [updated] = await db
      .update(quoteItems)
      .set({ ...item, updatedAt: new Date() })
      .where(eq(quoteItems.id, id))
      .returning();
    return updated || undefined;
  }

  async deleteQuoteItem(id: string, userId: string, organizationId: string): Promise<boolean> {
    // Verify ownership through quote
    const existingItem = await this.getQuoteItem(id, userId, organizationId);
    if (!existingItem) return false;

    const result = await db
      .delete(quoteItems)
      .where(eq(quoteItems.id, id));
    return (result.rowCount || 0) > 0;
  }

  // Timesheets
  async getTimesheets(userId: string): Promise<Timesheet[]> {
    return await db
      .select()
      .from(timesheets)
      .where(eq(timesheets.userId, userId))
      .orderBy(desc(timesheets.createdAt));
  }

  async getTimesheet(id: string, userId: string): Promise<Timesheet | undefined> {
    const [timesheet] = await db
      .select()
      .from(timesheets)
      .where(and(eq(timesheets.id, id), eq(timesheets.userId, userId)));
    return timesheet || undefined;
  }

  async createTimesheet(timesheet: InsertTimesheet): Promise<Timesheet> {
    const [newTimesheet] = await db
      .insert(timesheets)
      .values(timesheet)
      .returning();
    return newTimesheet;
  }

  async updateTimesheet(id: string, timesheet: Partial<InsertTimesheet>, userId: string): Promise<Timesheet | undefined> {
    const [updated] = await db
      .update(timesheets)
      .set({ ...timesheet, updatedAt: new Date() })
      .where(and(eq(timesheets.id, id), eq(timesheets.userId, userId)))
      .returning();
    return updated || undefined;
  }

  async deleteTimesheet(id: string, userId: string): Promise<boolean> {
    const result = await db
      .delete(timesheets)
      .where(and(eq(timesheets.id, id), eq(timesheets.userId, userId)));
    return (result.rowCount || 0) > 0;
  }

  // Messages with pagination
  async getMessages(userId: string, limit: number = 50, offset: number = 0): Promise<Message[]> {
    const result = await db
      .select()
      .from(messages)
      .where(eq(messages.userId, userId))
      .orderBy(desc(messages.receivedAt))
      .limit(limit)
      .offset(offset);
    
    return result;
  }

  // Get messages grouped by thread
  async getMessageThreads(userId: string, limit: number = 50, offset: number = 0): Promise<any[]> {
    // First, get all unique thread IDs with their latest message timestamp
    const threadsWithLatest = await db
      .select({
        threadId: messages.threadId,
        latestReceivedAt: sql`MAX(${messages.receivedAt})`.as('latestReceivedAt'),
        messageCount: sql`COUNT(*)`.as('messageCount'),
        unreadCount: sql`COUNT(CASE WHEN ${messages.status} = 'unread' THEN 1 END)`.as('unreadCount')
      })
      .from(messages)
      .where(and(
        eq(messages.userId, userId),
        isNotNull(messages.threadId)
      ))
      .groupBy(messages.threadId)
      .orderBy(desc(sql`MAX(${messages.receivedAt})`))
      .limit(limit)
      .offset(offset);

    // For each thread, get all messages in that thread
    const threads = [];
    for (const threadInfo of threadsWithLatest) {
      const threadMessages = await db
        .select()
        .from(messages)
        .where(and(
          eq(messages.userId, userId),
          eq(messages.threadId, threadInfo.threadId!),
          isNotNull(messages.threadId)
        ))
        .orderBy(asc(messages.receivedAt)); // Chronological order within thread

      threads.push({
        threadId: threadInfo.threadId,
        messageCount: Number(threadInfo.messageCount),
        unreadCount: Number(threadInfo.unreadCount),
        latestReceivedAt: threadInfo.latestReceivedAt,
        messages: threadMessages
      });
    }

    return threads;
  }

  async getMessage(id: string, userId: string): Promise<Message | undefined> {
    const [message] = await db
      .select()
      .from(messages)
      .where(and(eq(messages.id, id), eq(messages.userId, userId)));
    return message || undefined;
  }

  // Controllo di esistenza leggero (solo l'id): il polling IMAP lo chiama per ogni email degli ultimi 90 giorni
  // ogni 2 minuti, e leggere la riga intera (corpo, HTML) esauriva il traffico mensile del database.
  async messageExistsByMessageId(messageId: string, userId: string): Promise<boolean> {
    const [row] = await db
      .select({ id: messages.id })
      .from(messages)
      .where(and(eq(messages.messageId, messageId), eq(messages.userId, userId)))
      .limit(1);
    return !!row;
  }

  async getMessageByMessageId(messageId: string, userId: string): Promise<Message | undefined> {
    const [message] = await db
      .select()
      .from(messages)
      .where(and(eq(messages.messageId, messageId), eq(messages.userId, userId)));
    return message || undefined;
  }

  async createMessage(message: InsertMessage): Promise<Message> {
    const [newMessage] = await db
      .insert(messages)
      .values(message)
      .returning();
    return newMessage;
  }

  async updateMessage(id: string, message: Partial<InsertMessage>, userId: string): Promise<Message | undefined> {
    const [updated] = await db
      .update(messages)
      .set({ ...message, updatedAt: new Date() })
      .where(and(eq(messages.id, id), eq(messages.userId, userId)))
      .returning();
    return updated || undefined;
  }

  async deleteMessage(id: string, userId: string): Promise<boolean> {
    // Prima cancella tutti i feedback associati al messaggio per evitare constraint violation
    await db
      .delete(emailFeedbacks)
      .where(and(eq(emailFeedbacks.messageId, id), eq(emailFeedbacks.userId, userId)));
    
    // Cancella anche tutti i dati di training associati al messaggio
    await db
      .delete(emailTrainingSelections)
      .where(and(eq(emailTrainingSelections.messageId, id), eq(emailTrainingSelections.userId, userId)));
    
    // Poi cancella il messaggio
    const result = await db
      .delete(messages)
      .where(and(eq(messages.id, id), eq(messages.userId, userId)));
    return (result.rowCount || 0) > 0;
  }

  async getUnreadMessages(userId: string): Promise<Message[]> {
    return await db
      .select()
      .from(messages)
      .where(and(eq(messages.userId, userId), eq(messages.status, 'unread')))
      .orderBy(desc(messages.receivedAt));
  }

  async markMessageAsRead(id: string, userId: string): Promise<Message | undefined> {
    const [updated] = await db
      .update(messages)
      .set({ status: 'read', updatedAt: new Date() })
      .where(and(eq(messages.id, id), eq(messages.userId, userId)))
      .returning();
    return updated || undefined;
  }

  async backfillThreadIds(userId: string): Promise<{updated: number, errors: number, total: number}> {
    console.log('[BACKFILL] Starting thread ID backfill for user:', userId);
    
    // Get all messages for the user
    const allMessages = await db
      .select()
      .from(messages)
      .where(eq(messages.userId, userId))
      .orderBy(asc(messages.receivedAt));

    console.log(`[BACKFILL] Found ${allMessages.length} messages to process`);

    let updated = 0;
    let errors = 0;
    const total = allMessages.length;

    for (const message of allMessages) {
      try {
        // Extract threading headers from message metadata or direct fields
        const headers = {
          messageId: message.messageId || undefined,
          inReplyTo: message.inReplyTo || undefined,
          references: message.references ? message.references : [],
          subject: message.subject || undefined
        };

        // Use ThreadingService to calculate new thread ID with normalized logic
        const threadingInfo = ThreadingService.extractThreadingInfo(headers);
        const newThreadId = threadingInfo.threadId;

        // Only update if thread ID changed
        if (message.threadId !== newThreadId) {
          await db
            .update(messages)
            .set({ 
              threadId: newThreadId,
              inReplyTo: threadingInfo.inReplyTo,
              references: threadingInfo.references,
              updatedAt: new Date() 
            })
            .where(eq(messages.id, message.id));

          updated++;
          console.log(`[BACKFILL] Updated message ${message.id}: ${message.threadId} -> ${newThreadId}`);
        }
      } catch (error) {
        errors++;
        console.error(`[BACKFILL] Error processing message ${message.id}:`, error);
      }
    }

    const result = { updated, errors, total };
    console.log('[BACKFILL] Completed:', result);
    return result;
  }

  // Proposals
  async getProposals(userId: string, organizationId: string): Promise<Proposal[]> {
    return await db
      .select()
      .from(proposals)
      .where(and(
        eq(proposals.userId, userId),
        eq(proposals.organizationId, organizationId)
      ))
      .orderBy(desc(proposals.createdAt));
  }

  async getProposal(id: string, userId: string, organizationId: string): Promise<Proposal | undefined> {
    const [proposal] = await db
      .select()
      .from(proposals)
      .where(and(
        eq(proposals.id, id),
        eq(proposals.userId, userId),
        eq(proposals.organizationId, organizationId)
      ));
    return proposal || undefined;
  }

  async getProposalsByMessage(messageId: string, userId: string): Promise<Proposal[]> {
    return await db
      .select()
      .from(proposals)
      .where(and(
        eq(proposals.messageId, messageId),
        eq(proposals.userId, userId)
      ))
      .orderBy(desc(proposals.createdAt));
  }

  async createProposal(proposal: InsertProposal): Promise<Proposal> {
    const [newProposal] = await db
      .insert(proposals)
      .values(proposal)
      .returning();
    return newProposal;
  }

  async updateProposal(id: string, proposalUpdate: Partial<InsertProposal>, userId: string, organizationId: string): Promise<Proposal | undefined> {
    const [updated] = await db
      .update(proposals)
      .set({ ...proposalUpdate, updatedAt: new Date() })
      .where(and(
        eq(proposals.id, id),
        eq(proposals.userId, userId),
        eq(proposals.organizationId, organizationId)
      ))
      .returning();
    return updated || undefined;
  }

  async deleteProposal(id: string, userId: string, organizationId: string): Promise<boolean> {
    const result = await db
      .delete(proposals)
      .where(and(
        eq(proposals.id, id),
        eq(proposals.userId, userId),
        eq(proposals.organizationId, organizationId)
      ));
    return result.rowCount ? result.rowCount > 0 : false;
  }

  // Email Feedbacks
  async createEmailFeedback(feedback: InsertEmailFeedback): Promise<EmailFeedback> {
    const [created] = await db
      .insert(emailFeedbacks)
      .values(feedback)
      .returning();
    return created;
  }

  async getEmailFeedbacks(userId: string, organizationId: string): Promise<EmailFeedback[]> {
    return await db
      .select()
      .from(emailFeedbacks)
      .where(and(
        eq(emailFeedbacks.userId, userId),
        eq(emailFeedbacks.organizationId, organizationId)
      ))
      .orderBy(desc(emailFeedbacks.createdAt));
  }

  async getFeedbacksByMessage(messageId: string): Promise<EmailFeedback[]> {
    return await db
      .select()
      .from(emailFeedbacks)
      .where(eq(emailFeedbacks.messageId, messageId))
      .orderBy(desc(emailFeedbacks.createdAt));
  }

  // Custom Feedback Reasons
  async createCustomFeedbackReason(reason: InsertCustomFeedbackReason): Promise<CustomFeedbackReason> {
    const [created] = await db
      .insert(customFeedbackReasons)
      .values(reason)
      .returning();
    return created;
  }

  async getCustomFeedbackReasons(userId: string, organizationId: string): Promise<CustomFeedbackReason[]> {
    return await db
      .select()
      .from(customFeedbackReasons)
      .where(and(
        eq(customFeedbackReasons.userId, userId),
        eq(customFeedbackReasons.organizationId, organizationId)
      ))
      .orderBy(desc(customFeedbackReasons.usageCount), desc(customFeedbackReasons.createdAt));
  }

  async findOrCreateCustomFeedbackReason(userId: string, organizationId: string, reasonText: string): Promise<CustomFeedbackReason> {
    // Use atomic UPSERT with ON CONFLICT to handle race conditions
    const [result] = await db
      .insert(customFeedbackReasons)
      .values({
        userId,
        organizationId,
        reason: reasonText,
        usageCount: 1,
        createdAt: new Date(),
        updatedAt: new Date()
      })
      .onConflictDoUpdate({
        target: [customFeedbackReasons.organizationId, customFeedbackReasons.userId, customFeedbackReasons.reason],
        set: {
          usageCount: sql`${customFeedbackReasons.usageCount} + 1`,
          updatedAt: new Date()
        }
      })
      .returning();
    
    return result;
  }

  async incrementCustomFeedbackReasonUsage(id: string): Promise<CustomFeedbackReason | undefined> {
    const [updated] = await db
      .update(customFeedbackReasons)
      .set({ 
        usageCount: sql`${customFeedbackReasons.usageCount} + 1`,
        updatedAt: new Date()
      })
      .where(eq(customFeedbackReasons.id, id))
      .returning();
    return updated || undefined;
  }

  // Comments
  async getComments(userId: string): Promise<Comment[]> {
    return await db
      .select()
      .from(comments)
      .where(eq(comments.userId, userId))
      .orderBy(desc(comments.createdAt));
  }

  async getCommentsByProject(projectId: string, userId: string): Promise<Comment[]> {
    return await db
      .select()
      .from(comments)
      .where(and(eq(comments.projectId, projectId), eq(comments.userId, userId)))
      .orderBy(asc(comments.createdAt));
  }

  async getCommentsByTask(taskId: string, userId: string): Promise<Comment[]> {
    return await db
      .select()
      .from(comments)
      .where(and(eq(comments.taskId, taskId), eq(comments.userId, userId)))
      .orderBy(asc(comments.createdAt));
  }

  async getCommentsByMessage(messageId: string, userId: string): Promise<Comment[]> {
    return await db
      .select()
      .from(comments)
      .where(and(eq(comments.messageId, messageId), eq(comments.userId, userId)))
      .orderBy(asc(comments.createdAt));
  }

  async getComment(id: string, userId: string): Promise<Comment | undefined> {
    const [comment] = await db
      .select()
      .from(comments)
      .where(and(eq(comments.id, id), eq(comments.userId, userId)));
    return comment || undefined;
  }

  async createComment(comment: InsertComment): Promise<Comment> {
    const [newComment] = await db
      .insert(comments)
      .values(comment)
      .returning();
    return newComment;
  }

  async updateComment(id: string, comment: Partial<InsertComment>, userId: string): Promise<Comment | undefined> {
    const [updated] = await db
      .update(comments)
      .set({ ...comment, updatedAt: new Date() })
      .where(and(eq(comments.id, id), eq(comments.userId, userId)))
      .returning();
    return updated || undefined;
  }

  async deleteComment(id: string, userId: string): Promise<boolean> {
    const result = await db
      .delete(comments)
      .where(and(eq(comments.id, id), eq(comments.userId, userId)));
    return (result.rowCount || 0) > 0;
  }

  // Email Configs
  async getEmailConfigs(userId: string): Promise<EmailConfig[]> {
    return await db
      .select()
      .from(emailConfigs)
      .where(eq(emailConfigs.userId, userId))
      .orderBy(desc(emailConfigs.updatedAt));
  }

  async getEmailConfig(id: string, userId: string): Promise<EmailConfig | undefined> {
    const [config] = await db
      .select()
      .from(emailConfigs)
      .where(and(eq(emailConfigs.id, id), eq(emailConfigs.userId, userId)));
    return config || undefined;
  }

  async getActiveEmailConfig(userId: string): Promise<EmailConfig | undefined> {
    const [config] = await db
      .select()
      .from(emailConfigs)
      .where(and(eq(emailConfigs.userId, userId), eq(emailConfigs.isActive, true)))
      .orderBy(desc(emailConfigs.updatedAt));
    return config || undefined;
  }

  async createEmailConfig(config: InsertEmailConfig): Promise<EmailConfig> {
    const [newConfig] = await db
      .insert(emailConfigs)
      .values(config)
      .returning();
    return newConfig;
  }

  async updateEmailConfig(id: string, config: Partial<InsertEmailConfig>, userId: string): Promise<EmailConfig | undefined> {
    const [updated] = await db
      .update(emailConfigs)
      .set({ ...config, updatedAt: new Date() })
      .where(and(eq(emailConfigs.id, id), eq(emailConfigs.userId, userId)))
      .returning();
    return updated || undefined;
  }

  async deleteEmailConfig(id: string, userId: string): Promise<boolean> {
    const result = await db
      .delete(emailConfigs)
      .where(and(eq(emailConfigs.id, id), eq(emailConfigs.userId, userId)));
    return (result.rowCount || 0) > 0;
  }

  async deactivateAllEmailConfigs(userId: string): Promise<void> {
    await db
      .update(emailConfigs)
      .set({ isActive: false, updatedAt: new Date() })
      .where(eq(emailConfigs.userId, userId));
  }

  // Rate Agreements
  async getRateAgreements(userId: string): Promise<RateAgreement[]> {
    return await db
      .select()
      .from(rateAgreements)
      .where(eq(rateAgreements.userId, userId))
      .orderBy(desc(rateAgreements.priority), desc(rateAgreements.updatedAt));
  }

  async getRateAgreement(id: string, userId: string): Promise<RateAgreement | undefined> {
    const [agreement] = await db
      .select()
      .from(rateAgreements)
      .where(and(eq(rateAgreements.id, id), eq(rateAgreements.userId, userId)));
    return agreement || undefined;
  }

  async createRateAgreement(agreement: InsertRateAgreement): Promise<RateAgreement> {
    const [newAgreement] = await db
      .insert(rateAgreements)
      .values(agreement)
      .returning();
    return newAgreement;
  }

  async updateRateAgreement(id: string, agreement: Partial<InsertRateAgreement>, userId: string): Promise<RateAgreement | undefined> {
    const [updated] = await db
      .update(rateAgreements)
      .set({ ...agreement, updatedAt: new Date() })
      .where(and(eq(rateAgreements.id, id), eq(rateAgreements.userId, userId)))
      .returning();
    return updated || undefined;
  }

  async deleteRateAgreement(id: string, userId: string): Promise<boolean> {
    const result = await db
      .delete(rateAgreements)
      .where(and(eq(rateAgreements.id, id), eq(rateAgreements.userId, userId)));
    return (result.rowCount || 0) > 0;
  }

  async getActiveRateAgreements(userId: string): Promise<RateAgreement[]> {
    const now = new Date();
    return await db
      .select()
      .from(rateAgreements)
      .where(
        and(
          eq(rateAgreements.userId, userId),
          eq(rateAgreements.isActive, true),
          sql`${rateAgreements.validFrom} <= ${now}`,
          sql`(${rateAgreements.validTo} IS NULL OR ${rateAgreements.validTo} >= ${now})`
        )
      )
      .orderBy(desc(rateAgreements.priority));
  }

  async resolveRateForContext(
    userId: string, 
    context: { partnerId?: string; projectId?: string; taskId?: string; taskType?: string; humanResourceId?: string }
  ): Promise<RateAgreement | undefined> {
    // Stessa regola dell'ordine da timesheet (server/timesheet-order.ts): accordi attivi oggi, per priorità.
    return matchRateAgreement(await this.getActiveRateAgreements(userId), context);
  }

  async createSalesOrderFromTimesheet(
    plan: TimesheetOrderPlan,
    owner: { userId: string; organizationId: string },
  ): Promise<{ order: SalesOrder; items: SalesOrderItem[] }> {
    return await db.transaction(async (tx) => {
      const year = new Date().getFullYear();
      const counted = await tx
        .select({ count: sql<number>`count(*)` })
        .from(salesOrders)
        .where(and(eq(salesOrders.userId, owner.userId), sql`EXTRACT(YEAR FROM issue_date) = ${year}`));
      const orderNumber = `OV-${year}-${String(Number(counted[0]?.count || 0) + 1).padStart(3, '0')}`;

      // salesOrders ha tipo implicito any nello schema (riferimenti ciclici preesistenti): riga tipizzata qui.
      const insertedOrders: unknown = await tx
        .insert(salesOrders)
        .values({
          userId: owner.userId,
          organizationId: owner.organizationId,
          partnerId: plan.partnerId,
          orderNumber,
          description: plan.description,
          subtotal: plan.subtotal,
          taxes: plan.taxes,
          total: plan.total,
          currency: plan.currency,
          issueDate: new Date(),
          dueDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
          status: "draft",
          isBillable: true,
        })
        .returning();
      const order = (insertedOrders as SalesOrder[])[0];

      const items: SalesOrderItem[] = [];
      for (const line of plan.lines) {
        const [item] = await tx
          .insert(salesOrderItems)
          .values({
            salesOrderId: order.id,
            lineNumber: line.lineNumber,
            itemType: "service",
            description: line.description,
            quantity: line.quantity,
            unitOfMeasure: "ore",
            unitPrice: line.unitPrice,
            discountPercent: "0",
            lineTotal: line.lineTotal,
            projectId: line.projectId,
            taskId: line.taskId,
            humanResourceId: line.humanResourceId,
            workDate: line.workDate,
            timeEntryIds: line.timeEntryIds,
            notes: line.notes,
          })
          .returning();
        items.push(item);

        // Collega le ore alla riga solo se ancora libere: con due conversioni concorrenti una sola vince.
        const linked = await tx
          .update(timeEntries)
          .set({ salesOrderItemId: item.id, updatedAt: new Date() })
          .where(and(
            inArray(timeEntries.id, line.timeEntryIds),
            eq(timeEntries.userId, owner.userId),
            eq(timeEntries.organizationId, owner.organizationId),
            isNull(timeEntries.salesOrderItemId),
            // Voce 413: solo ore fatturabili e ancora approvate al momento della scrittura.
            eq(timeEntries.isBillable, true),
            eq(timeEntries.approvalStatus, "approved"),
          ))
          .returning({ id: timeEntries.id });
        if (linked.length !== line.timeEntryIds.length) {
          const ok = new Set(linked.map((r) => r.id));
          throw new TimeEntriesAlreadyOrderedError(line.timeEntryIds.filter((id) => !ok.has(id)));
        }
      }
      return { order, items };
    });
  }

  // Human Resources
  async getHumanResources(userId: string): Promise<HumanResource[]> {
    return await db.select().from(humanResources)
      .where(eq(humanResources.userId, userId))
      .orderBy(desc(humanResources.createdAt));
  }

  async getHumanResource(id: string, userId: string): Promise<HumanResource | undefined> {
    const [resource] = await db.select().from(humanResources)
      .where(and(eq(humanResources.id, id), eq(humanResources.userId, userId)));
    return resource || undefined;
  }

  async createHumanResource(resource: InsertHumanResource): Promise<HumanResource> {
    const [newResource] = await db
      .insert(humanResources)
      .values(resource)
      .returning();
    return newResource;
  }

  async updateHumanResource(id: string, resource: Partial<InsertHumanResource>, userId: string): Promise<HumanResource | undefined> {
    const [updatedResource] = await db
      .update(humanResources)
      .set({ ...resource, updatedAt: new Date() })
      .where(and(eq(humanResources.id, id), eq(humanResources.userId, userId)))
      .returning();
    return updatedResource || undefined;
  }

  async deleteHumanResource(id: string, userId: string): Promise<boolean> {
    const result = await db
      .delete(humanResources)
      .where(and(eq(humanResources.id, id), eq(humanResources.userId, userId)));
    return (result.rowCount || 0) > 0;
  }

  async getHumanResourceByLinkedUser(userId: string, linkedUserId: string): Promise<HumanResource | undefined> {
    const [resource] = await db.select().from(humanResources)
      .where(and(
        eq(humanResources.userId, userId),
        eq(humanResources.linkedUserId, linkedUserId)
      ));
    return resource || undefined;
  }

  async getSkillCatalog(organizationId: string): Promise<SkillCatalog[]> {
    return await db.select().from(skillCatalog)
      .where(eq(skillCatalog.organizationId, organizationId))
      .orderBy(asc(skillCatalog.sortOrder), asc(skillCatalog.name));
  }

  async createSkillCatalogEntry(entry: InsertSkillCatalog): Promise<SkillCatalog> {
    const [created] = await db.insert(skillCatalog).values(entry).returning();
    return created;
  }

  async updateSkillCatalogEntry(id: string, data: Partial<InsertSkillCatalog>): Promise<SkillCatalog | undefined> {
    const [updated] = await db.update(skillCatalog)
      .set(data)
      .where(eq(skillCatalog.id, id))
      .returning();
    return updated || undefined;
  }

  async deleteSkillCatalogEntry(id: string): Promise<boolean> {
    await db.update(skillCatalog).set({ parentId: null }).where(eq(skillCatalog.parentId, id));
    const result = await db.delete(skillCatalog).where(eq(skillCatalog.id, id));
    return (result.rowCount || 0) > 0;
  }

  async getResourceSkills(humanResourceId: string): Promise<ResourceSkill[]> {
    return await db.select().from(resourceSkills)
      .where(eq(resourceSkills.humanResourceId, humanResourceId))
      .orderBy(desc(resourceSkills.isPrimary), asc(resourceSkills.skillName));
  }

  async createResourceSkill(skill: InsertResourceSkill): Promise<ResourceSkill> {
    const [created] = await db.insert(resourceSkills).values(skill).returning();
    return created;
  }

  async deleteResourceSkill(id: string): Promise<boolean> {
    const result = await db.delete(resourceSkills).where(eq(resourceSkills.id, id));
    return (result.rowCount || 0) > 0;
  }

  async getResourceAvailability(humanResourceId: string): Promise<ResourceAvailability[]> {
    return await db.select().from(resourceAvailability)
      .where(eq(resourceAvailability.humanResourceId, humanResourceId))
      .orderBy(desc(resourceAvailability.effectiveFrom));
  }

  async createResourceAvailability(availability: InsertResourceAvailability): Promise<ResourceAvailability> {
    const [created] = await db.insert(resourceAvailability).values(availability).returning();
    return created;
  }

  async updateResourceAvailability(id: string, data: Partial<InsertResourceAvailability>): Promise<ResourceAvailability | undefined> {
    const [updated] = await db.update(resourceAvailability)
      .set(data)
      .where(eq(resourceAvailability.id, id))
      .returning();
    return updated || undefined;
  }

  async deleteResourceAvailability(id: string): Promise<boolean> {
    const result = await db.delete(resourceAvailability).where(eq(resourceAvailability.id, id));
    return (result.rowCount || 0) > 0;
  }

  async getTaskRequiredSkills(taskId: string): Promise<TaskRequiredSkill[]> {
    return await db.select().from(taskRequiredSkills)
      .where(eq(taskRequiredSkills.taskId, taskId))
      .orderBy(asc(taskRequiredSkills.skillName));
  }

  async createTaskRequiredSkill(skill: InsertTaskRequiredSkill): Promise<TaskRequiredSkill> {
    const [created] = await db.insert(taskRequiredSkills).values(skill).returning();
    return created;
  }

  async deleteTaskRequiredSkill(id: string): Promise<boolean> {
    const result = await db.delete(taskRequiredSkills).where(eq(taskRequiredSkills.id, id));
    return (result.rowCount || 0) > 0;
  }

  async getTaskRequiredSkillsByOrganization(organizationId: string): Promise<TaskRequiredSkill[]> {
    return await db.select().from(taskRequiredSkills)
      .where(eq(taskRequiredSkills.organizationId, organizationId))
      .orderBy(asc(taskRequiredSkills.skillName));
  }

  // SAP Systems
  async getSapSystems(userId: string): Promise<SapSystem[]> {
    return await db.select({
      id: sapSystems.id,
      userId: sapSystems.userId,
      organizationId: sapSystems.organizationId,
      partnerId: sapSystems.partnerId,
      projectId: sapSystems.projectId,
      name: sapSystems.name,
      description: sapSystems.description,
      systemType: sapSystems.systemType,
      status: sapSystems.status,
      serverHost: sapSystems.serverHost,
      systemNumber: sapSystems.systemNumber,
      applicationServerPort: sapSystems.applicationServerPort,
      messageServerPort: sapSystems.messageServerPort,
      landscape: sapSystems.landscape,
      sapReleaseVersion: sapSystems.sapReleaseVersion,
      kernelVersion: sapSystems.kernelVersion,
      notes: sapSystems.notes,
      isActive: sapSystems.isActive,
      vpnConnectionId: sapSystems.vpnConnectionId,
      createdAt: sapSystems.createdAt,
      updatedAt: sapSystems.updatedAt,
      partner: {
        id: partners.id,
        name: partners.name,
        company: partners.company,
        type: partners.type,
      }
    })
    .from(sapSystems)
    .leftJoin(partners, eq(sapSystems.partnerId, partners.id))
    .where(eq(sapSystems.userId, userId))
    .orderBy(desc(sapSystems.createdAt));
  }

  async getSapSystemsByPartner(partnerId: string, userId: string): Promise<SapSystem[]> {
    return await db.select().from(sapSystems)
      .where(and(
        eq(sapSystems.partnerId, partnerId),
        eq(sapSystems.userId, userId)
      ))
      .orderBy(desc(sapSystems.createdAt));
  }

  async getSapSystem(id: string, userId: string): Promise<SapSystem | undefined> {
    const [system] = await db.select().from(sapSystems)
      .where(and(eq(sapSystems.id, id), eq(sapSystems.userId, userId)));
    return system || undefined;
  }

  async createSapSystem(system: InsertSapSystem): Promise<SapSystem> {
    const [newSystem] = await db
      .insert(sapSystems)
      .values(system)
      .returning();
    return newSystem;
  }

  async updateSapSystem(id: string, system: Partial<InsertSapSystem>, userId: string): Promise<SapSystem | undefined> {
    const [updatedSystem] = await db
      .update(sapSystems)
      .set({ ...system, updatedAt: new Date() })
      .where(and(eq(sapSystems.id, id), eq(sapSystems.userId, userId)))
      .returning();
    return updatedSystem || undefined;
  }

  async deleteSapSystem(id: string, userId: string): Promise<boolean> {
    const result = await db
      .delete(sapSystems)
      .where(and(eq(sapSystems.id, id), eq(sapSystems.userId, userId)));
    return (result.rowCount || 0) > 0;
  }

  // SAP System Credentials
  async getSapSystemCredentials(sapSystemId: string, userId: string): Promise<SapSystemCredentials[]> {
    return await db.select().from(sapSystemCredentials)
      .where(and(
        eq(sapSystemCredentials.sapSystemId, sapSystemId),
        eq(sapSystemCredentials.userId, userId)
      ))
      .orderBy(desc(sapSystemCredentials.createdAt));
  }

  async getSapSystemCredential(id: string, userId: string): Promise<SapSystemCredentials | undefined> {
    const [credential] = await db.select().from(sapSystemCredentials)
      .where(and(eq(sapSystemCredentials.id, id), eq(sapSystemCredentials.userId, userId)));
    return credential || undefined;
  }

  async createSapSystemCredential(credential: InsertSapSystemCredentials): Promise<SapSystemCredentials> {
    const [newCredential] = await db
      .insert(sapSystemCredentials)
      .values(credential)
      .returning();
    return newCredential;
  }

  async updateSapSystemCredential(id: string, credential: Partial<InsertSapSystemCredentials>, userId: string): Promise<SapSystemCredentials | undefined> {
    const [updatedCredential] = await db
      .update(sapSystemCredentials)
      .set({ ...credential, updatedAt: new Date() })
      .where(and(eq(sapSystemCredentials.id, id), eq(sapSystemCredentials.userId, userId)))
      .returning();
    return updatedCredential || undefined;
  }

  async deleteSapSystemCredential(id: string, userId: string): Promise<boolean> {
    const result = await db
      .delete(sapSystemCredentials)
      .where(and(eq(sapSystemCredentials.id, id), eq(sapSystemCredentials.userId, userId)));
    return (result.rowCount || 0) > 0;
  }

  async getActiveSapSystemCredentials(sapSystemId: string, userId: string): Promise<SapSystemCredentials[]> {
    return await db.select().from(sapSystemCredentials)
      .where(and(
        eq(sapSystemCredentials.sapSystemId, sapSystemId),
        eq(sapSystemCredentials.userId, userId),
        eq(sapSystemCredentials.isActive, true)
      ))
      .orderBy(desc(sapSystemCredentials.createdAt));
  }

  // VPN Connections
  async getVpnConnections(userId: string): Promise<VpnConnection[]> {
    return await db.select().from(vpnConnections)
      .where(eq(vpnConnections.userId, userId))
      .orderBy(desc(vpnConnections.createdAt));
  }

  async getVpnConnectionsByPartner(partnerId: string, userId: string): Promise<VpnConnection[]> {
    return await db.select().from(vpnConnections)
      .where(and(
        eq(vpnConnections.partnerId, partnerId),
        eq(vpnConnections.userId, userId)
      ))
      .orderBy(desc(vpnConnections.createdAt));
  }

  async getVpnConnection(id: string, userId: string): Promise<VpnConnection | undefined> {
    const [connection] = await db.select().from(vpnConnections)
      .where(and(eq(vpnConnections.id, id), eq(vpnConnections.userId, userId)));
    return connection || undefined;
  }

  async createVpnConnection(connection: InsertVpnConnection, userId: string): Promise<VpnConnection> {
    const [newConnection] = await db
      .insert(vpnConnections)
      .values([{ ...connection, userId }])
      .returning();
    return newConnection;
  }

  async updateVpnConnection(id: string, connection: Partial<InsertVpnConnection>, userId: string): Promise<VpnConnection | undefined> {
    const [updatedConnection] = await db
      .update(vpnConnections)
      .set({ ...connection, updatedAt: new Date() })
      .where(and(eq(vpnConnections.id, id), eq(vpnConnections.userId, userId)))
      .returning();
    return updatedConnection || undefined;
  }

  async deleteVpnConnection(id: string, userId: string): Promise<boolean> {
    const result = await db
      .delete(vpnConnections)
      .where(and(eq(vpnConnections.id, id), eq(vpnConnections.userId, userId)));
    return (result.rowCount || 0) > 0;
  }

  // VPN Credentials
  async getVpnCredentials(vpnConnectionId: string, userId: string): Promise<VpnCredentials[]> {
    return await db.select().from(vpnCredentials)
      .where(and(
        eq(vpnCredentials.vpnConnectionId, vpnConnectionId),
        eq(vpnCredentials.userId, userId)
      ))
      .orderBy(desc(vpnCredentials.createdAt));
  }

  async getVpnCredential(id: string, userId: string): Promise<VpnCredentials | undefined> {
    const [credential] = await db.select().from(vpnCredentials)
      .where(and(eq(vpnCredentials.id, id), eq(vpnCredentials.userId, userId)));
    return credential || undefined;
  }

  async createVpnCredential(credential: InsertVpnCredentials): Promise<VpnCredentials> {
    const [newCredential] = await db
      .insert(vpnCredentials)
      .values(credential)
      .returning();
    return newCredential;
  }

  async updateVpnCredential(id: string, credential: Partial<InsertVpnCredentials>, userId: string): Promise<VpnCredentials | undefined> {
    const [updatedCredential] = await db
      .update(vpnCredentials)
      .set({ ...credential, updatedAt: new Date() })
      .where(and(eq(vpnCredentials.id, id), eq(vpnCredentials.userId, userId)))
      .returning();
    return updatedCredential || undefined;
  }

  async deleteVpnCredential(id: string, userId: string): Promise<boolean> {
    const result = await db
      .delete(vpnCredentials)
      .where(and(eq(vpnCredentials.id, id), eq(vpnCredentials.userId, userId)));
    return (result.rowCount || 0) > 0;
  }

  async getActiveVpnCredentials(vpnConnectionId: string, userId: string): Promise<VpnCredentials[]> {
    return await db.select().from(vpnCredentials)
      .where(and(
        eq(vpnCredentials.vpnConnectionId, vpnConnectionId),
        eq(vpnCredentials.userId, userId),
        eq(vpnCredentials.isActive, true)
      ))
      .orderBy(desc(vpnCredentials.createdAt));
  }

  // Transport Requests
  async getTransportRequests(userId: string): Promise<TransportRequest[]> {
    return await db.select().from(transportRequests)
      .where(eq(transportRequests.userId, userId))
      .orderBy(desc(transportRequests.createdAt));
  }

  async getTransportRequestsBySapSystem(sapSystemId: string, userId: string): Promise<TransportRequest[]> {
    return await db.select().from(transportRequests)
      .where(and(
        eq(transportRequests.sapSystemId, sapSystemId),
        eq(transportRequests.userId, userId)
      ))
      .orderBy(desc(transportRequests.createdAt));
  }

  async getTransportRequestsByProject(projectId: string, userId: string): Promise<TransportRequest[]> {
    return await db.select().from(transportRequests)
      .where(and(
        eq(transportRequests.projectId, projectId),
        eq(transportRequests.userId, userId)
      ))
      .orderBy(desc(transportRequests.createdAt));
  }

  async getTransportRequest(id: string, userId: string): Promise<TransportRequest | undefined> {
    const [request] = await db.select().from(transportRequests)
      .where(and(eq(transportRequests.id, id), eq(transportRequests.userId, userId)));
    return request || undefined;
  }

  async createTransportRequest(request: InsertTransportRequest): Promise<TransportRequest> {
    const [newRequest] = await db
      .insert(transportRequests)
      .values(request)
      .returning();
    return newRequest;
  }

  async updateTransportRequest(id: string, request: Partial<InsertTransportRequest>, userId: string): Promise<TransportRequest | undefined> {
    const [updatedRequest] = await db
      .update(transportRequests)
      .set({ ...request, updatedAt: new Date() })
      .where(and(eq(transportRequests.id, id), eq(transportRequests.userId, userId)))
      .returning();
    return updatedRequest || undefined;
  }

  async deleteTransportRequest(id: string, userId: string): Promise<boolean> {
    const result = await db
      .delete(transportRequests)
      .where(and(eq(transportRequests.id, id), eq(transportRequests.userId, userId)));
    return (result.rowCount || 0) > 0;
  }

  async getTransportRequestByNumber(requestNumber: string, userId: string): Promise<TransportRequest | undefined> {
    const [request] = await db.select().from(transportRequests)
      .where(and(
        eq(transportRequests.requestNumber, requestNumber),
        eq(transportRequests.userId, userId)
      ));
    return request || undefined;
  }

  // Intervention Documents
  async getInterventionDocuments(userId: string): Promise<InterventionDocument[]> {
    return await db.select().from(interventionDocuments)
      .where(eq(interventionDocuments.userId, userId))
      .orderBy(desc(interventionDocuments.createdAt));
  }

  async getInterventionDocumentsByProject(projectId: string, userId: string): Promise<InterventionDocument[]> {
    return await db.select().from(interventionDocuments)
      .where(and(
        eq(interventionDocuments.projectId, projectId),
        eq(interventionDocuments.userId, userId)
      ))
      .orderBy(desc(interventionDocuments.createdAt));
  }

  async getInterventionDocumentsByTransportRequest(transportRequestId: string, userId: string): Promise<InterventionDocument[]> {
    return await db.select().from(interventionDocuments)
      .where(and(
        eq(interventionDocuments.transportRequestId, transportRequestId),
        eq(interventionDocuments.userId, userId)
      ))
      .orderBy(desc(interventionDocuments.createdAt));
  }

  async getInterventionDocument(id: string, userId: string): Promise<InterventionDocument | undefined> {
    const [document] = await db.select().from(interventionDocuments)
      .where(and(eq(interventionDocuments.id, id), eq(interventionDocuments.userId, userId)));
    return document || undefined;
  }

  async createInterventionDocument(document: InsertInterventionDocument): Promise<InterventionDocument> {
    const [newDocument] = await db
      .insert(interventionDocuments)
      .values(document)
      .returning();
    return newDocument;
  }

  async updateInterventionDocument(id: string, document: Partial<InsertInterventionDocument>, userId: string): Promise<InterventionDocument | undefined> {
    const [updatedDocument] = await db
      .update(interventionDocuments)
      .set({ ...document, updatedAt: new Date() })
      .where(and(eq(interventionDocuments.id, id), eq(interventionDocuments.userId, userId)))
      .returning();
    return updatedDocument || undefined;
  }

  async deleteInterventionDocument(id: string, userId: string): Promise<boolean> {
    const result = await db
      .delete(interventionDocuments)
      .where(and(eq(interventionDocuments.id, id), eq(interventionDocuments.userId, userId)));
    return (result.rowCount || 0) > 0;
  }

  async getInterventionDocumentsByStatus(status: string, userId: string): Promise<InterventionDocument[]> {
    return await db.select().from(interventionDocuments)
      .where(and(
        eq(interventionDocuments.status, status as any),
        eq(interventionDocuments.userId, userId)
      ))
      .orderBy(desc(interventionDocuments.createdAt));
  }

  // System Credentials (unified SAP + VPN)
  async getSystemCredentials(userId: string): Promise<SystemCredentials[]> {
    return await db.select().from(systemCredentials)
      .where(eq(systemCredentials.userId, userId))
      .orderBy(desc(systemCredentials.createdAt));
  }

  async getSystemCredential(id: string, userId: string): Promise<SystemCredentials | undefined> {
    const [credential] = await db.select().from(systemCredentials)
      .where(and(
        eq(systemCredentials.id, id),
        eq(systemCredentials.userId, userId)
      ));
    return credential || undefined;
  }

  async getSystemCredentialsBySystem(systemId: string, systemType: "sap" | "vpn", userId: string): Promise<SystemCredentials[]> {
    return await db.select().from(systemCredentials)
      .where(and(
        eq(systemCredentials.systemId, systemId),
        eq(systemCredentials.systemType, systemType),
        eq(systemCredentials.userId, userId)
      ))
      .orderBy(desc(systemCredentials.createdAt));
  }

  async createSystemCredential(credential: InsertSystemCredentials): Promise<SystemCredentials> {
    const [newCredential] = await db
      .insert(systemCredentials)
      .values(credential)
      .returning();
    return newCredential;
  }

  async updateSystemCredential(id: string, credential: Partial<InsertSystemCredentials>, userId: string): Promise<SystemCredentials | undefined> {
    const [updated] = await db
      .update(systemCredentials)
      .set({ ...credential, updatedAt: new Date() })
      .where(and(
        eq(systemCredentials.id, id),
        eq(systemCredentials.userId, userId)
      ))
      .returning();
    return updated || undefined;
  }

  async deleteSystemCredential(id: string, userId: string): Promise<boolean> {
    const result = await db
      .delete(systemCredentials)
      .where(and(
        eq(systemCredentials.id, id),
        eq(systemCredentials.userId, userId)
      ));
    return (result.rowCount || 0) > 0;
  }

  // VPN Software (Master Data) 
  async getVpnSoftware(): Promise<VpnSoftware[]> {
    return await db.select().from(vpnSoftware)
      .where(eq(vpnSoftware.isActive, true))
      .orderBy(asc(vpnSoftware.vendor), asc(vpnSoftware.name));
  }

  async getVpnSoftwareById(id: string): Promise<VpnSoftware | undefined> {
    const [software] = await db.select().from(vpnSoftware)
      .where(eq(vpnSoftware.id, id));
    return software || undefined;
  }

  async createVpnSoftware(insertSoftware: InsertVpnSoftware): Promise<VpnSoftware> {
    const [software] = await db
      .insert(vpnSoftware)
      .values(insertSoftware)
      .returning();
    return software;
  }

  async updateVpnSoftware(id: string, softwareData: Partial<InsertVpnSoftware>): Promise<VpnSoftware | undefined> {
    const [software] = await db
      .update(vpnSoftware)
      .set(softwareData)
      .where(eq(vpnSoftware.id, id))
      .returning();
    return software || undefined;
  }

  async deleteVpnSoftware(id: string): Promise<boolean> {
    const result = await db
      .delete(vpnSoftware)
      .where(eq(vpnSoftware.id, id));
    return (result.rowCount || 0) > 0;
  }

  // VPN Systems
  async getVpnSystems(userId: string): Promise<VpnSystems[]> {
    // vpnSoftwareId ora è il methodId del probe (testo): niente più join sul
    // catalogo statico, nome/vendor risolti dal catalogo condiviso Hub Up.
    const rows = await db.select({
      id: vpnSystems.id,
      name: vpnSystems.name,
      serverHost: vpnSystems.serverHost,
      serverPort: vpnSystems.serverPort,
      status: vpnSystems.status,
      description: vpnSystems.description,
      partnerId: vpnSystems.partnerId,
      vpnSoftwareId: vpnSystems.vpnSoftwareId,
      userId: vpnSystems.userId,
      username: vpnSystems.username,
      connectionProfile: vpnSystems.connectionProfile,
      configNotes: vpnSystems.configNotes,
      autoStart: vpnSystems.autoStart,
      notes: vpnSystems.notes,
      createdAt: vpnSystems.createdAt,
      updatedAt: vpnSystems.updatedAt,
      lastConnected: vpnSystems.lastConnected,
      partner: {
        id: partners.id,
        name: partners.name,
        company: partners.company
      },
    })
    .from(vpnSystems)
    .leftJoin(partners, eq(vpnSystems.partnerId, partners.id))
    .where(eq(vpnSystems.userId, userId))
    .orderBy(desc(vpnSystems.createdAt));

    return rows.map((r: any) => {
      const meta = resolveVpnMethod(r.vpnSoftwareId);
      return {
        ...r,
        vpnSoftware: r.vpnSoftwareId
          ? { id: r.vpnSoftwareId, name: meta.name, vendor: meta.vendor, iconUrl: null }
          : null,
      };
    }) as unknown as VpnSystems[];
  }

  async getVpnSystemsByPartner(partnerId: string, userId: string): Promise<VpnSystems[]> {
    return await db.select().from(vpnSystems)
      .where(and(eq(vpnSystems.partnerId, partnerId), eq(vpnSystems.userId, userId)))
      .orderBy(desc(vpnSystems.createdAt));
  }

  async getVpnSystem(id: string, userId: string): Promise<VpnSystems | undefined> {
    const [system] = await db.select().from(vpnSystems)
      .where(and(eq(vpnSystems.id, id), eq(vpnSystems.userId, userId)));
    return system || undefined;
  }

  async createVpnSystem(insertSystem: InsertVpnSystems): Promise<VpnSystems> {
    const [system] = await db
      .insert(vpnSystems)
      .values(insertSystem)
      .returning();
    return system;
  }

  async updateVpnSystem(id: string, systemData: Partial<InsertVpnSystems>, userId: string): Promise<VpnSystems | undefined> {
    const [system] = await db
      .update(vpnSystems)
      .set(systemData)
      .where(and(eq(vpnSystems.id, id), eq(vpnSystems.userId, userId)))
      .returning();
    return system || undefined;
  }

  async deleteVpnSystem(id: string, userId: string): Promise<boolean> {
    const result = await db
      .delete(vpnSystems)
      .where(and(eq(vpnSystems.id, id), eq(vpnSystems.userId, userId)));
    return (result.rowCount || 0) > 0;
  }

  // Discovery VPN Software Methods
  async getDiscoveredVpnSoftware(userId: string): Promise<DiscoveredVpnSoftware[]> {
    return await db.select().from(discoveredVpnSoftware)
      .where(eq(discoveredVpnSoftware.userId, userId));
  }

  async getDiscoveredVpnSoftwareById(id: string, userId: string): Promise<DiscoveredVpnSoftware | undefined> {
    const [software] = await db.select().from(discoveredVpnSoftware)
      .where(and(eq(discoveredVpnSoftware.id, id), eq(discoveredVpnSoftware.userId, userId)));
    return software || undefined;
  }

  async createDiscoveredVpnSoftware(software: InsertDiscoveredVpnSoftware): Promise<DiscoveredVpnSoftware> {
    const [newSoftware] = await db
      .insert(discoveredVpnSoftware)
      .values(software)
      .returning();
    return newSoftware;
  }

  async updateDiscoveredVpnSoftware(id: string, software: Partial<InsertDiscoveredVpnSoftware>, userId: string): Promise<DiscoveredVpnSoftware | undefined> {
    const [updatedSoftware] = await db
      .update(discoveredVpnSoftware)
      .set({ ...software, updatedAt: new Date() })
      .where(and(eq(discoveredVpnSoftware.id, id), eq(discoveredVpnSoftware.userId, userId)))
      .returning();
    return updatedSoftware || undefined;
  }

  async deleteDiscoveredVpnSoftware(id: string, userId: string): Promise<boolean> {
    const result = await db
      .delete(discoveredVpnSoftware)
      .where(and(eq(discoveredVpnSoftware.id, id), eq(discoveredVpnSoftware.userId, userId)));
    return (result.rowCount || 0) > 0;
  }

  async clearDiscoveredVpnSoftware(userId: string): Promise<boolean> {
    const result = await db
      .delete(discoveredVpnSoftware)
      .where(eq(discoveredVpnSoftware.userId, userId));
    return (result.rowCount || 0) >= 0; // Allow zero rows as success
  }

  // Discovery VPN Configurations Methods
  async getDiscoveredVpnConfigurations(userId: string): Promise<DiscoveredVpnConfiguration[]> {
    return await db.select().from(discoveredVpnConfigurations)
      .where(eq(discoveredVpnConfigurations.userId, userId));
  }

  async getDiscoveredVpnConfigurationsBySoftware(discoveredSoftwareId: string, userId: string): Promise<DiscoveredVpnConfiguration[]> {
    return await db.select().from(discoveredVpnConfigurations)
      .where(and(
        eq(discoveredVpnConfigurations.discoveredSoftwareId, discoveredSoftwareId),
        eq(discoveredVpnConfigurations.userId, userId)
      ));
  }

  async getDiscoveredVpnConfigurationById(id: string, userId: string): Promise<DiscoveredVpnConfiguration | undefined> {
    const [config] = await db.select().from(discoveredVpnConfigurations)
      .where(and(eq(discoveredVpnConfigurations.id, id), eq(discoveredVpnConfigurations.userId, userId)));
    return config || undefined;
  }

  async createDiscoveredVpnConfiguration(config: InsertDiscoveredVpnConfiguration): Promise<DiscoveredVpnConfiguration> {
    const [newConfig] = await db
      .insert(discoveredVpnConfigurations)
      .values(config)
      .returning();
    return newConfig;
  }

  async updateDiscoveredVpnConfiguration(id: string, config: Partial<InsertDiscoveredVpnConfiguration>, userId: string): Promise<DiscoveredVpnConfiguration | undefined> {
    const [updatedConfig] = await db
      .update(discoveredVpnConfigurations)
      .set({ ...config, updatedAt: new Date() })
      .where(and(eq(discoveredVpnConfigurations.id, id), eq(discoveredVpnConfigurations.userId, userId)))
      .returning();
    return updatedConfig || undefined;
  }

  async deleteDiscoveredVpnConfiguration(id: string, userId: string): Promise<boolean> {
    const result = await db
      .delete(discoveredVpnConfigurations)
      .where(and(eq(discoveredVpnConfigurations.id, id), eq(discoveredVpnConfigurations.userId, userId)));
    return (result.rowCount || 0) > 0;
  }

  // Email Verification Tokens
  async createEmailVerificationToken(userId: string, email: string, token: string): Promise<EmailVerificationToken> {
    const expiresAt = new Date();
    expiresAt.setHours(expiresAt.getHours() + 24); // Token expires in 24 hours
    
    const [newToken] = await db
      .insert(emailVerificationTokens)
      .values({
        userId,
        email,
        token,
        expiresAt
      })
      .returning();
    return newToken;
  }

  async getEmailVerificationToken(token: string): Promise<EmailVerificationToken | undefined> {
    const [tokenRecord] = await db.select()
      .from(emailVerificationTokens)
      .where(and(
        eq(emailVerificationTokens.token, token),
        sql`${emailVerificationTokens.verifiedAt} IS NULL` // Not yet verified
      ));
    return tokenRecord || undefined;
  }

  async verifyEmailToken(token: string): Promise<boolean> {
    // Get the token record first
    const [tokenRecord] = await db.select()
      .from(emailVerificationTokens)
      .where(and(
        eq(emailVerificationTokens.token, token),
        sql`${emailVerificationTokens.expiresAt} > NOW()`, // Not expired
        sql`${emailVerificationTokens.verifiedAt} IS NULL` // Not yet verified
      ));

    if (!tokenRecord) {
      return false; // Token not found or already used/expired
    }

    // Update the token as verified
    await db
      .update(emailVerificationTokens)
      .set({ verifiedAt: new Date() })
      .where(eq(emailVerificationTokens.id, tokenRecord.id));

    // Update the user's email as verified
    await db
      .update(users)
      .set({ isEmailVerified: true })
      .where(eq(users.id, tokenRecord.userId));

    return true;
  }

  async deleteExpiredEmailTokens(): Promise<boolean> {
    const result = await db
      .delete(emailVerificationTokens)
      .where(sql`${emailVerificationTokens.expiresAt} < NOW()`);
    return (result.rowCount || 0) > 0;
  }

  // Message Links implementation
  async getLinkedMessages(tableName: string, recordId: string, organizationId: string): Promise<MessageLink[]> {
    return await db.query.messageLinks.findMany({
      where: and(
        eq(messageLinks.linkedTableName, tableName),
        eq(messageLinks.linkedRecordId, recordId),
        eq(messageLinks.organizationId, organizationId)
      ),
      with: {
        message: {
          with: {
            user: {
              columns: {
                id: true,
                firstName: true,
                lastName: true,
                email: true,
              }
            }
          }
        },
        user: {
          columns: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
          }
        }
      },
      orderBy: desc(messageLinks.createdAt),
    });
  }

  async getMessageLinks(messageId: string): Promise<MessageLink[]> {
    return await db.query.messageLinks.findMany({
      where: eq(messageLinks.messageId, messageId),
      with: {
        user: {
          columns: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
          }
        }
      },
      orderBy: desc(messageLinks.createdAt),
    });
  }

  async createMessageLink(link: InsertMessageLink): Promise<MessageLink> {
    let organizationId: string;
    
    // Resolve organizationId from linked entity
    if (link.linkedTableName === 'projects' && link.linkedRecordId) {
      const project = await db.query.projects.findFirst({ 
        where: eq(projects.id, link.linkedRecordId), 
        columns: { organizationId: true } 
      });
      if (!project) throw new Error("Project not found");
      organizationId = project.organizationId;
    } else if (link.linkedTableName === 'tasks' && link.linkedRecordId) {
      const task = await db.query.tasks.findFirst({ 
        where: eq(tasks.id, link.linkedRecordId), 
        columns: { organizationId: true } 
      });
      if (!task) throw new Error("Task not found");
      organizationId = task.organizationId;
    } else if (link.linkedTableName === 'partners' && link.linkedRecordId) {
      const partner = await db.query.partners.findFirst({ 
        where: eq(partners.id, link.linkedRecordId), 
        columns: { organizationId: true } 
      });
      if (!partner) throw new Error("Partner not found");
      organizationId = partner.organizationId;
    } else {
      throw new Error("Cannot resolve organizationId for message link - unsupported linked table or missing linked record");
    }
    
    const [newLink] = await db
      .insert(messageLinks)
      .values({ ...link, organizationId })
      .returning();
    return newLink;
  }

  async updateMessageLink(id: string, updates: Partial<InsertMessageLink>, userId: string): Promise<MessageLink | undefined> {
    const [updated] = await db
      .update(messageLinks)
      .set(updates)
      .where(eq(messageLinks.id, id))
      .returning();
    return updated || undefined;
  }

  async deleteMessageLink(id: string, userId: string): Promise<boolean> {
    const result = await db
      .delete(messageLinks)
      .where(eq(messageLinks.id, id));
    return (result.rowCount || 0) > 0;
  }

  // Email Training Selections Implementation
  // ✅ MODULAR: Get all selections for a message (returns array)
  async getEmailTrainingSelection(messageId: string, userId: string): Promise<EmailTrainingSelection[]> {
    const selections = await db
      .select()
      .from(emailTrainingSelections)
      .where(and(eq(emailTrainingSelections.messageId, messageId), eq(emailTrainingSelections.userId, userId)));
    return selections;
  }

  // ✅ MODULAR: Create individual selection record
  async createEmailTrainingSelection(selection: InsertEmailTrainingSelection): Promise<EmailTrainingSelection> {
    const [newSelection] = await db
      .insert(emailTrainingSelections)
      .values({
        messageId: selection.messageId,
        userId: selection.userId,
        selectionType: selection.selectionType,
        selectedText: selection.selectedText,
        sourceMessageId: selection.sourceMessageId || null,
      })
      .returning();
    return newSelection;
  }


  // ✅ MODULAR: Delete all selections for a message
  async deleteEmailTrainingSelection(messageId: string, userId: string): Promise<boolean> {
    const result = await db
      .delete(emailTrainingSelections)
      .where(and(eq(emailTrainingSelections.messageId, messageId), eq(emailTrainingSelections.userId, userId)));
    return (result.rowCount || 0) > 0;
  }

  // ✅ MODULAR: Delete single selection by ID
  async deleteEmailTrainingSelectionById(selectionId: string): Promise<boolean> {
    const result = await db
      .delete(emailTrainingSelections)
      .where(eq(emailTrainingSelections.id, selectionId));
    return (result.rowCount || 0) > 0;
  }

  async getEmailTrainingSelections(userId: string): Promise<EmailTrainingSelection[]> {
    const selections = await db
      .select()
      .from(emailTrainingSelections)
      .where(eq(emailTrainingSelections.userId, userId));
    return selections;
  }

  // Organization Domains Implementation
  async getOrganizationDomains(organizationId: string): Promise<OrganizationDomain[]> {
    return await db.query.organizationDomains.findMany({
      where: eq(organizationDomains.organizationId, organizationId),
      orderBy: asc(organizationDomains.domain),
    });
  }

  async getOrganizationDomain(id: string): Promise<OrganizationDomain | undefined> {
    const domain = await db.query.organizationDomains.findFirst({
      where: eq(organizationDomains.id, id),
    });
    return domain || undefined;
  }

  async createOrganizationDomain(domain: InsertOrganizationDomain, auditContext?: { userId: string; userAgent?: string; ipAddress?: string }): Promise<OrganizationDomain> {
    const [newDomain] = await db
      .insert(organizationDomains)
      .values(domain)
      .returning();
    
    if (auditContext) {
      await AuditService.logChange('organizationDomains', newDomain.id, 'CREATE', auditContext, undefined, newDomain);
    }
    
    return newDomain;
  }

  async updateOrganizationDomain(id: string, domain: Partial<InsertOrganizationDomain>, auditContext?: { userId: string; userAgent?: string; ipAddress?: string }): Promise<OrganizationDomain | undefined> {
    const oldRecord = auditContext ? await this.getOrganizationDomain(id) : null;
    
    const [updated] = await db
      .update(organizationDomains)
      .set(domain)
      .where(eq(organizationDomains.id, id))
      .returning();
    
    if (updated && auditContext && oldRecord) {
      await AuditService.logChange('organizationDomains', id, 'UPDATE', auditContext, oldRecord, updated);
    }
    
    return updated || undefined;
  }

  async deleteOrganizationDomain(id: string): Promise<boolean> {
    const result = await db
      .delete(organizationDomains)
      .where(eq(organizationDomains.id, id));
    return (result.rowCount || 0) > 0;
  }

  async deleteOrganizationDomains(ids: string[]): Promise<number> {
    if (ids.length === 0) return 0;
    const result = await db
      .delete(organizationDomains)
      .where(sql`${organizationDomains.id} = ANY(${ids})`);
    return result.rowCount || 0;
  }

  // Email Configurations Extended Implementation  
  async getEmailConfigsByOrganization(organizationId: string): Promise<EmailConfig[]> {
    return await db.query.emailConfigs.findMany({
      where: eq(emailConfigs.organizationId, organizationId),
      with: {
        user: {
          columns: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
          }
        }
      },
      orderBy: [asc(emailConfigs.email)],
    });
  }

  // SAP Transport Requests Implementation
  async createSapTransportRequest(request: InsertSapTransportRequest): Promise<SapTransportRequest> {
    const [newRequest] = await db
      .insert(sapTransportRequests)
      .values(request)
      .returning();
    return newRequest;
  }

  async createSapTransportTask(task: InsertSapTransportTask): Promise<SapTransportTask> {
    const [newTask] = await db
      .insert(sapTransportTasks)
      .values(task)
      .returning();
    return newTask;
  }

  async createSapTransportObject(object: InsertSapTransportObject): Promise<SapTransportObject> {
    const [newObject] = await db
      .insert(sapTransportObjects)
      .values(object)
      .returning();
    return newObject;
  }

  async createSapObjectContent(content: InsertSapObjectContent): Promise<SapObjectContent> {
    const [newContent] = await db
      .insert(sapObjectContent)
      .values(content)
      .returning();
    return newContent;
  }

  async getSapTransportRequests(userId: string): Promise<SapTransportRequest[]> {
    const user = await this.getUser(userId);
    if (!user) return [];
    
    const userOrgs = await this.getUserOrganizations(userId);
    const organizationIds = userOrgs.map(org => org.id);
    
    if (organizationIds.length === 0) return [];
    
    return await db.query.sapTransportRequests.findMany({
      where: inArray(sapTransportRequests.organizationId, organizationIds),
      orderBy: desc(sapTransportRequests.createdAt),
    });
  }

  async getSapTransportRequest(id: string, userId: string): Promise<SapTransportRequest | undefined> {
    const userOrgs = await this.getUserOrganizations(userId);
    const organizationIds = userOrgs.map(org => org.id);
    
    if (organizationIds.length === 0) return undefined;
    
    const request = await db.query.sapTransportRequests.findFirst({
      where: and(
        eq(sapTransportRequests.id, id),
        inArray(sapTransportRequests.organizationId, organizationIds)
      ),
    });
    return request || undefined;
  }

  async getSapTransportTasks(requestId: string, userId: string): Promise<SapTransportTask[]> {
    // Verifica prima che la request appartenga all'utente
    const request = await this.getSapTransportRequest(requestId, userId);
    if (!request) return [];
    
    return await db.query.sapTransportTasks.findMany({
      where: eq(sapTransportTasks.requestId, requestId),
      orderBy: asc(sapTransportTasks.taskNumber),
    });
  }

  async getSapTransportObjects(requestId: string, userId: string): Promise<SapTransportObject[]> {
    // Verifica prima che la request appartenga all'utente
    const request = await this.getSapTransportRequest(requestId, userId);
    if (!request) return [];
    
    return await db.query.sapTransportObjects.findMany({
      where: eq(sapTransportObjects.requestId, requestId),
      orderBy: asc(sapTransportObjects.objectName),
    });
  }

  async deleteSapTransportRequest(id: string, userId: string): Promise<boolean> {
    // Verifica che la request appartenga all'utente
    const request = await this.getSapTransportRequest(id, userId);
    if (!request) return false;

    // Elimina in cascata: prima content, poi objects, poi tasks, poi request
    const objects = await db.query.sapTransportObjects.findMany({
      where: eq(sapTransportObjects.requestId, id),
    });
    
    // Elimina contenuti
    for (const obj of objects) {
      await db.delete(sapObjectContent).where(eq(sapObjectContent.objectId, obj.id));
    }
    
    // Elimina oggetti
    await db.delete(sapTransportObjects).where(eq(sapTransportObjects.requestId, id));
    
    // Elimina task
    await db.delete(sapTransportTasks).where(eq(sapTransportTasks.requestId, id));
    
    // Elimina la request
    await db.delete(sapTransportRequests).where(eq(sapTransportRequests.id, id));
    
    return true;
  }

  // ==================== CUSTOM ENTITIES (METADATA SYSTEM) ====================
  
  async getCustomEntities(organizationId: string): Promise<CustomEntity[]> {
    return await db.query.customEntities.findMany({
      where: eq(customEntities.organizationId, organizationId),
      orderBy: asc(customEntities.displayName),
    });
  }

  async getCustomEntity(id: string, organizationId: string): Promise<CustomEntity | undefined> {
    const entity = await db.query.customEntities.findFirst({
      where: and(
        eq(customEntities.id, id),
        eq(customEntities.organizationId, organizationId)
      ),
    });
    return entity || undefined;
  }

  async getCustomEntityBySlug(slug: string, organizationId: string): Promise<CustomEntity | undefined> {
    const entity = await db.query.customEntities.findFirst({
      where: and(
        eq(customEntities.slug, slug),
        eq(customEntities.organizationId, organizationId)
      ),
    });
    return entity || undefined;
  }

  async createCustomEntity(entity: InsertCustomEntity): Promise<CustomEntity> {
    const [created] = await db.insert(customEntities).values(entity).returning();
    return created;
  }

  async updateCustomEntity(
    id: string,
    entity: Partial<InsertCustomEntity>,
    organizationId: string
  ): Promise<CustomEntity | undefined> {
    // Validate existence first
    const existing = await this.getCustomEntity(id, organizationId);
    if (!existing) return undefined;

    const [updated] = await db
      .update(customEntities)
      .set(entity)
      .where(and(
        eq(customEntities.id, id),
        eq(customEntities.organizationId, organizationId)
      ))
      .returning();
    return updated || undefined;
  }

  async deleteCustomEntity(id: string, organizationId: string): Promise<boolean> {
    // Validate existence first
    const existing = await this.getCustomEntity(id, organizationId);
    if (!existing) return false;

    // Cascade delete in transaction: entity -> fields -> values
    await db.transaction(async (tx) => {
      // 1. Delete all custom field values for this entity
      await tx.delete(entityCustomValues).where(
        and(
          eq(entityCustomValues.entityKey, existing.slug),
          eq(entityCustomValues.organizationId, organizationId)
        )
      );

      // 2. Delete all custom fields for this entity
      await tx.delete(customFields).where(
        and(
          eq(customFields.entityId, id),
          eq(customFields.organizationId, organizationId)
        )
      );

      // 3. Delete the entity itself
      await tx.delete(customEntities).where(
        and(
          eq(customEntities.id, id),
          eq(customEntities.organizationId, organizationId)
        )
      );
    });

    return true;
  }

  // ==================== CUSTOM FIELDS (METADATA SYSTEM) ====================

  async getCustomFields(entityId: string, organizationId: string): Promise<CustomField[]> {
    return await db.query.customFields.findMany({
      where: and(
        eq(customFields.entityId, entityId),
        eq(customFields.organizationId, organizationId)
      ),
      orderBy: asc(customFields.displayOrder),
    });
  }

  async getCustomField(id: string, organizationId: string): Promise<CustomField | undefined> {
    const field = await db.query.customFields.findFirst({
      where: and(
        eq(customFields.id, id),
        eq(customFields.organizationId, organizationId)
      ),
    });
    return field || undefined;
  }

  async createCustomField(field: InsertCustomField): Promise<CustomField> {
    const [created] = await db.insert(customFields).values(field).returning();
    return created;
  }

  async updateCustomField(
    id: string,
    field: Partial<InsertCustomField>,
    organizationId: string
  ): Promise<CustomField | undefined> {
    // Validate existence first
    const existing = await this.getCustomField(id, organizationId);
    if (!existing) return undefined;

    const [updated] = await db
      .update(customFields)
      .set(field)
      .where(and(
        eq(customFields.id, id),
        eq(customFields.organizationId, organizationId)
      ))
      .returning();
    return updated || undefined;
  }

  async deleteCustomField(id: string, organizationId: string): Promise<boolean> {
    // Validate existence first
    const existing = await this.getCustomField(id, organizationId);
    if (!existing) return false;

    // Delete the field and its values in transaction
    await db.transaction(async (tx) => {
      // 1. Delete all values for this field
      await tx.delete(entityCustomValues).where(
        and(
          eq(entityCustomValues.fieldId, id),
          eq(entityCustomValues.organizationId, organizationId)
        )
      );

      // 2. Delete the field itself
      await tx.delete(customFields).where(
        and(
          eq(customFields.id, id),
          eq(customFields.organizationId, organizationId)
        )
      );
    });

    return true;
  }

  // ==================== ENTITY CUSTOM VALUES (METADATA SYSTEM) ====================

  async getEntityCustomValues(
    entityKey: string,
    recordId: string,
    organizationId: string
  ): Promise<EntityCustomValue[]> {
    return await db.query.entityCustomValues.findMany({
      where: and(
        eq(entityCustomValues.entityKey, entityKey),
        eq(entityCustomValues.recordId, recordId),
        eq(entityCustomValues.organizationId, organizationId)
      ),
    });
  }

  async setEntityCustomValue(value: InsertEntityCustomValue): Promise<EntityCustomValue> {
    // Normalize JSONB payload: remove undefined keys
    const normalizedValue = {
      ...value,
      value: value.value === undefined ? null : value.value,
    };

    // Remove undefined keys from the value object
    Object.keys(normalizedValue).forEach(key => {
      if (normalizedValue[key as keyof typeof normalizedValue] === undefined) {
        delete normalizedValue[key as keyof typeof normalizedValue];
      }
    });

    // Upsert: INSERT ... ON CONFLICT DO UPDATE
    const [result] = await db
      .insert(entityCustomValues)
      .values(normalizedValue)
      .onConflictDoUpdate({
        target: [
          entityCustomValues.organizationId,
          entityCustomValues.entityKey,
          entityCustomValues.recordId,
          entityCustomValues.fieldId,
        ],
        set: {
          value: normalizedValue.value,
          updatedAt: new Date(),
        },
      })
      .returning();

    return result;
  }

  async deleteEntityCustomValues(
    entityKey: string,
    recordId: string,
    organizationId: string
  ): Promise<boolean> {
    const result = await db.delete(entityCustomValues).where(
      and(
        eq(entityCustomValues.entityKey, entityKey),
        eq(entityCustomValues.recordId, recordId),
        eq(entityCustomValues.organizationId, organizationId)
      )
    );

    return result.rowCount ? result.rowCount > 0 : false;
  }

  // ==================== ENTITY FIELD METADATA ====================

  async getEntityFieldMetadata(entity: string): Promise<EntityFieldMetadata[]> {
    return await db.query.entityFieldMetadata.findMany({
      where: eq(entityFieldMetadata.entity, entity),
      orderBy: asc(entityFieldMetadata.displayOrder),
    });
  }

  async upsertEntityFieldMetadata(metadata: InsertEntityFieldMetadata): Promise<EntityFieldMetadata> {
    const [result] = await db
      .insert(entityFieldMetadata)
      .values(metadata)
      .onConflictDoUpdate({
        target: [entityFieldMetadata.entity, entityFieldMetadata.fieldKey],
        set: {
          label: metadata.label,
          fieldType: metadata.fieldType,
          defaultVisible: metadata.defaultVisible,
          sortable: metadata.sortable,
          filterable: metadata.filterable,
          searchable: metadata.searchable,
          displayOrder: metadata.displayOrder,
          width: metadata.width,
          minWidth: metadata.minWidth,
          relationEntity: metadata.relationEntity,
          relationDisplayField: metadata.relationDisplayField,
          selectOptions: metadata.selectOptions,
          formatPattern: metadata.formatPattern,
          description: metadata.description,
          isSystemField: metadata.isSystemField,
          updatedAt: new Date(),
        },
      })
      .returning();
    return result;
  }

  async deleteEntityFieldMetadata(entity: string, fieldKey: string): Promise<boolean> {
    const result = await db.delete(entityFieldMetadata).where(
      and(
        eq(entityFieldMetadata.entity, entity),
        eq(entityFieldMetadata.fieldKey, fieldKey)
      )
    );
    return result.rowCount ? result.rowCount > 0 : false;
  }

  // ==================== CHAT SYSTEM ====================

  // Chat Rooms
  async getChatRooms(userId: string, organizationId: string): Promise<ChatRoom[]> {
    // Get rooms where user is a participant
    const participantRooms = await db.query.chatParticipants.findMany({
      where: eq(chatParticipants.userId, userId),
      with: {
        room: true,
      },
    });

    // Filter by organization and return rooms
    return participantRooms
      .map(p => p.room)
      .filter(room => room && room.organizationId === organizationId);
  }

  async getChatRoom(id: string, userId: string): Promise<ChatRoom | undefined> {
    const room = await db.query.chatRooms.findFirst({
      where: eq(chatRooms.id, id),
    });

    if (!room) return undefined;

    // Verify user is participant
    const isParticipant = await this.isUserInRoom(id, userId);
    return isParticipant ? room : undefined;
  }

  async createChatRoom(room: InsertChatRoom): Promise<ChatRoom> {
    const [result] = await db.insert(chatRooms).values(room).returning();
    return result;
  }

  async updateChatRoom(id: string, room: Partial<InsertChatRoom>): Promise<ChatRoom | undefined> {
    const [result] = await db
      .update(chatRooms)
      .set({ ...room, updatedAt: new Date() })
      .where(eq(chatRooms.id, id))
      .returning();
    return result;
  }

  async deleteChatRoom(id: string): Promise<boolean> {
    const result = await db.delete(chatRooms).where(eq(chatRooms.id, id));
    return result.rowCount ? result.rowCount > 0 : false;
  }

  async findOrCreateDirectRoom(
    userId: string,
    targetUserId: string | null,
    targetContactId: string | null,
    organizationId: string
  ): Promise<ChatRoom> {
    // Find existing direct room between these two users/contacts
    const existingRooms = await db.query.chatRooms.findMany({
      where: and(
        eq(chatRooms.type, 'direct'),
        eq(chatRooms.organizationId, organizationId)
      ),
      with: {
        participants: true,
      },
    });

    // Check if room exists with these exact participants
    for (const room of existingRooms) {
      const participantUserIds = room.participants
        .filter(p => p.userId)
        .map(p => p.userId);
      const participantContactIds = room.participants
        .filter(p => p.contactId)
        .map(p => p.contactId);

      const hasCurrentUser = participantUserIds.includes(userId);
      const hasTarget = targetUserId
        ? participantUserIds.includes(targetUserId)
        : targetContactId
        ? participantContactIds.includes(targetContactId)
        : false;

      if (hasCurrentUser && hasTarget && room.participants.length === 2) {
        return room;
      }
    }

    // Create new room
    const newRoom = await this.createChatRoom({
      type: 'direct',
      organizationId,
      createdBy: userId,
      isExternal: !!targetContactId,
    });

    // Add participants
    await this.addChatParticipant({
      roomId: newRoom.id,
      userId,
      isActive: true,
    });

    await this.addChatParticipant({
      roomId: newRoom.id,
      userId: targetUserId,
      contactId: targetContactId,
      isActive: true,
    });

    return newRoom;
  }

  // Chat Messages
  async getChatMessages(
    roomId: string,
    userId: string,
    limit: number = 50,
    offset: number = 0
  ): Promise<ChatMessage[]> {
    // Verify user is in room
    const isParticipant = await this.isUserInRoom(roomId, userId);
    if (!isParticipant) return [];

    return await db.query.chatMessages.findMany({
      where: eq(chatMessages.roomId, roomId),
      orderBy: desc(chatMessages.createdAt),
      limit,
      offset,
    });
  }

  async getChatMessage(id: string, userId: string): Promise<ChatMessage | undefined> {
    const message = await db.query.chatMessages.findFirst({
      where: eq(chatMessages.id, id),
    });

    if (!message) return undefined;

    // Verify user is in room
    const isParticipant = await this.isUserInRoom(message.roomId, userId);
    return isParticipant ? message : undefined;
  }

  async createChatMessage(message: InsertChatMessage): Promise<ChatMessage> {
    const [result] = await db.insert(chatMessages).values(message).returning();
    return result;
  }

  async markMessagesAsRead(roomId: string, userId: string): Promise<boolean> {
    await this.updateParticipantLastRead(roomId, userId);
    return true;
  }

  async getUnreadMessageCount(userId: string, organizationId: string): Promise<number> {
    // Get all rooms user is in
    const rooms = await this.getChatRooms(userId, organizationId);
    
    let totalUnread = 0;
    for (const room of rooms) {
      // Get participant's last read timestamp
      const participant = await db.query.chatParticipants.findFirst({
        where: and(
          eq(chatParticipants.roomId, room.id),
          eq(chatParticipants.userId, userId)
        ),
      });

      if (participant) {
        // Count messages after last read
        const unreadMessages = await db.query.chatMessages.findMany({
          where: and(
            eq(chatMessages.roomId, room.id),
            participant.lastReadAt
              ? sql`${chatMessages.createdAt} > ${participant.lastReadAt}`
              : sql`1=1` // If never read, count all messages
          ),
        });
        totalUnread += unreadMessages.length;
      }
    }

    return totalUnread;
  }

  // Chat Participants
  async getChatParticipants(roomId: string): Promise<ChatParticipant[]> {
    return await db.query.chatParticipants.findMany({
      where: eq(chatParticipants.roomId, roomId),
    });
  }

  async addChatParticipant(participant: InsertChatParticipant): Promise<ChatParticipant> {
    const [result] = await db.insert(chatParticipants).values(participant).returning();
    return result;
  }

  async removeChatParticipant(
    roomId: string,
    userId: string | null,
    contactId: string | null
  ): Promise<boolean> {
    const conditions = [eq(chatParticipants.roomId, roomId)];
    
    if (userId) {
      conditions.push(eq(chatParticipants.userId, userId));
    }
    if (contactId) {
      conditions.push(eq(chatParticipants.contactId, contactId));
    }

    const result = await db
      .delete(chatParticipants)
      .where(and(...conditions));
    
    return result.rowCount ? result.rowCount > 0 : false;
  }

  async isUserInRoom(roomId: string, userId: string): Promise<boolean> {
    const participant = await db.query.chatParticipants.findFirst({
      where: and(
        eq(chatParticipants.roomId, roomId),
        eq(chatParticipants.userId, userId)
      ),
    });
    return !!participant;
  }

  async updateParticipantLastRead(roomId: string, userId: string): Promise<boolean> {
    const [result] = await db
      .update(chatParticipants)
      .set({ lastReadAt: new Date() })
      .where(
        and(
          eq(chatParticipants.roomId, roomId),
          eq(chatParticipants.userId, userId)
        )
      )
      .returning();
    
    return !!result;
  }

  // Chat Room Entities
  async getChatRoomEntities(roomId: string): Promise<ChatRoomEntity[]> {
    return await db.query.chatRoomEntities.findMany({
      where: eq(chatRoomEntities.roomId, roomId),
    });
  }

  async linkChatRoomEntity(link: InsertChatRoomEntity): Promise<ChatRoomEntity> {
    const [result] = await db.insert(chatRoomEntities).values(link).returning();
    return result;
  }

  async unlinkChatRoomEntity(
    roomId: string,
    entityType: string,
    entityId: string
  ): Promise<boolean> {
    const result = await db
      .delete(chatRoomEntities)
      .where(
        and(
          eq(chatRoomEntities.roomId, roomId),
          eq(chatRoomEntities.entityType, entityType as any),
          eq(chatRoomEntities.entityId, entityId)
        )
      );
    
    return result.rowCount ? result.rowCount > 0 : false;
  }

  async getChatRoomsByEntity(
    entityType: string,
    entityId: string,
    userId: string
  ): Promise<ChatRoom[]> {
    const links = await db.query.chatRoomEntities.findMany({
      where: and(
        eq(chatRoomEntities.entityType, entityType as any),
        eq(chatRoomEntities.entityId, entityId)
      ),
      with: {
        room: true,
      },
    });

    // Filter rooms where user is participant
    const rooms: ChatRoom[] = [];
    for (const link of links) {
      if (link.room) {
        const isParticipant = await this.isUserInRoom(link.room.id, userId);
        if (isParticipant) {
          rooms.push(link.room);
        }
      }
    }

    return rooms;
  }

  // Test Executions
  async getTestExecutions(userId: string, organizationId: string): Promise<TestExecution[]> {
    return await db.query.testExecutions.findMany({
      where: and(
        eq(testExecutions.userId, userId),
        eq(testExecutions.organizationId, organizationId)
      ),
      orderBy: desc(testExecutions.executedAt),
    });
  }

  async getTestExecutionsByProject(projectId: string, userId: string, organizationId: string): Promise<TestExecution[]> {
    return await db.query.testExecutions.findMany({
      where: and(
        eq(testExecutions.projectId, projectId),
        eq(testExecutions.userId, userId),
        eq(testExecutions.organizationId, organizationId)
      ),
      orderBy: desc(testExecutions.executedAt),
    });
  }

  async getTestExecution(id: string, userId: string, organizationId: string): Promise<TestExecution | undefined> {
    return await db.query.testExecutions.findFirst({
      where: and(
        eq(testExecutions.id, id),
        eq(testExecutions.userId, userId),
        eq(testExecutions.organizationId, organizationId)
      ),
    });
  }

  async createTestExecution(execution: InsertTestExecution): Promise<TestExecution> {
    const [result] = await db.insert(testExecutions).values(execution).returning();
    return result;
  }

  async updateTestExecution(
    id: string,
    execution: Partial<InsertTestExecution>,
    userId: string,
    organizationId: string
  ): Promise<TestExecution | undefined> {
    const [result] = await db
      .update(testExecutions)
      .set({ ...execution, updatedAt: new Date() })
      .where(
        and(
          eq(testExecutions.id, id),
          eq(testExecutions.userId, userId),
          eq(testExecutions.organizationId, organizationId)
        )
      )
      .returning();
    return result;
  }

  async deleteTestExecution(id: string, userId: string, organizationId: string): Promise<boolean> {
    const result = await db
      .delete(testExecutions)
      .where(
        and(
          eq(testExecutions.id, id),
          eq(testExecutions.userId, userId),
          eq(testExecutions.organizationId, organizationId)
        )
      );
    return result.rowCount ? result.rowCount > 0 : false;
  }

  async deleteTestExecutions(ids: string[], userId: string, organizationId: string): Promise<number> {
    const result = await db
      .delete(testExecutions)
      .where(
        and(
          inArray(testExecutions.id, ids),
          eq(testExecutions.userId, userId),
          eq(testExecutions.organizationId, organizationId)
        )
      );
    return result.rowCount || 0;
  }

  // ==================== CALENDARS ====================
  async getCalendars(userId: string, organizationId: string): Promise<Calendar[]> {
    return await db.query.calendars.findMany({
      where: and(
        eq(calendars.organizationId, organizationId),
        eq(calendars.isActive, true)
      ),
      orderBy: [asc(calendars.name)],
    });
  }

  async getCalendar(id: string, userId: string, organizationId: string): Promise<Calendar | undefined> {
    return await db.query.calendars.findFirst({
      where: and(
        eq(calendars.id, id),
        eq(calendars.organizationId, organizationId)
      ),
    });
  }

  async getCalendarsByPartner(partnerId: string, organizationId: string): Promise<Calendar[]> {
    return await db.query.calendars.findMany({
      where: and(
        eq(calendars.partnerId, partnerId),
        eq(calendars.organizationId, organizationId),
        eq(calendars.isActive, true)
      ),
      orderBy: [asc(calendars.name)],
    });
  }

  async getChildCalendars(parentId: string, organizationId: string): Promise<Calendar[]> {
    return await db.query.calendars.findMany({
      where: and(
        eq(calendars.parentCalendarId, parentId),
        eq(calendars.organizationId, organizationId),
        eq(calendars.isActive, true)
      ),
      orderBy: [asc(calendars.name)],
    });
  }

  async createCalendar(calendar: InsertCalendar & { organizationId: string }): Promise<Calendar> {
    const [result] = await db.insert(calendars).values(calendar).returning();
    return result;
  }

  async updateCalendar(
    id: string,
    calendar: Partial<InsertCalendar>,
    userId: string,
    organizationId: string
  ): Promise<Calendar | undefined> {
    const [result] = await db
      .update(calendars)
      .set({ ...calendar, updatedAt: new Date() })
      .where(
        and(
          eq(calendars.id, id),
          eq(calendars.organizationId, organizationId)
        )
      )
      .returning();
    return result;
  }

  async deleteCalendar(id: string, userId: string, organizationId: string): Promise<boolean> {
    const result = await db
      .delete(calendars)
      .where(
        and(
          eq(calendars.id, id),
          eq(calendars.organizationId, organizationId)
        )
      );
    return result.rowCount ? result.rowCount > 0 : false;
  }

  // ==================== AI LEARNING PATTERNS ====================
  async getAiLearningPatterns(organizationId: string, patternType?: string): Promise<AiLearningPattern[]> {
    if (patternType) {
      return await db.query.aiLearningPatterns.findMany({
        where: and(
          eq(aiLearningPatterns.organizationId, organizationId),
          eq(aiLearningPatterns.patternType, patternType as any),
          eq(aiLearningPatterns.isActive, true)
        ),
        orderBy: [desc(aiLearningPatterns.acceptanceCount), desc(aiLearningPatterns.lastUsedAt)],
      });
    }
    return await db.query.aiLearningPatterns.findMany({
      where: and(
        eq(aiLearningPatterns.organizationId, organizationId),
        eq(aiLearningPatterns.isActive, true)
      ),
      orderBy: [desc(aiLearningPatterns.acceptanceCount), desc(aiLearningPatterns.lastUsedAt)],
    });
  }

  async getAiLearningPattern(id: string, organizationId: string): Promise<AiLearningPattern | undefined> {
    return await db.query.aiLearningPatterns.findFirst({
      where: and(
        eq(aiLearningPatterns.id, id),
        eq(aiLearningPatterns.organizationId, organizationId)
      ),
    });
  }

  async createAiLearningPattern(pattern: InsertAiLearningPattern & { organizationId: string }): Promise<AiLearningPattern> {
    const [result] = await db.insert(aiLearningPatterns).values(pattern).returning();
    return result;
  }

  async updateAiLearningPattern(
    id: string,
    pattern: Partial<InsertAiLearningPattern>,
    organizationId: string
  ): Promise<AiLearningPattern | undefined> {
    const [result] = await db
      .update(aiLearningPatterns)
      .set({ ...pattern, updatedAt: new Date() })
      .where(
        and(
          eq(aiLearningPatterns.id, id),
          eq(aiLearningPatterns.organizationId, organizationId)
        )
      )
      .returning();
    return result;
  }

  async incrementPatternUsage(id: string, accepted: boolean): Promise<AiLearningPattern | undefined> {
    const pattern = await db.query.aiLearningPatterns.findFirst({
      where: eq(aiLearningPatterns.id, id),
    });
    if (!pattern) return undefined;

    const [result] = await db
      .update(aiLearningPatterns)
      .set({
        acceptanceCount: accepted ? pattern.acceptanceCount + 1 : pattern.acceptanceCount,
        rejectionCount: accepted ? pattern.rejectionCount : pattern.rejectionCount + 1,
        lastUsedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(aiLearningPatterns.id, id))
      .returning();
    return result;
  }

  async deleteAiLearningPattern(id: string, organizationId: string): Promise<boolean> {
    const result = await db
      .delete(aiLearningPatterns)
      .where(
        and(
          eq(aiLearningPatterns.id, id),
          eq(aiLearningPatterns.organizationId, organizationId)
        )
      );
    return result.rowCount ? result.rowCount > 0 : false;
  }

  // ==================== DEVOPS FIELD MAPPINGS ====================
  async getDevopsFieldMappings(organizationId: string): Promise<DevopsFieldMapping[]> {
    return await db.query.devopsFieldMappings.findMany({
      where: and(
        eq(devopsFieldMappings.organizationId, organizationId),
        eq(devopsFieldMappings.isActive, true)
      ),
      orderBy: [asc(devopsFieldMappings.devopsField), asc(devopsFieldMappings.devopsValue)],
    });
  }

  async getDevopsFieldMapping(id: string, organizationId: string): Promise<DevopsFieldMapping | undefined> {
    return await db.query.devopsFieldMappings.findFirst({
      where: and(
        eq(devopsFieldMappings.id, id),
        eq(devopsFieldMappings.organizationId, organizationId)
      ),
    });
  }

  async findDevopsFieldMapping(
    organizationId: string,
    devopsField: string,
    devopsValue: string
  ): Promise<DevopsFieldMapping | undefined> {
    return await db.query.devopsFieldMappings.findFirst({
      where: and(
        eq(devopsFieldMappings.organizationId, organizationId),
        eq(devopsFieldMappings.devopsField, devopsField),
        eq(devopsFieldMappings.devopsValue, devopsValue),
        eq(devopsFieldMappings.isActive, true)
      ),
    });
  }

  async createDevopsFieldMapping(mapping: InsertDevopsFieldMapping & { organizationId: string }): Promise<DevopsFieldMapping> {
    const [result] = await db.insert(devopsFieldMappings).values(mapping).returning();
    return result;
  }

  async updateDevopsFieldMapping(
    id: string,
    mapping: Partial<InsertDevopsFieldMapping>,
    organizationId: string
  ): Promise<DevopsFieldMapping | undefined> {
    const [result] = await db
      .update(devopsFieldMappings)
      .set({ ...mapping, updatedAt: new Date() })
      .where(
        and(
          eq(devopsFieldMappings.id, id),
          eq(devopsFieldMappings.organizationId, organizationId)
        )
      )
      .returning();
    return result;
  }

  async incrementMappingUsage(id: string): Promise<DevopsFieldMapping | undefined> {
    const mapping = await db.query.devopsFieldMappings.findFirst({
      where: eq(devopsFieldMappings.id, id),
    });
    if (!mapping) return undefined;

    const [result] = await db
      .update(devopsFieldMappings)
      .set({
        usageCount: mapping.usageCount + 1,
        lastUsedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(devopsFieldMappings.id, id))
      .returning();
    return result;
  }

  async deleteDevopsFieldMapping(id: string, organizationId: string): Promise<boolean> {
    const result = await db
      .delete(devopsFieldMappings)
      .where(
        and(
          eq(devopsFieldMappings.id, id),
          eq(devopsFieldMappings.organizationId, organizationId)
        )
      );
    return result.rowCount ? result.rowCount > 0 : false;
  }

  async getResourceAssessments(resourceId: string): Promise<ResourceSkillAssessment[]> {
    return db.select().from(resourceSkillAssessments).where(eq(resourceSkillAssessments.resourceId, resourceId));
  }

  async upsertResourceAssessment(data: InsertResourceSkillAssessment): Promise<ResourceSkillAssessment> {
    const existing = await db.select().from(resourceSkillAssessments)
      .where(and(eq(resourceSkillAssessments.resourceId, data.resourceId), eq(resourceSkillAssessments.skillId, data.skillId)));
    if (existing.length > 0) {
      const [updated] = await db.update(resourceSkillAssessments)
        .set({ level: data.level, confidence: data.confidence, lastUsed: data.lastUsed, source: data.source, updatedAt: new Date() })
        .where(eq(resourceSkillAssessments.id, existing[0].id))
        .returning();
      return updated;
    }
    const [created] = await db.insert(resourceSkillAssessments).values({ ...data, updatedAt: new Date() }).returning();
    return created;
  }

  async deleteResourceAssessment(resourceId: string, skillId: string): Promise<boolean> {
    const result = await db.delete(resourceSkillAssessments)
      .where(and(eq(resourceSkillAssessments.resourceId, resourceId), eq(resourceSkillAssessments.skillId, skillId)));
    return result.rowCount ? result.rowCount > 0 : false;
  }

  async getProjectSkillRequirements(projectId: string): Promise<ProjectSkillRequirement[]> {
    return db.select().from(projectSkillRequirements).where(eq(projectSkillRequirements.projectId, projectId));
  }

  async upsertProjectSkillRequirement(data: InsertProjectSkillRequirement): Promise<ProjectSkillRequirement> {
    const existing = await db.select().from(projectSkillRequirements)
      .where(and(eq(projectSkillRequirements.projectId, data.projectId), eq(projectSkillRequirements.skillId, data.skillId)));
    if (existing.length > 0) {
      const [updated] = await db.update(projectSkillRequirements)
        .set({ requiredLevel: data.requiredLevel, mode: data.mode, weight: data.weight, updatedAt: new Date() })
        .where(eq(projectSkillRequirements.id, existing[0].id))
        .returning();
      return updated;
    }
    const [created] = await db.insert(projectSkillRequirements).values({ ...data, updatedAt: new Date() }).returning();
    return created;
  }

  async deleteProjectSkillRequirement(projectId: string, skillId: string): Promise<boolean> {
    const result = await db.delete(projectSkillRequirements)
      .where(and(eq(projectSkillRequirements.projectId, projectId), eq(projectSkillRequirements.skillId, skillId)));
    return result.rowCount ? result.rowCount > 0 : false;
  }

  async getTaskSkillRequirementsV2(taskId: string): Promise<TaskSkillRequirement[]> {
    return db.select().from(taskSkillRequirements).where(eq(taskSkillRequirements.taskId, taskId));
  }

  async upsertTaskSkillRequirement(data: InsertTaskSkillRequirement): Promise<TaskSkillRequirement> {
    const existing = await db.select().from(taskSkillRequirements)
      .where(and(eq(taskSkillRequirements.taskId, data.taskId), eq(taskSkillRequirements.skillId, data.skillId)));
    if (existing.length > 0) {
      const [updated] = await db.update(taskSkillRequirements)
        .set({ requiredLevel: data.requiredLevel, mode: data.mode, weight: data.weight, override: data.override, updatedAt: new Date() })
        .where(eq(taskSkillRequirements.id, existing[0].id))
        .returning();
      return updated;
    }
    const [created] = await db.insert(taskSkillRequirements).values({ ...data, updatedAt: new Date() }).returning();
    return created;
  }

  async deleteTaskSkillRequirementV2(taskId: string, skillId: string): Promise<boolean> {
    const result = await db.delete(taskSkillRequirements)
      .where(and(eq(taskSkillRequirements.taskId, taskId), eq(taskSkillRequirements.skillId, skillId)));
    return result.rowCount ? result.rowCount > 0 : false;
  }
}

export const storage = new DatabaseStorage();
