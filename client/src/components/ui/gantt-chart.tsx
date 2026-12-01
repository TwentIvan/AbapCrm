import { useState, useRef, useLayoutEffect } from "react";
import { ProjectMilestone, Task } from "@shared/schema";
import { Progress } from "@/components/ui/progress";
import { Badge } from "@/components/ui/badge";
import { ChevronDown, ChevronRight, Lock } from "lucide-react";
import type { GanttPlanOverlay } from "@/lib/project-plan";

interface GanttChartProps {
  milestones: ProjectMilestone[];
  projects: Array<{ id: string; name: string }>;
  tasks?: Task[];
  /** Dipendenze tra task, task bloccati e baseline (voce 416). */
  plan?: GanttPlanOverlay;
  onMilestoneClick?: (milestone: ProjectMilestone) => void;
  onMilestoneUpdate?: (id: string, startDate: string, endDate: string) => void;
}

export function GanttChart({ milestones, projects, tasks = [], plan, onMilestoneClick, onMilestoneUpdate }: GanttChartProps) {
  const [dragState, setDragState] = useState<{ 
    id: string; 
    type: 'move' | 'resize-start' | 'resize-end';
    startX: number;
    originalStartStr: string;
    originalEndStr: string;
    rowWidth: number;
    previewStartStr?: string;
    previewEndStr?: string;
  } | null>(null);
  const [expandedOwners, setExpandedOwners] = useState<Set<string>>(new Set());
  const containerRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const [links, setLinks] = useState<Array<{ id: string; d: string; conflict: boolean }>>([]);

  // Legami fine-inizio disegnati sopra il Gantt: dalla fine della barra del predecessore all'inizio del successore,
  // misurati sulle barre effettivamente visibili (righe espanse o compresse).
  useLayoutEffect(() => {
    const root = rootRef.current;
    const deps = plan?.dependencies ?? [];
    if (!root || deps.length === 0) {
      setLinks((prev) => (prev.length ? [] : prev));
      return;
    }
    const compute = () => {
      const base = root.getBoundingClientRect();
      const rectOf = (id: string) => root.querySelector(`[data-gantt-task="${id}"]`)?.getBoundingClientRect();
      const next: Array<{ id: string; d: string; conflict: boolean }> = [];
      for (const dep of deps) {
        const a = rectOf(dep.predecessorTaskId);
        const b = rectOf(dep.successorTaskId);
        if (!a || !b) continue;
        const x1 = a.right - base.left;
        const y1 = a.top + a.height / 2 - base.top;
        const x2 = b.left - base.left;
        const y2 = b.top + b.height / 2 - base.top;
        const d = x2 - x1 >= 12
          ? `M ${x1} ${y1} H ${(x1 + x2) / 2} V ${y2} H ${x2}`
          : `M ${x1} ${y1} h 6 V ${(y1 + y2) / 2} H ${x2 - 6} V ${y2} H ${x2}`;
        next.push({ id: dep.id, d, conflict: !!plan?.tasks[dep.successorTaskId]?.violatesSequence });
      }
      // Solo se cambiano: evita un nuovo render (e un nuovo calcolo) a ogni misura identica.
      setLinks((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
    };
    compute();
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(compute) : null;
    observer?.observe(root);
    return () => observer?.disconnect();
  }, [plan, expandedOwners, dragState, milestones, tasks]);

  const toggleOwnerExpansion = (key: string) => {
    setExpandedOwners(prev => {
      const newSet = new Set(prev);
      if (newSet.has(key)) {
        newSet.delete(key);
      } else {
        newSet.add(key);
      }
      return newSet;
    });
  };

  if (milestones.length === 0) {
    return (
      <div className="flex items-center justify-center h-64 text-muted-foreground">
        Nessuna milestone da visualizzare
      </div>
    );
  }

  const validMilestones = milestones.filter(m => m.startDate && m.endDate);
  
  if (validMilestones.length === 0) {
    return (
      <div className="flex items-center justify-center h-64 text-muted-foreground">
        Aggiungi date alle milestone per visualizzare il Gantt
      </div>
    );
  }

  // Lavora SOLO con giorni - niente conversioni Date o millisecondi
  const dateToDay = (dateStr: string): number => {
    const [year, month, day] = dateStr.split('-').map(Number);
    return Math.floor(Date.UTC(year, month - 1, day) / 86400000);
  };

  // Raggruppa i task per milestone, poi per owner
  const tasksByMilestoneAndOwner = tasks.reduce((acc, task) => {
    if (task.milestoneId && task.startDate && task.dueDate) {
      if (!acc[task.milestoneId]) {
        acc[task.milestoneId] = {};
      }
      const ownerName = (task as any).assignedToName || "Non assegnato";
      if (!acc[task.milestoneId][ownerName]) {
        acc[task.milestoneId][ownerName] = [];
      }
      acc[task.milestoneId][ownerName].push(task);
    }
    return acc;
  }, {} as Record<string, Record<string, Task[]>>);

  // Funzione per rilevare sovrapposizioni tra task
  // Marca SOLO il task successivo (quello che inizia dopo)
  const getTaskOverlaps = (ownerTasks: Task[]): Map<string, boolean> => {
    const overlaps = new Map<string, boolean>();
    for (let i = 0; i < ownerTasks.length; i++) {
      const task1 = ownerTasks[i];
      if (!task1.startDate || !task1.dueDate) continue;
      
      const start1 = new Date(task1.startDate).toISOString().split('T')[0];
      const end1 = new Date(task1.dueDate).toISOString().split('T')[0];
      
      for (let j = i + 1; j < ownerTasks.length; j++) {
        const task2 = ownerTasks[j];
        if (!task2.startDate || !task2.dueDate) continue;
        
        const start2 = new Date(task2.startDate).toISOString().split('T')[0];
        const end2 = new Date(task2.dueDate).toISOString().split('T')[0];
        
        const start1Day = dateToDay(start1);
        const end1Day = dateToDay(end1);
        const start2Day = dateToDay(start2);
        const end2Day = dateToDay(end2);
        
        if (start1Day <= end2Day && start2Day <= end1Day) {
          overlaps.set(task2.id, true);
        }
      }
    }
    return overlaps;
  };
  
  const dayToDate = (day: number): string => {
    const timestamp = day * 86400000;
    const d = new Date(timestamp);
    const year = d.getUTCFullYear();
    const month = String(d.getUTCMonth() + 1).padStart(2, '0');
    const dayStr = String(d.getUTCDate()).padStart(2, '0');
    return `${year}-${month}-${dayStr}`;
  };

  const addDaysToDate = (dateStr: string, days: number): string => {
    const day = dateToDay(dateStr);
    return dayToDate(day + days);
  };

  const formatDateStr = (dateStr: string, formatType: 'short' | 'long' = 'short'): string => {
    const [year, month, day] = dateStr.split('-').map(Number);
    const monthNames = ['Gen', 'Feb', 'Mar', 'Apr', 'Mag', 'Giu', 'Lug', 'Ago', 'Set', 'Ott', 'Nov', 'Dic'];
    const monthNamesFull = ['Gennaio', 'Febbraio', 'Marzo', 'Aprile', 'Maggio', 'Giugno', 'Luglio', 'Agosto', 'Settembre', 'Ottobre', 'Novembre', 'Dicembre'];
    
    if (formatType === 'long') {
      return `${day.toString().padStart(2, '0')} ${monthNamesFull[month - 1]} ${year}`;
    }
    return `${day.toString().padStart(2, '0')}/${month.toString().padStart(2, '0')}`;
  };

  const compareDates = (date1Str: string, date2Str: string): number => {
    return dateToDay(date1Str) - dateToDay(date2Str);
  };
  
  // Calcola le date cardine considerando sia milestone che task
  const validTasks = tasks.filter(t => t.startDate && t.dueDate);
  const allDays = [
    ...validMilestones.flatMap(m => [dateToDay(m.startDate!), dateToDay(m.endDate!)]),
    ...validTasks.flatMap(t => [
      dateToDay(new Date(t.startDate!).toISOString().split('T')[0]),
      dateToDay(new Date(t.dueDate!).toISOString().split('T')[0])
    ])
  ];
  if (plan) {
    for (const b of Object.values(plan.baseline)) {
      if (b.start) allDays.push(dateToDay(b.start));
      if (b.end) allDays.push(dateToDay(b.end));
    }
  }
  const minDay = Math.min(...allDays);
  const maxDay = Math.max(...allDays);
  const totalDays = maxDay - minDay + 1;
  
  const minDateStr = dayToDate(minDay);
  const maxDateStr = dayToDate(maxDay);
  
  // Gridlines rappresentano confini tra giorni: serve totalDays + 1 linee per totalDays giorni
  const gridBoundaries = Array.from({ length: totalDays + 1 }, (_, i) => i);

  const getPosition = (dateStr: string): number => {
    const day = dateToDay(dateStr);
    return ((day - minDay) / totalDays) * 100;
  };

  const getWidth = (startStr: string, endStr: string): number => {
    const startDay = dateToDay(startStr);
    const endDay = dateToDay(endStr);
    // +1 per durata inclusiva (milestone di 1 giorno deve avere larghezza visibile)
    return ((endDay - startDay + 1) / totalDays) * 100;
  };

  const clampPosition = (pos: number) => Math.max(0, Math.min(100, pos));
  const clampWidth = (left: number, width: number) => Math.max(0, Math.min(100 - left, width));

  const handleMouseDown = (e: React.MouseEvent, milestone: ProjectMilestone, type: 'move' | 'resize-start' | 'resize-end') => {
    e.stopPropagation();
    e.preventDefault();
    
    const timeline = (e.currentTarget as HTMLElement).closest('.gantt-timeline') as HTMLElement;
    const rowWidth = timeline ? timeline.getBoundingClientRect().width : 800;
    
    setDragState({
      id: milestone.id,
      type,
      startX: e.clientX,
      originalStartStr: milestone.startDate!,
      originalEndStr: milestone.endDate!,
      rowWidth
    });
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!dragState) return;
    
    const deltaX = e.clientX - dragState.startX;
    const deltaDays = (deltaX / dragState.rowWidth) * totalDays;
    const snappedDelta = Math.round(deltaDays);
    
    const originalStartDay = dateToDay(dragState.originalStartStr);
    const originalEndDay = dateToDay(dragState.originalEndStr);
    const durationDays = originalEndDay - originalStartDay;

    let newStartStr: string;
    let newEndStr: string;

    if (dragState.type === 'move') {
      newStartStr = addDaysToDate(dragState.originalStartStr, snappedDelta);
      newEndStr = addDaysToDate(newStartStr, durationDays);
    } else if (dragState.type === 'resize-start') {
      newStartStr = addDaysToDate(dragState.originalStartStr, snappedDelta);
      newEndStr = dragState.originalEndStr;
      // Clamp: start non può andare oltre end
      if (dateToDay(newStartStr) > dateToDay(newEndStr)) {
        newStartStr = newEndStr;
      }
    } else {
      newStartStr = dragState.originalStartStr;
      newEndStr = addDaysToDate(dragState.originalEndStr, snappedDelta);
      // Clamp: end non può andare prima di start
      if (dateToDay(newEndStr) < dateToDay(newStartStr)) {
        newEndStr = newStartStr;
      }
    }

    setDragState({
      ...dragState,
      previewStartStr: newStartStr,
      previewEndStr: newEndStr
    });
  };

  const handleMouseUp = async () => {
    if (!dragState || !dragState.previewStartStr || !dragState.previewEndStr) {
      setDragState(null);
      return;
    }
    
    const finalStartStr = dragState.previewStartStr;
    const finalEndStr = dragState.previewEndStr;
    
    setDragState(null);
    
    await onMilestoneUpdate?.(dragState.id, finalStartStr, finalEndStr);
  };

  const taskStatusColors: Record<string, string> = {
    todo: "bg-gray-400 dark:bg-gray-600",
    in_progress: "bg-primary dark:bg-primary",
    review: "bg-yellow-500 dark:bg-yellow-600",
    completed: "bg-success dark:bg-success"
  };

  // Barra di baseline sottile sotto la barra corrente (date fotografate nella baseline del progetto).
  const baselineBar = (key: string, offsetPx: number) => {
    const b = plan?.baseline[key];
    if (!b?.start || !b?.end) return null;
    const rawLeft = getPosition(b.start);
    const left = clampPosition(rawLeft);
    const width = clampWidth(rawLeft, getWidth(b.start, b.end));
    return (
      <div
        className="absolute h-1 rounded-full bg-slate-500/60 dark:bg-slate-300/60 pointer-events-none"
        style={{ left: `${left}%`, width: `${width}%`, top: `calc(50% + ${offsetPx}px)`, zIndex: 7 }}
        title={`Baseline: ${formatDateStr(b.start, 'long')} → ${formatDateStr(b.end, 'long')}`}
        data-testid={`gantt-baseline-${key}`}
      />
    );
  };

  // Barra del task con sovrapposizione per risorsa, stato di blocco, violazione della sequenza e baseline.
  const renderTaskBar = (task: Task, overlaps: Map<string, boolean>) => {
    const taskStartStr = new Date(task.startDate!).toISOString().split('T')[0];
    const taskEndStr = new Date(task.dueDate!).toISOString().split('T')[0];
    const taskStartPos = getPosition(taskStartStr);
    const taskWidth = getWidth(taskStartStr, taskEndStr);
    const clampedTaskStartPos = clampPosition(taskStartPos);
    const clampedTaskWidth = clampWidth(taskStartPos, taskWidth);
    const hasOverlap = overlaps.get(task.id) || false;
    const info = plan?.tasks[task.id];
    const notes = [
      info?.blocked ? `Bloccato da: ${info.blockedByTitles.join(", ")}` : null,
      info?.violatesSequence && info.earliestStart
        ? `Può iniziare dal ${formatDateStr(info.earliestStart, 'long')} (fine prevista ${info.forecastEnd ? formatDateStr(info.forecastEnd, 'long') : "—"})`
        : null,
    ].filter(Boolean);

    return (
      <>
        <div
          data-gantt-task={task.id}
          className={`absolute top-1/2 -translate-y-1/2 h-5 rounded ${taskStatusColors[task.status || "todo"]} ${info?.blocked ? "ring-2 ring-orange-500 ring-offset-1" : ""}`}
          style={{
            left: `${clampedTaskStartPos}%`,
            width: `${clampedTaskWidth}%`,
            zIndex: 8
          }}
          title={[`${task.title} - ${formatDateStr(taskStartStr, 'long')} → ${formatDateStr(taskEndStr, 'long')}`, ...notes].join("\n")}
        >
          {info?.blocked && <Lock className="h-3 w-3 text-white absolute left-1 top-1/2 -translate-y-1/2" />}
        </div>
        {(hasOverlap || info?.violatesSequence) && (
          <div
            className="absolute top-1/2 -translate-y-1/2 h-5 rounded pointer-events-none"
            style={{
              left: `${clampedTaskStartPos}%`,
              width: `${clampedTaskWidth}%`,
              background: 'repeating-linear-gradient(45deg, rgba(239, 68, 68, 0.6), rgba(239, 68, 68, 0.6) 8px, rgba(239, 68, 68, 0.4) 8px, rgba(239, 68, 68, 0.4) 16px)',
              border: '3px solid rgb(239, 68, 68)',
              zIndex: 11
            }}
          />
        )}
        {baselineBar(`task:${task.id}`, 12)}
      </>
    );
  };

  const statusColors = {
    planned: "bg-primary",
    in_progress: "bg-yellow-500",
    completed: "bg-success",
    cancelled: "bg-red-500"
  };

  const statusLabels = {
    planned: "Pianificato",
    in_progress: "In Corso",
    completed: "Completato",
    cancelled: "Annullato"
  };

  const milestonesByProject = validMilestones.reduce((acc, milestone) => {
    const projectId = milestone.projectId || 'no-project';
    if (!acc[projectId]) acc[projectId] = [];
    acc[projectId].push(milestone);
    return acc;
  }, {} as Record<string, ProjectMilestone[]>);

  return (
    <div ref={rootRef} className="space-y-8 relative">
      {links.length > 0 && (
        <svg className="absolute inset-0 w-full h-full pointer-events-none overflow-visible" style={{ zIndex: 30 }} data-testid="gantt-dependency-links">
          <defs>
            <marker id="gantt-dep-arrow" markerWidth="8" markerHeight="8" refX="7" refY="3" orient="auto" markerUnits="strokeWidth">
              <path d="M0,0 L0,6 L7,3 z" fill="rgb(71, 85, 105)" />
            </marker>
            <marker id="gantt-dep-arrow-conflict" markerWidth="8" markerHeight="8" refX="7" refY="3" orient="auto" markerUnits="strokeWidth">
              <path d="M0,0 L0,6 L7,3 z" fill="rgb(239, 68, 68)" />
            </marker>
          </defs>
          {links.map((l) => (
            <path
              key={l.id}
              d={l.d}
              fill="none"
              stroke={l.conflict ? "rgb(239, 68, 68)" : "rgb(71, 85, 105)"}
              strokeWidth="1.5"
              markerEnd={`url(#${l.conflict ? "gantt-dep-arrow-conflict" : "gantt-dep-arrow"})`}
            />
          ))}
        </svg>
      )}
      {plan && (
        <div className="flex flex-wrap gap-4 text-xs text-muted-foreground" data-testid="gantt-plan-legend">
          <span className="flex items-center gap-1"><span className="inline-block w-6 h-0.5 bg-slate-600" /> dipendenza fine-inizio</span>
          <span className="flex items-center gap-1"><span className="inline-block w-6 h-0.5 bg-red-500" /> sequenza non rispettata</span>
          <span className="flex items-center gap-1"><span className="inline-block w-6 h-1 rounded-full bg-slate-500/60" /> baseline</span>
          <span className="flex items-center gap-1"><Lock className="h-3 w-3 text-orange-500" /> bloccato da un predecessore</span>
        </div>
      )}
      <div className="relative pl-48">
        <div className="flex justify-between text-sm font-medium text-muted-foreground mb-2">
          <span>{formatDateStr(minDateStr, 'long')}</span>
          <span>{formatDateStr(maxDateStr, 'long')}</span>
        </div>
        <div className="relative h-2 bg-muted rounded"></div>
      </div>

      {Object.entries(milestonesByProject).map(([projectId, projectMilestones]) => {
        const project = projects.find(p => p.id === projectId);
        const sortedMilestones = [...projectMilestones].sort((a, b) => 
          (a.displayOrder || 0) - (b.displayOrder || 0)
        );

        return (
          <div key={projectId} className="space-y-4">
            <h3 className="font-semibold text-lg">{project?.name || 'Progetto non assegnato'}</h3>
            
            <div 
              ref={containerRef}
              className="relative select-none"
              onMouseMove={handleMouseMove}
              onMouseUp={handleMouseUp}
              onMouseLeave={handleMouseUp}
            >
              {dragState && dragState.previewStartStr && dragState.previewEndStr && (
                <div className="absolute top-0 left-48 ml-4 pointer-events-none z-50">
                  <div className="bg-black/80 text-white px-3 py-2 rounded text-xs font-medium whitespace-nowrap inline-block">
                    {formatDateStr(dragState.previewStartStr)} - {formatDateStr(dragState.previewEndStr)}
                  </div>
                </div>
              )}

              <div className="space-y-3" style={{ position: 'relative', zIndex: 1 }}>
                {/* Gridlines wrapper - stesso layout delle milestone */}
                <div className="flex items-center gap-4 pointer-events-none absolute inset-0" style={{ zIndex: 0 }}>
                  <div className="w-48 flex-shrink-0"></div>
                  <div className="flex-1 relative h-full">
                    <svg className="absolute inset-0 w-full h-full">
                      {gridBoundaries.map((dayIndex) => {
                        const dayPos = (dayIndex / totalDays) * 100;
                        return (
                          <line
                            key={`boundary-${dayIndex}`}
                            x1={`${dayPos}%`}
                            y1="0"
                            x2={`${dayPos}%`}
                            y2="100%"
                            stroke="rgb(100, 116, 139)"
                            strokeWidth="2"
                            strokeDasharray="4 2"
                            opacity="0.6"
                          />
                        );
                      })}
                    </svg>
                  </div>
                </div>
                {sortedMilestones.flatMap((milestone) => {
                  const startStr = dragState?.id === milestone.id && dragState.previewStartStr
                    ? dragState.previewStartStr
                    : milestone.startDate!;
                  const endStr = dragState?.id === milestone.id && dragState.previewEndStr
                    ? dragState.previewEndStr
                    : milestone.endDate!;
                  
                  const rawLeftPos = getPosition(startStr);
                  const rawBarWidth = getWidth(startStr, endStr);
                  const leftPos = clampPosition(rawLeftPos);
                  const barWidth = clampWidth(rawLeftPos, rawBarWidth);

                  const prerequisite = milestone.dependsOnMilestoneId 
                    ? validMilestones.find(m => m.id === milestone.dependsOnMilestoneId)
                    : null;

                  const prereqEndStr = prerequisite
                    ? (dragState?.id === prerequisite.id && dragState.previewEndStr
                      ? dragState.previewEndStr
                      : prerequisite.endDate!)
                    : null;

                  const hasOverlap = prerequisite && prereqEndStr && 
                    compareDates(startStr, prereqEndStr) <= 0;

                  const milestoneTasksByOwner = tasksByMilestoneAndOwner[milestone.id] || {};

                  const milestoneRow = (
                    <div key={milestone.id} className="gantt-row relative h-16">
                      <div className="flex items-center gap-4">
                        <div className="w-48 flex-shrink-0">
                          <button
                            onClick={() => onMilestoneClick?.(milestone)}
                            className="text-sm font-medium hover:underline text-left truncate w-full"
                            data-testid={`gantt-milestone-${milestone.id}`}
                          >
                            {milestone.name}
                          </button>
                          <div className="flex items-center gap-2 mt-1">
                            <Badge className={`${statusColors[milestone.status || "planned"]} text-white text-xs`}>
                              {statusLabels[milestone.status || "planned"]}
                            </Badge>
                            <span className="text-xs text-muted-foreground">{milestone.progress || 0}%</span>
                          </div>
                        </div>

                        <div className="flex-1 relative h-16 gantt-timeline">
                          {prerequisite && prereqEndStr && (
                            (() => {
                              const prereqPos = getPosition(prereqEndStr);
                              const milestonePos = getPosition(startStr);
                              
                              return (
                                <svg 
                                  className="absolute inset-0 pointer-events-none overflow-visible"
                                  style={{ zIndex: 5 }}
                                >
                                  <defs>
                                    <marker
                                      id={`arrow-${milestone.id}`}
                                      markerWidth="8"
                                      markerHeight="8"
                                      refX="7"
                                      refY="3"
                                      orient="auto"
                                      markerUnits="strokeWidth"
                                    >
                                      <path d="M0,0 L0,6 L7,3 z" fill="rgb(148, 163, 184)" />
                                    </marker>
                                  </defs>
                                  <line
                                    x1={`${prereqPos}%`}
                                    y1="50%"
                                    x2={`${milestonePos}%`}
                                    y2="50%"
                                    stroke="rgb(148, 163, 184)"
                                    strokeWidth="1.5"
                                    strokeDasharray="4 2"
                                    markerEnd={`url(#arrow-${milestone.id})`}
                                    opacity="0.5"
                                  />
                                </svg>
                              );
                            })()
                          )}

                          {hasOverlap && prereqEndStr && (
                            (() => {
                              const rawOverlapLeft = getPosition(startStr);
                              const rawOverlapWidth = getWidth(startStr, prereqEndStr);
                              const overlapLeft = clampPosition(rawOverlapLeft);
                              const overlapWidth = clampWidth(rawOverlapLeft, rawOverlapWidth);
                              
                              return (
                                <div
                                  className="absolute top-1/2 -translate-y-1/2 h-10 rounded-sm pointer-events-none"
                                  style={{
                                    left: `${overlapLeft}%`,
                                    width: `${overlapWidth}%`,
                                    background: 'repeating-linear-gradient(45deg, rgba(239, 68, 68, 0.6), rgba(239, 68, 68, 0.6) 8px, rgba(239, 68, 68, 0.4) 8px, rgba(239, 68, 68, 0.4) 16px)',
                                    border: '3px solid rgb(239, 68, 68)',
                                    zIndex: 15
                                  }}
                                />
                              );
                            })()
                          )}

                          <div
                            data-milestone-id={milestone.id}
                            className={`absolute top-1/2 -translate-y-1/2 h-10 rounded group ${statusColors[milestone.status || "planned"]}`}
                            style={{
                              left: `${leftPos}%`,
                              width: `${barWidth}%`,
                              cursor: dragState?.id === milestone.id ? 'grabbing' : 'grab',
                              zIndex: dragState?.id === milestone.id ? 20 : 10,
                              position: 'relative'
                            }}
                            onMouseDown={(e) => handleMouseDown(e, milestone, 'move')}
                          >
                            <div
                              className="absolute left-0 top-0 bottom-0 w-3 cursor-ew-resize bg-black/0 hover:bg-black/20 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center z-20"
                              onMouseDown={(e) => handleMouseDown(e, milestone, 'resize-start')}
                            >
                              <div className="w-1 h-6 bg-background/80 rounded-full" />
                            </div>
                            
                            <div className="px-3 h-full flex items-center justify-center pointer-events-none">
                              <Progress value={milestone.progress || 0} className="h-1.5 bg-background/30" />
                            </div>

                            <div
                              className="absolute right-0 top-0 bottom-0 w-3 cursor-ew-resize bg-black/0 hover:bg-black/20 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center z-20"
                              onMouseDown={(e) => handleMouseDown(e, milestone, 'resize-end')}
                            >
                              <div className="w-1 h-6 bg-background/80 rounded-full" />
                            </div>
                          </div>

                          <div 
                            className="absolute top-full mt-1 text-xs text-muted-foreground whitespace-nowrap pointer-events-none"
                            style={{ left: `${leftPos}%` }}
                          >
                            {formatDateStr(startStr)} - {formatDateStr(endStr)}
                          </div>
                          {baselineBar(`milestone:${milestone.id}`, 22)}
                        </div>
                      </div>
                    </div>
                  );

                  const taskRows = Object.entries(milestoneTasksByOwner).flatMap(([ownerName, ownerTasks]) => {
                    const overlaps = getTaskOverlaps(ownerTasks);
                    const ownerKey = `${milestone.id}-${ownerName}`;
                    const isExpanded = expandedOwners.has(ownerKey);
                    const firstTask = ownerTasks[0];
                    const remainingTasks = ownerTasks.slice(1);
                    
                    const ownerHeaderRow = (
                      <div key={ownerKey} className={`gantt-row relative ml-4 h-10`}>
                        <div className="flex items-center gap-4 h-full">
                          <div className="w-44 flex-shrink-0 flex items-center gap-1">
                            <button
                              onClick={() => toggleOwnerExpansion(ownerKey)}
                              className="p-0.5 hover:bg-muted dark:hover:bg-gray-700 rounded"
                              data-testid={`toggle-owner-${ownerKey}`}
                            >
                              {isExpanded ? (
                                <ChevronDown className="h-3 w-3 text-muted-foreground" />
                              ) : (
                                <ChevronRight className="h-3 w-3 text-muted-foreground" />
                              )}
                            </button>
                            <div className="flex-1">
                              <div className="text-xs font-medium text-primary">
                                {ownerName}
                              </div>
                              {!isExpanded && (
                                <div className="text-xs text-muted-foreground">
                                  {ownerTasks.length} task
                                </div>
                              )}
                              {isExpanded && firstTask && (
                                <div className="text-xs truncate text-muted-foreground">
                                  {firstTask.title}
                                </div>
                              )}
                            </div>
                          </div>

                          <div className="flex-1 relative h-10">
                            {!isExpanded && ownerTasks.map((task) => (
                              <div key={task.id} className="relative">
                                {renderTaskBar(task, overlaps)}
                              </div>
                            ))}
                            {isExpanded && firstTask && (
                              <div className="relative">
                                {renderTaskBar(firstTask, overlaps)}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    );

                    if (!isExpanded) {
                      return [ownerHeaderRow];
                    }

                    const expandedTaskRows = remainingTasks.map((task) => (
                      <div key={task.id} className="gantt-row relative h-8 ml-4">
                        <div className="flex items-center gap-4">
                          <div className="w-44 flex-shrink-0 pl-4">
                            <div className="text-xs truncate text-muted-foreground">
                              {task.title}
                            </div>
                          </div>

                          <div className="flex-1 relative h-8">
                            {renderTaskBar(task, overlaps)}
                          </div>
                        </div>
                      </div>
                    ));

                    return [ownerHeaderRow, ...expandedTaskRows];
                  });

                  return [milestoneRow, ...taskRows];
                })}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
