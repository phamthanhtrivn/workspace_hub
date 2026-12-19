"use client";
import { PERMISSION_REASON } from "@/lib/permission-feedback";

import { useState } from "react";
import Link from "next/link";
import { CalendarDays, Menu, MessageCircle, Plus, RotateCcw, SlidersHorizontal, UserPlus } from "lucide-react";
import {
  detectTaskDatePreset,
  formatProjectDate,
  getTaskDatePresetRange,
  isProjectDueSoon,
  TASK_DATE_PRESET_OPTIONS,
  type TaskDatePreset,
} from "@/features/project/utils/project-date.utils";
import { TaskAssigneeFilter } from "../ui/task-assignee-filter";
import { ProjectIdentityIcon } from "../ui/project-identity";
import { ProjectDatePicker, ProjectSearchInput, ProjectSelect } from "../ui/project-form-controls";
import TaskQuickFilters from "../ui/task-quick-filters";
import {
  ProjectStatus,
  TaskPriority,
  TaskStatus,
  type Project,
  type ProjectMember,
  type Task,
} from "@/features/project/types/project";
import { INACTIVE_PROJECT_TASK_FEEDBACK } from "@/features/project/constants/task.constants";
import type { ProjectTaskStatusCounts } from "@/features/project/api/task.api";
import type { ProjectViewMode } from "./project-detail-sidebar";
import { Button } from "@/components/ui/button";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { Spinner } from "@/components/ui/spinner";

const RESET_FILTERS_LABEL = "Reset filters";

interface ProjectDetailToolbarProps {
  project: Project;
  members: ProjectMember[];
  tasks: Task[];
  taskStatusCounts?: ProjectTaskStatusCounts;
  viewTitle: string;
  viewMode?: ProjectViewMode;
  searchQuery: string;
  statusFilter: TaskStatus | "";
  priorityFilter: TaskPriority | "";
  assigneeFilter: string;
  selectedAssigneeIds: string[];
  onlyMyIssues: boolean;
  dateFrom: string;
  dateTo: string;
  isFiltersActive: boolean;
  canCreateTask: boolean;
  canOpenProjectChat?: boolean;
  canInviteMembers?: boolean;
  isOpeningProjectChat?: boolean;
  onViewChange?: (view: ProjectViewMode) => void;
  onSearchChange: (value: string) => void;
  onStatusChange: (value: TaskStatus | "") => void;
  onPriorityChange: (value: TaskPriority | "") => void;
  onAssigneeChange: (value: string) => void;
  onToggleAssignee: (userId: string) => void;
  onToggleOnlyMyIssues: () => void;
  onDateFromChange: (value: string) => void;
  onDateToChange: (value: string) => void;
  onDateRangeChange: (dateFrom: string, dateTo: string) => void;
  onClearFilters: () => void;
  onToggleMembers?: () => void;
  onOpenProjectNavigation: () => void;
  navigationOpen?: boolean;
  onCreateTask: () => void;
  onInviteMembers?: () => void;
  onOpenProjectChat?: () => void;
}

function TaskStatusCounts({
  tasks,
  counts,
}: {
  tasks: Task[];
  counts?: ProjectTaskStatusCounts;
}) {
  const count = (status: TaskStatus) =>
    counts?.[status] ??
    tasks.filter((task) => task.status === status && !task.deletedAt).length;

  return (
    <div className="flex w-fit max-w-full flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-muted px-2.5 py-1 text-xs font-semibold text-muted-foreground [&>span:not(:empty)]:whitespace-nowrap">
      <span>{count(TaskStatus.TODO)} To Do</span>
      <span className="h-3 w-px shrink-0 bg-border hidden sm:block" />
      <span className="text-info-content">{count(TaskStatus.IN_PROGRESS)} In Progress</span>
      <span className="h-3 w-px shrink-0 bg-border hidden sm:block" />
      <span className="text-warning-content">{count(TaskStatus.IN_REVIEW)} In Review</span>
      <span className="h-3 w-px shrink-0 bg-border hidden sm:block" />
      <span className="text-success-content">{count(TaskStatus.DONE)} Done</span>
      <span className="h-3 w-px shrink-0 bg-border hidden sm:block" />
      <span className="text-destructive-content">{count(TaskStatus.CANCELLED)} Cancelled</span>
    </div>
  );
}

