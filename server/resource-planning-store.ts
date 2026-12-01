// Accesso al database per la voce 415: assenze, festività, allocazioni e dati del resource planner.
// Ogni lettura e scrittura è filtrata per organizzazione; il planner non filtra più per utente (vista di squadra).

import { and, eq, gte, inArray, lte, ne } from "drizzle-orm";
import {
  deals,
  humanResources,
  organizationHolidays,
  projects,
  resourceAllocations,
  resourceAvailability,
  resourceSkills,
  resourceTimeOff,
  tasks,
} from "@shared/schema";
import { db } from "./db";
import type { AllocationRow, HolidayRow, ResourcePlanningStore, TimeOffRow } from "./resource-planning-routes";
import { taskRemainingHours, toDayKey, type AllocationStatus, type PlanningInput, type TimeOffType } from "./resource-planning";

type TimeOffRecord = typeof resourceTimeOff.$inferSelect;
type HolidayRecord = typeof organizationHolidays.$inferSelect;
type AllocationRecord = typeof resourceAllocations.$inferSelect;

const timeOffRow = (r: TimeOffRecord): TimeOffRow => ({
  id: r.id,
  organizationId: r.organizationId,
  humanResourceId: r.humanResourceId,
  startDate: r.startDate,
  endDate: r.endDate,
  type: r.type as TimeOffType,
  hoursPerDay: r.hoursPerDay,
  notes: r.notes,
});

const holidayRow = (r: HolidayRecord): HolidayRow => ({
  id: r.id,
  organizationId: r.organizationId,
  date: r.date,
  name: r.name,
  recurring: r.recurring,
});

const allocationRow = (r: AllocationRecord): AllocationRow => ({
  id: r.id,
  organizationId: r.organizationId,
  humanResourceId: r.humanResourceId,
  role: r.role,
  projectId: r.projectId,
  dealId: r.dealId,
  startDate: r.startDate,
  endDate: r.endDate,
  hours: Number(r.hours),
  status: r.status as AllocationStatus,
  notes: r.notes,
});