export default function ProjectDetailToolbar({
  project,
  members,
  tasks,
  taskStatusCounts,
  viewTitle,
  searchQuery,
  statusFilter,
  priorityFilter,
  assigneeFilter,
  selectedAssigneeIds,
  onlyMyIssues,
  dateFrom,
  dateTo,
  isFiltersActive,
  canCreateTask,
  canOpenProjectChat,
  viewMode,
  canInviteMembers,
  isOpeningProjectChat,
  onViewChange,
  onSearchChange,
  onStatusChange,
  onPriorityChange,
  onAssigneeChange,
  onToggleAssignee,
  onToggleOnlyMyIssues,
  onDateFromChange,
  onDateToChange,
  onDateRangeChange,
  onClearFilters,
  onOpenProjectNavigation,
  navigationOpen,
  onCreateTask,
  onInviteMembers,
  onOpenProjectChat,
}: ProjectDetailToolbarProps) {
  const [showMobileFilters, setShowMobileFilters] = useState(false);
  const isMembersView = viewMode === "members";
  const isDocumentsView = viewMode === "documents";
  const isTaskView = !isMembersView && !isDocumentsView;

  const dueSoon = isProjectDueSoon(
    project.dueDate,
    project.status,
    project.archived,
  );
  const activeDatePreset = detectTaskDatePreset(dateFrom, dateTo);
  const datePresetOptions =
    activeDatePreset === "CUSTOM"
      ? [
          ...TASK_DATE_PRESET_OPTIONS,
          { value: "CUSTOM" as const, label: "Custom Range" },
        ]
      : TASK_DATE_PRESET_OPTIONS;

  const handleDatePresetChange = (value: string) => {
    if (value === "CUSTOM") return;
    const range = getTaskDatePresetRange(
      value as Exclude<TaskDatePreset, "CUSTOM">,
    );
    onDateRangeChange(range.dateFrom, range.dateTo);
  };

  return (
    <header className="min-w-0 shrink-0">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3 text-xs font-medium text-muted-foreground">
        <div className="flex min-w-0 items-center gap-1.5">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={onOpenProjectNavigation}
            aria-label="Open project navigation" aria-expanded={navigationOpen} aria-controls="project-navigation"
            className="mr-1 h-8 w-8 shrink-0 text-muted-foreground hover:bg-muted hover:text-info-content lg:hidden"
          >
            <Menu className="h-4 w-4" />
          </Button>
          <Breadcrumb className="min-w-0">
            <BreadcrumbList className="flex-wrap gap-y-1 text-xs font-medium text-muted-foreground">
              <BreadcrumbItem className="shrink-0">
                <BreadcrumbLink asChild className="hover:text-info-content">
                  <Link href="/projects">Projects</Link>
                </BreadcrumbLink>
              </BreadcrumbItem>
              <BreadcrumbSeparator className="shrink-0 text-muted-foreground" />
              <BreadcrumbItem className="min-w-0 max-w-48 @min-[640px]/project-detail:max-w-72">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => onViewChange?.("overview")}
                  className="h-auto min-w-0 max-w-full shrink justify-start gap-2 rounded-control p-0 text-xs font-medium text-foreground shadow-none hover:bg-transparent hover:text-info-content focus-visible:ring-ring"
                >
                  <ProjectIdentityIcon icon={project.icon} color={project.color} size="sm" />
                  <span className="truncate" title={project.name}>{project.name}</span>
                </Button>
              </BreadcrumbItem>
              <BreadcrumbSeparator className="shrink-0 text-muted-foreground" />
              <BreadcrumbItem className="shrink-0">
                <BreadcrumbPage className="font-semibold text-foreground">
                  {viewTitle}
                </BreadcrumbPage>
              </BreadcrumbItem>
            </BreadcrumbList>
          </Breadcrumb>
        </div>

        <div
          aria-label="Project timeline"
          className={[
            "inline-flex shrink-0 items-center gap-2 rounded-control border px-3 py-1.5 text-xs whitespace-nowrap",
            dueSoon
              ? "border-warning/40 bg-warning-soft/60 text-warning-content"
              : "border-border bg-card text-foreground",
          ].join(" ")}
        >
          <CalendarDays
            className={[
              "h-3.5 w-3.5 shrink-0",
              dueSoon ? "text-warning-content" : "text-muted-foreground",
            ].join(" ")}
            aria-hidden="true"
          />
          <span className="inline-flex items-center gap-1.5">
            <span className="font-medium text-muted-foreground">Start</span>
            <span className="font-semibold tabular-nums text-foreground">
              {project.startDate ? formatProjectDate(project.startDate) : "Not set"}
            </span>
          </span>
          <span aria-hidden="true" className="h-3 w-px shrink-0 bg-border" />
          <span className="inline-flex items-center gap-1.5">
            <span className="font-medium text-muted-foreground">End</span>
            <span
              className={
                project.dueDate
                  ? dueSoon
                    ? "font-semibold tabular-nums text-warning-content"
                    : "font-semibold tabular-nums text-foreground"
                  : "font-medium text-muted-foreground"
              }
            >
              {project.dueDate ? formatProjectDate(project.dueDate) : "No end date"}
            </span>
          </span>
        </div>
      </div>

      <div className="mt-2 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="flex items-center gap-2 text-page-title font-semibold tracking-tight text-foreground">
            {viewTitle}
          </h1>
          {isMembersView && (
            <p className="mt-1 text-xs text-muted-foreground">
              Manage members, roles, and project access permissions.
            </p>
          )}
          {isDocumentsView && (
            <p className="mt-1 text-xs text-muted-foreground">
              Upload and organize files for this project.
            </p>
          )}
        </div>

        <div className="flex max-w-full flex-wrap items-center gap-2">
          {canOpenProjectChat && onOpenProjectChat && (
            <Button aria-busy={isOpeningProjectChat || undefined}
              type="button"
              variant="outline"
              onClick={onOpenProjectChat}
              disabled={isOpeningProjectChat}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-control border-border bg-card px-3.5 py-1.5 text-xs font-semibold text-foreground transition hover:bg-background disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isOpeningProjectChat ? (
                <Spinner size={14} />
              ) : (
                <MessageCircle className="h-3.5 w-3.5" strokeWidth={2.5} />
              )}
              Project Chat
            </Button>
          )}
          {isMembersView
            ? onInviteMembers && (
                <Button disabledReason={!(canInviteMembers) ? PERMISSION_REASON.projectMembers : undefined}
                  type="button"
                  onClick={onInviteMembers}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-control bg-primary hover:bg-primary-hover px-4 py-2 text-xs font-semibold text-primary-foreground transition"
                >
                  <UserPlus className="h-3.5 w-3.5" strokeWidth={2.5} />
                  Invite Member
                </Button>
              )
            : isTaskView && (
                <Button
                  disabledReason={
                    !canCreateTask
                      ? project.archived || project.status === ProjectStatus.ARCHIVED
                        ? INACTIVE_PROJECT_TASK_FEEDBACK.archivedDisabledReason
                        : project.status === ProjectStatus.ON_HOLD
                          ? INACTIVE_PROJECT_TASK_FEEDBACK.onHoldDisabledReason
                          : project.status === ProjectStatus.COMPLETED
                            ? INACTIVE_PROJECT_TASK_FEEDBACK.completedDisabledReason
                            : PERMISSION_REASON.projectCreateTask
                      : undefined
                  }
                  type="button"
                  onClick={onCreateTask}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-control bg-primary hover:bg-primary-hover px-3.5 py-1.5 text-xs font-semibold text-primary-foreground transition"
                >
                  <Plus className="h-3.5 w-3.5" strokeWidth={2.5} />
                  Create Task
                </Button>
              )}
        </div>
      </div>

      {isTaskView && (
        <>
          <div className="mt-4">
            <TaskStatusCounts tasks={tasks} counts={taskStatusCounts} />
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-3 border-b border-border pb-4">
            <div className="flex w-full min-w-0 items-center gap-2 @min-[800px]/project-detail:w-auto @min-[800px]/project-detail:flex-none">
              <ProjectSearchInput
                value={searchQuery}
                onChange={onSearchChange}
                placeholder="Search tasks..."
                ariaLabel="Search tasks"
                className="min-w-0 flex-1 @min-[800px]/project-detail:w-52 @min-[800px]/project-detail:flex-none"
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                aria-expanded={showMobileFilters}
                onClick={() => setShowMobileFilters((value) => !value)}
                className="h-9 shrink-0 gap-1.5 rounded-control px-3 text-xs font-semibold @min-[640px]/project-detail:hidden"
              >
                <SlidersHorizontal className="size-3.5" aria-hidden="true" />
                Filters
              </Button>
            </div>

            <div className={showMobileFilters ? "contents" : "hidden @min-[640px]/project-detail:contents"}>
              <div className="flex flex-wrap items-center gap-1.5">
                <ProjectDatePicker
                  value={dateFrom}
                  onChange={onDateFromChange}
                  max={dateTo || undefined}
                  placeholder="From"
                  ariaLabel="Filter tasks from date"
                  className="w-36"
                />
                <span className="text-xs text-muted-foreground">–</span>
                <ProjectDatePicker
                  value={dateTo}
                  onChange={onDateToChange}
                  min={dateFrom || undefined}
                  placeholder="To"
                  ariaLabel="Filter tasks to date"
                  className="w-36"
                />
              </div>

              <TaskQuickFilters
                members={members}
                status={statusFilter}
                priority={priorityFilter}
                assignee={assigneeFilter}
                onStatusChange={onStatusChange}
                onPriorityChange={onPriorityChange}
                onAssigneeChange={onAssigneeChange}
              />

              <div className="flex max-w-full flex-wrap items-center gap-2">
                <TaskAssigneeFilter
                  members={members}
                  selectedAssigneeIds={selectedAssigneeIds}
                  onToggleAssignee={onToggleAssignee}
                />

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-pressed={onlyMyIssues}
                  onClick={onToggleOnlyMyIssues}
                  className={[
                    "h-9 rounded-control px-3 text-xs font-semibold transition cursor-pointer",
                    onlyMyIssues
                      ? "border-border bg-primary-soft text-info-content hover:bg-primary-soft"
                      : "border-border bg-card text-muted-foreground hover:bg-background",
                  ].join(" ")}
                >
                  Only My Tasks
                </Button>

                <ProjectSelect
                  value={activeDatePreset}
                  options={datePresetOptions}
                  onChange={handleDatePresetChange}
                  ariaLabel="Filter tasks by time range"
                  className="w-36"
                />
              </div>
              {isFiltersActive && (
                <Button
                  type="button"
                  variant="outline"
                  size="icon-sm"
                  onClick={onClearFilters}
                  aria-label={RESET_FILTERS_LABEL}
                  title={RESET_FILTERS_LABEL}
                  className="size-9"
                >
                  <RotateCcw aria-hidden="true" className="size-4" />
                </Button>
              )}
            </div>
          </div>
        </>
      )}
    </header>
  );
}