export const resourcePlanningDbStore: ResourcePlanningStore = {
  async loadPlanningInput(organizationIds) {
    if (organizationIds.length === 0) {
      return { resources: [], availability: [], timeOff: [], holidays: [], tasks: [], allocations: [] };
    }
    const resourceRows = await db
      .select()
      .from(humanResources)
      .where(and(eq(humanResources.isActive, true), inArray(humanResources.organizationId, organizationIds)));
    const resourceIds = resourceRows.map((r) => r.id);
    const [skillRows, availabilityRows, timeOffRows, holidayRows, taskRows, allocationRows] = await Promise.all([
      resourceIds.length ? db.select().from(resourceSkills).where(inArray(resourceSkills.humanResourceId, resourceIds)) : [],
      resourceIds.length ? db.select().from(resourceAvailability).where(inArray(resourceAvailability.humanResourceId, resourceIds)) : [],
      db.select().from(resourceTimeOff).where(inArray(resourceTimeOff.organizationId, organizationIds)),
      db.select().from(organizationHolidays).where(inArray(organizationHolidays.organizationId, organizationIds)),
      db
        .select({
          id: tasks.id,
          title: tasks.title,
          projectId: tasks.projectId,
          assignedTo: tasks.assignedTo,
          status: tasks.status,
          priority: tasks.priority,
          startDate: tasks.startDate,
          dueDate: tasks.dueDate,
          estimatedEffort: tasks.estimatedEffort,
          remainingEffort: tasks.remainingEffort,
          effectiveRemainingHours: tasks.effectiveRemainingHours,
          completionPercentage: tasks.completionPercentage,
        })
        .from(tasks)
        .where(and(inArray(tasks.organizationId, organizationIds), ne(tasks.status, "completed"))),
      db
        .select({
          allocation: resourceAllocations,
          projectName: projects.name,
          dealTitle: deals.title,
          dealStage: deals.stage,
          dealProbability: deals.probability,
        })
        .from(resourceAllocations)
        .leftJoin(projects, eq(projects.id, resourceAllocations.projectId))
        .leftJoin(deals, eq(deals.id, resourceAllocations.dealId))
        .where(inArray(resourceAllocations.organizationId, organizationIds)),
    ]);

    const input: PlanningInput = {
      resources: resourceRows.map((r) => ({
        id: r.id,
        name: r.name,
        role: r.role,
        skillLevel: r.skillLevel,
        department: r.department,
        organizationId: r.organizationId,
        linkedUserId: r.linkedUserId,
        startDate: toDayKey(r.startDate),
        endDate: toDayKey(r.endDate),
        skills: skillRows
          .filter((s) => s.humanResourceId === r.id)
          .map((s) => ({ id: s.id, name: s.skillName, level: s.proficiencyLevel, isPrimary: s.isPrimary })),
      })),
      availability: availabilityRows.map((a) => ({
        humanResourceId: a.humanResourceId,
        weeklyHours: a.weeklyHours,
        effectiveFrom: toDayKey(a.effectiveFrom)!,
        effectiveTo: toDayKey(a.effectiveTo),
      })),
      timeOff: timeOffRows.map(timeOffRow),
      holidays: holidayRows.map(holidayRow),
      tasks: taskRows.map((t) => ({
        id: t.id,
        title: t.title,
        projectId: t.projectId,
        assignedTo: t.assignedTo,
        status: t.status,
        priority: t.priority,
        startDate: toDayKey(t.startDate),
        dueDate: toDayKey(t.dueDate),
        remainingHours: taskRemainingHours(t),
      })),
      allocations: allocationRows.map((row) => ({
        ...allocationRow(row.allocation),
        projectName: row.projectName,
        dealTitle: row.dealTitle,
        dealStage: row.dealStage,
        dealProbability: row.dealProbability,
      })),
    };
    return input;
  },

  async resourceExists(organizationId, id) {
    const [row] = await db
      .select({ id: humanResources.id })
      .from(humanResources)
      .where(and(eq(humanResources.id, id), eq(humanResources.organizationId, organizationId)));
    return !!row;
  },

  async projectExists(organizationId, id) {
    const [row] = await db
      .select({ id: projects.id })
      .from(projects)
      .where(and(eq(projects.id, id), eq(projects.organizationId, organizationId)));
    return !!row;
  },

  async findDeal(organizationId, id) {
    const [row] = await db
      .select({ stage: deals.stage })
      .from(deals)
      .where(and(eq(deals.id, id), eq(deals.organizationId, organizationId)));
    return row ?? null;
  },

  // Assenze ------------------------------------------------------------------------------------------------
  async listTimeOff(organizationId, filter) {
    const conds = [eq(resourceTimeOff.organizationId, organizationId)];
    if (filter.humanResourceId) conds.push(eq(resourceTimeOff.humanResourceId, filter.humanResourceId));
    if (filter.from) conds.push(gte(resourceTimeOff.endDate, filter.from));
    if (filter.to) conds.push(lte(resourceTimeOff.startDate, filter.to));
    const rows = await db.select().from(resourceTimeOff).where(and(...conds)).orderBy(resourceTimeOff.startDate);
    return rows.map(timeOffRow);
  },

  async getTimeOff(organizationId, id) {
    const [row] = await db
      .select()
      .from(resourceTimeOff)
      .where(and(eq(resourceTimeOff.id, id), eq(resourceTimeOff.organizationId, organizationId)));
    return row ? timeOffRow(row) : null;
  },

  async createTimeOff(organizationId, userId, value) {
    const [row] = await db.insert(resourceTimeOff).values({ ...value, organizationId, userId }).returning();
    return timeOffRow(row);
  },

  async updateTimeOff(organizationId, id, value) {
    const [row] = await db
      .update(resourceTimeOff)
      .set({ ...value, updatedAt: new Date() })
      .where(and(eq(resourceTimeOff.id, id), eq(resourceTimeOff.organizationId, organizationId)))
      .returning();
    return row ? timeOffRow(row) : null;
  },

  async deleteTimeOff(organizationId, id) {
    const rows = await db
      .delete(resourceTimeOff)
      .where(and(eq(resourceTimeOff.id, id), eq(resourceTimeOff.organizationId, organizationId)))
      .returning({ id: resourceTimeOff.id });
    return rows.length > 0;
  },

  // Festività ----------------------------------------------------------------------------------------------
  async listHolidays(organizationId) {
    const rows = await db.select().from(organizationHolidays).where(eq(organizationHolidays.organizationId, organizationId));
    return rows.map(holidayRow);
  },

  async getHoliday(organizationId, id) {
    const [row] = await db
      .select()
      .from(organizationHolidays)
      .where(and(eq(organizationHolidays.id, id), eq(organizationHolidays.organizationId, organizationId)));
    return row ? holidayRow(row) : null;
  },

  async createHoliday(organizationId, userId, value) {
    const [row] = await db.insert(organizationHolidays).values({ ...value, organizationId, userId }).returning();
    return holidayRow(row);
  },

  async updateHoliday(organizationId, id, value) {
    const [row] = await db
      .update(organizationHolidays)
      .set(value)
      .where(and(eq(organizationHolidays.id, id), eq(organizationHolidays.organizationId, organizationId)))
      .returning();
    return row ? holidayRow(row) : null;
  },

  async deleteHoliday(organizationId, id) {
    const rows = await db
      .delete(organizationHolidays)
      .where(and(eq(organizationHolidays.id, id), eq(organizationHolidays.organizationId, organizationId)))
      .returning({ id: organizationHolidays.id });
    return rows.length > 0;
  },

  // Allocazioni --------------------------------------------------------------------------------------------
  async listAllocations(organizationId, filter) {
    const conds = [eq(resourceAllocations.organizationId, organizationId)];
    if (filter.humanResourceId) conds.push(eq(resourceAllocations.humanResourceId, filter.humanResourceId));
    if (filter.projectId) conds.push(eq(resourceAllocations.projectId, filter.projectId));
    if (filter.dealId) conds.push(eq(resourceAllocations.dealId, filter.dealId));
    if (filter.status) conds.push(eq(resourceAllocations.status, filter.status as AllocationStatus));
    if (filter.from) conds.push(gte(resourceAllocations.endDate, filter.from));
    if (filter.to) conds.push(lte(resourceAllocations.startDate, filter.to));
    const rows = await db.select().from(resourceAllocations).where(and(...conds)).orderBy(resourceAllocations.startDate);
    return rows.map(allocationRow);
  },

  async getAllocation(organizationId, id) {
    const [row] = await db
      .select()
      .from(resourceAllocations)
      .where(and(eq(resourceAllocations.id, id), eq(resourceAllocations.organizationId, organizationId)));
    return row ? allocationRow(row) : null;
  },

  async createAllocation(organizationId, userId, value) {
    const [row] = await db
      .insert(resourceAllocations)
      .values({ ...value, hours: value.hours.toFixed(2), organizationId, userId })
      .returning();
    return allocationRow(row);
  },

  async updateAllocation(organizationId, id, value) {
    const [row] = await db
      .update(resourceAllocations)
      .set({ ...value, hours: value.hours.toFixed(2), updatedAt: new Date() })
      .where(and(eq(resourceAllocations.id, id), eq(resourceAllocations.organizationId, organizationId)))
      .returning();
    return row ? allocationRow(row) : null;
  },

  async deleteAllocation(organizationId, id) {
    const rows = await db
      .delete(resourceAllocations)
      .where(and(eq(resourceAllocations.id, id), eq(resourceAllocations.organizationId, organizationId)))
      .returning({ id: resourceAllocations.id });
    return rows.length > 0;
  },
};
