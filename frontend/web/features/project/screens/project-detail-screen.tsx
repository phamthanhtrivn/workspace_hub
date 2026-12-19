"use client";
import { getActionErrorMessage } from "@/lib/permission-feedback";
import { ProjectAccessStatus } from "../components/project-access-status";
import { useProjectAccessState } from "../hooks/use-project-access-state";


import { useEffect, useMemo, useState } from "react";
import { useParams, usePathname, useRouter, useSearchParams } from "next/navigation";
import { setRouteDocumentTitle } from "@/lib/document-title";
import { toast } from "sonner";
import { getTaskProjectDateErrors } from "@/features/project/utils/project-date.utils";
import {
  type Task,
  TaskPriority,
  TaskStatus,
  isTerminalTaskStatus,
} from "@/features/project/types/project";
import { useAppSelector } from "@/store/store";
import {
  useProject,
  useProjectMembers,
  useProjectSpaceStatus,
  useUpdateProject,
  useArchiveProject,
  useOpenProjectSpace,
  useOpenTaskChannel,
  useOpenTaskThread,
} from "@/features/project/hooks/use-projects";
import {
  useCreateTask,
  useProjectTaskStatusCounts,
  useProjectTasks,
  useUpdateTask,
} from "@/features/project/hooks/use-tasks";
import { useProjectLabels } from "@/features/project/hooks/use-labels";
import { useProjectDependencies } from "@/features/project/hooks/use-dependencies";
import ProjectDetailContent from "@/features/project/components/layout/project-detail-content";
import ProjectDetailSidebar, {
  type ProjectViewMode,
} from "@/features/project/components/layout/project-detail-sidebar";
import ProjectDetailToolbar from "@/features/project/components/layout/project-detail-toolbar";
import {
  ProjectDetailLoading,
  ProjectDetailNotFound,
} from "@/features/project/components/layout/project-detail-fallback";
import TaskDetailDrawer from "@/features/project/components/task-detail/task-detail-drawer";
import TaskChatDialog from "@/features/project/components/dialogs/task-chat-dialog";
import SelectTaskChannelDialog from "@/features/project/components/dialogs/select-task-channel-dialog";
import TaskFormDialog from "@/features/project/components/dialogs/task-form-dialog";
import InviteMemberDialog from "@/features/project/components/dialogs/invite-member-dialog";
import ProjectSettingsDialog from "@/features/project/components/dialogs/project-settings-dialog";
import {
  getProjectPermissions,
  NO_PROJECT_PERMISSIONS,
} from "@/features/project/project-permissions";
import { useProjectTaskFilters } from "@/features/project/hooks/use-project-task-filters";
import { useProjectTaskFormState } from "@/features/project/hooks/use-project-task-form-state";
import { useProjectResourceActions } from "@/features/project/hooks/use-project-resource-actions";
import { useProjectTaskActions } from "@/features/project/hooks/use-project-task-actions";
import { enrichProjectTasks } from "@/features/project/project-task-view";
import { createProjectSettingsActions } from "@/features/project/project-settings-actions";
import { usePendingProjectInvitations } from "@/features/project/hooks/use-invitations";
import { useProjectSidebarState } from "@/features/project/hooks/use-project-sidebar-state";
import { projectSocketService } from "../api/project-socket.service";
import { isArchivedProjectTaskError } from "../api/task-error-policy";
import { ARCHIVED_PROJECT_TASK_FEEDBACK } from "../constants/task.constants";
import { useLinkedProjectTask } from "../hooks/use-linked-project-task";
import { useProjectLocation } from "../hooks/use-project-location";
import {
  LEGACY_PROJECT_SETTINGS_VIEW,
  PROJECT_DETAIL_QUERY,
  parseTaskDetailFocus,
  withoutTaskDetailFocus,
} from "../utils/project-navigation";
import { QueryFeedback } from "@/components/common/query-feedback";

export default function ProjectDetailScreen() {
  const params = useParams();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const requestedTaskId = searchParams.get(PROJECT_DETAIL_QUERY.taskId) || searchParams.get(PROJECT_DETAIL_QUERY.legacyTask);
  const router = useRouter();
  const projectId = params.id as string;
  const { data: project, isLoading, isError } = useProject(projectId);

  useEffect(() => {
    if (!pathname) return;
    setRouteDocumentTitle(pathname, project?.name ?? null);
    return () => {
      setRouteDocumentTitle(pathname, null);
    };
  }, [pathname, project?.name]);
  const { data: members = [] } = useProjectMembers(projectId);
  const {
    data: serverTasks = [],
    isLoading: tasksLoading,
    isError: tasksError,
  } = useProjectTasks(projectId);
  const taskStatusCountsQuery = useProjectTaskStatusCounts(projectId);
  const createTaskMutation = useCreateTask(projectId);
  const updateTaskMutation = useUpdateTask(projectId);
  const updateProjectMutation = useUpdateProject(projectId);
  const archiveProjectMutation = useArchiveProject(projectId);
  const accessState = useProjectAccessState(projectId);
  const projectSpaceStatusQuery = useProjectSpaceStatus(projectId);
  const openProjectSpaceMutation = useOpenProjectSpace(projectId);
  const openTaskChannelMutation = useOpenTaskChannel(projectId);
  const openTaskThreadMutation = useOpenTaskThread(projectId);
  const [channelPickerTask, setChannelPickerTask] = useState<Task | null>(null);

  const handleOpenTaskChannel = async (task: Task) => {
    try {
      const res = await openTaskChannelMutation.mutateAsync(task.id);
      if (res.spaceId && res.channelId) {
        toast.success(`Opening #${res.channelName} in Space Chat`);
        setChatTask(null);
        router.push(`/chat?spaceId=${res.spaceId}&channelId=${res.channelId}`);
      }
    } catch (permissionError) {
      toast.error(getActionErrorMessage(permissionError, "Failed to open task channel in space chat"));
    }
  };

  const handleOpenTaskThread = async (
    task: Task,
    channelId?: string,
  ) => {
    try {
      const res = await openTaskThreadMutation.mutateAsync({
        taskId: task.id,
        channelId,
      });
      if (res.spaceId && res.channelId && res.threadId) {
        toast.success(`Opening Thread in #${res.channelName}`);
        setChatTask(null);
        setChannelPickerTask(null);
        router.push(
          `/chat?spaceId=${res.spaceId}&channelId=${res.channelId}&threadId=${res.threadId}`,
        );
      }
    } catch (permissionError) {
      toast.error(getActionErrorMessage(permissionError, "Failed to open task discussion thread"));
    }
  };
  const { data: labels = [] } = useProjectLabels(projectId);

  useEffect(() => {
    if (!projectId) return;
    projectSocketService.joinProject(projectId);

    return () => {
      projectSocketService.leaveProject(projectId);
    };
  }, [projectId]);
  const { data: dependencies = [] } = useProjectDependencies(projectId);

  const { userId: currentUserId } = useAppSelector((state) => state.auth);
  const permissions = project
    ? getProjectPermissions(project, members, currentUserId)
    : NO_PROJECT_PERMISSIONS;
  const canOpenProjectChat =
    permissions.canManageProject ||
    Boolean(projectSpaceStatusQuery.data?.exists);
  const pendingInvitationsQuery = usePendingProjectInvitations(
    projectId,
    permissions.canInviteMembers,
  );

  // States
  const { view: viewMode, changeView } = useProjectLocation();
  const [selectedTaskSnapshot, setSelectedTask] = useState<Task | null>(null);
  const [drawerView, setDrawerView] = useState(viewMode);
  if (drawerView !== viewMode) {
    setDrawerView(viewMode);
    setSelectedTask(null);
  }
  const selectedTaskDetails = useLinkedProjectTask(projectId, selectedTaskSnapshot?.id ?? null, serverTasks, Boolean(project));
  const listedSelectedTask = selectedTaskDetails.task;
  const selectedTask = selectedTaskSnapshot && listedSelectedTask && Date.parse(listedSelectedTask.updatedAt) >= Date.parse(selectedTaskSnapshot.updatedAt)
    ? listedSelectedTask : selectedTaskSnapshot;
  const [chatTask, setChatTask] = useState<Task | null>(null);
  const [showMembers, setShowMembers] = useState(false);
  const [showProjectSettings, setShowProjectSettings] = useState(() => searchParams.get(PROJECT_DETAIL_QUERY.view) === LEGACY_PROJECT_SETTINGS_VIEW);
  const [showInviteDialog, setShowInviteDialog] = useState(false);
  const [openedUrlTaskId, setOpenedUrlTaskId] = useState<string | null>(null);
  const linkedTask = useLinkedProjectTask(projectId, requestedTaskId, serverTasks, Boolean(project) && !tasksLoading);



  if (requestedTaskId && openedUrlTaskId !== requestedTaskId) {
    const foundTask = linkedTask.task;
    if (foundTask) {
      setOpenedUrlTaskId(requestedTaskId);
      setSelectedTask(foundTask);
      setShowProjectSettings(false);
    }
  }
  if (!requestedTaskId && openedUrlTaskId) {
    setOpenedUrlTaskId(null);
    if (selectedTaskSnapshot?.id === openedUrlTaskId) setSelectedTask(null);
  }

  const requestedTaskFocus = requestedTaskId
    ? parseTaskDetailFocus(new URLSearchParams(searchParams.toString()))
    : undefined;
  const replaceProjectQuery = (nextParams: URLSearchParams) => {
    const query = nextParams.toString();
    router.replace(`/projects/${projectId}${query ? `?${query}` : ""}`, { scroll: false });
  };
  // Drop the notification target once the drawer has scrolled to it, so a
  // refresh or Back does not jump again.
  const consumeTaskFocus = () => {
    if (!requestedTaskFocus) return;
    replaceProjectQuery(withoutTaskDetailFocus(new URLSearchParams(searchParams.toString())));
  };

  const closeTaskDrawer = () => {
    setSelectedTask(null);
    if (!requestedTaskId) return;
    const nextParams = withoutTaskDetailFocus(new URLSearchParams(searchParams.toString()));
    nextParams.delete(PROJECT_DETAIL_QUERY.taskId);
    nextParams.delete(PROJECT_DETAIL_QUERY.legacyTask);
    replaceProjectQuery(nextParams);
  };

  const selectTask = (task: Task) => {
    setSelectedTask(task);
    if (!requestedTaskId || requestedTaskId === task.id) return;
    const nextParams = withoutTaskDetailFocus(new URLSearchParams(searchParams.toString()));
    nextParams.delete(PROJECT_DETAIL_QUERY.legacyTask);
    nextParams.set(PROJECT_DETAIL_QUERY.taskId, task.id);
    replaceProjectQuery(nextParams);
  };

  const {
    isOpen: showTaskForm,
    status: newTaskStatus,
    startDate: newTaskStartDate,
    allDay: newTaskAllDay,
    parentTaskId: newTaskParentId,
    open: openCreateTask,
    close: closeTaskForm,
  } = useProjectTaskFormState();

  // Sidebar state
  const {
    isCollapsed: isSidebarCollapsed,
    isMobileOpen: isMobileSidebarOpen,
    toggleCollapsed: handleSidebarToggle,
    openMobile: openMobileSidebar,
    closeMobile: closeMobileSidebar,
  } = useProjectSidebarState();

  const handleSidebarViewChange = (view: ProjectViewMode) => {
    if (view !== viewMode) {
      setSelectedTask(null);
      changeView(view);
    }
    closeMobileSidebar();
  };

  const handleSidebarInvite = () => {
    closeMobileSidebar();
    setShowInviteDialog(true);
  };

  const handleSidebarSettings = () => {
    closeMobileSidebar();
    setShowProjectSettings(true);
  };

  function rejectCompletedTaskChange(taskId: string): boolean {
    const target = serverTasks.find((task) => task.id === taskId);
    if (!target) return false;
    if (isTerminalTaskStatus(target.status)) {
      toast.info("This task is completed or cancelled and cannot be modified.");

      return true;
    }
    if (!permissions.canEditTask(target)) {
      toast.info("You do not have permission to edit this task.");

      return true;
    }

    return false;
  }

  function rejectTerminalTaskChange(taskId: string): boolean {
    const target = serverTasks.find((task) => task.id === taskId);
    if (!target || !isTerminalTaskStatus(target.status)) return false;
    toast.info("This task is completed or cancelled and cannot be modified.");

    return true;
  }

  const {
    toggleLabel: handleToggleLabel,
    createDependency: handleCreateDependency,
    deleteDependency: handleDeleteDependency,
    createLabel: handleCreateLabel,
    updateLabel: handleUpdateLabel,
    deleteLabel: handleDeleteLabel,
    createChecklist: handleCreateChecklist,
    updateChecklist: handleUpdateChecklist,
    deleteChecklist: handleDeleteChecklist,
  } = useProjectResourceActions({
    projectId,
    labels,
    selectedTask,
    setSelectedTask,
    rejectChange: rejectCompletedTaskChange,
    rejectChecklistChange: rejectTerminalTaskChange,
  });

  const {
    tasks,
    taskQuery,
    hasApiFilters,
    searchQuery,
    setSearchQuery,
    assigneeIds: activeAssigneeFilters,
    status: statusFilter,
    setStatus: setStatusFilter,
    priority: priorityFilter,
    setPriority: setPriorityFilter,
    quickAssignee: quickAssigneeFilter,
    setQuickAssignee: setQuickAssigneeFilter,
    onlyMyIssues,
    setOnlyMyIssues,
    dateFrom,
    setDateFrom,
    dateTo,
    setDateTo,
    setDateRange,
    statusOverrides,
    setStatusOverrides: setTaskStatusOverrides,
    toggleAssignee: toggleAssigneeFilter,
    clear: clearAllFilters,
    isActive: isFiltersActive,
  } = useProjectTaskFilters(serverTasks, members);

  const {
    data: filteredServerTasks = [],
    isLoading: filteredTasksLoading,
    isError: filteredTasksError,
  } = useProjectTasks(projectId, taskQuery, hasApiFilters);
  const visibleTaskSource = hasApiFilters ? filteredServerTasks : serverTasks;
  const filteredTasks = useMemo(
    () => enrichProjectTasks(visibleTaskSource, members, statusOverrides),
    [members, statusOverrides, visibleTaskSource],
  );
  const visibleTasksLoading =
    tasksLoading || (hasApiFilters && filteredTasksLoading);
  const visibleTasksError = tasksError || (hasApiFilters && filteredTasksError);

  const {
    moveTask: handleTaskMove,
    submitTask: handleTaskSubmit,
    updateTaskDirect: handleUpdateTaskDirect,
  } = useProjectTaskActions({
    projectId,
    tasks,
    members,
    permissions,
    setSelectedTask,
    setStatusOverrides: setTaskStatusOverrides,
    rejectChange: rejectCompletedTaskChange,
    closeTaskForm,
    createTask: createTaskMutation.mutateAsync,
    updateTask: updateTaskMutation.mutateAsync,
  });

  const handleTaskReschedule = async (
    taskId: string,
    targetDateKey: string,
  ) => {
    const task = serverTasks.find((t) => t.id === taskId);
    if (!task) return;
    if (task.startDate || task.dueDate) return;
    if (rejectCompletedTaskChange(taskId)) return;
    if (!targetDateKey || targetDateKey === "unscheduled") return;
    const projectDateErrors = getTaskProjectDateErrors({
      start: targetDateKey,
      end: targetDateKey,
      projectStartDate: project?.startDate,
      projectDueDate: project?.dueDate,
    });
    if (projectDateErrors.start || projectDateErrors.end) {
      toast.error(projectDateErrors.start || projectDateErrors.end);

      return;
    }

    try {
      await handleUpdateTaskDirect(taskId, {
        startDate: `${targetDateKey}T00:00:00.000Z`,
        dueDate: `${targetDateKey}T00:00:00.000Z`,
        allDay: true,
      });
      toast.success("Task updated successfully");
    } catch {
      // Error toast handled by updateTaskDirect
    }
  };

  const handleTaskPriorityChange = async (
    taskId: string,
    priority: TaskPriority,
  ) => {
    await handleUpdateTaskDirect(taskId, { priority });
    toast.success("Task priority updated");
  };

  const handleCreateTaskInline = async (title: string, parentTaskId?: string) => {
    try {
      await createTaskMutation.mutateAsync({
        title: title.trim(),
        ...(parentTaskId ? { parentTaskId } : {}),
      });
      toast.success("Task created successfully");
    } catch (error: unknown) {
      if (isArchivedProjectTaskError(error)) {
        toast.warning(ARCHIVED_PROJECT_TASK_FEEDBACK.createTask);
        return;
      }
      const apiError = error as { response?: { data?: { message?: string } } };
      toast.error(
        getActionErrorMessage(error, apiError.response?.data?.message ||
          "Failed to create task"),
      );
    }
  };

  const handleOpenProjectChat = async () => {
    if (["PENDING", "FAILED"].includes(accessState.data?.chat ?? "PENDING")) { toast.info("Chat access is being prepared. Please try again shortly.");

 return; }
    try {
      const projectSpace = await openProjectSpaceMutation.mutateAsync();
      const searchParams = new URLSearchParams({
        spaceId: projectSpace.spaceId,
        channelId: projectSpace.channelId,
      });
      router.push(`/chat?${searchParams.toString()}`);
    } catch (error: unknown) {
      const apiError = error as { response?: { data?: { message?: string } } };
      toast.error(
        getActionErrorMessage(error, apiError.response?.data?.message ||
          "Failed to open project chat"),
      );
    }
  };

  if (isLoading) {
    return <ProjectDetailLoading />;
  }

  if (isError || !project) {
    return <ProjectDetailNotFound />;
  }

  const projectWithMembers = { ...project, members };
  const viewTitle: Record<ProjectViewMode, string> = {
    overview: "Overview",
    board: "Kanban Board",
    list: "Backlog",
    calendar: "Schedule",
    gantt: "Gantt chart",
    documents: "Documents",
    members: "Members",
  };

  const { save: handleSaveProjectSettings, archive: handleArchiveProject } =
    createProjectSettingsActions({
      update: updateProjectMutation.mutateAsync,
      archive: archiveProjectMutation.mutateAsync,
      close: () => setShowProjectSettings(false),
    });

  return (
    <div className="flex h-full min-h-0 min-w-0 w-full flex-1 overflow-hidden">
      <ProjectDetailSidebar
        project={project}
        members={projectWithMembers.members}
        viewMode={viewMode}
        isCollapsed={isSidebarCollapsed}
        isMobileOpen={isMobileSidebarOpen}
        canOpenSettings={
          permissions.canManageProject || permissions.canManageLabels
        }
        canInviteMembers={permissions.canInviteMembers}
        onInviteMembers={handleSidebarInvite}
        onViewChange={handleSidebarViewChange}
        onToggle={handleSidebarToggle}
        onMobileClose={closeMobileSidebar}
        onOpenSettings={handleSidebarSettings}
      />

      {/* ── Main Content Area ── */}
      <main
        className="@container/project-detail flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto bg-card px-4 py-5 sm:px-6 lg:px-8 lg:py-6"
      >
        <ProjectAccessStatus projectId={projectId} />
        {requestedTaskId && <QueryFeedback label="the requested task" pending={linkedTask.isFetching}
          error={linkedTask.isError && !linkedTask.task} retrying={linkedTask.isFetching}
          onRetry={() => linkedTask.refetch()} />}
        <ProjectDetailToolbar
          project={project}
          members={projectWithMembers.members}
          tasks={filteredTasks}
          taskStatusCounts={hasApiFilters ? undefined : taskStatusCountsQuery.data}
          viewTitle={viewTitle[viewMode]}
          viewMode={viewMode}
          searchQuery={searchQuery}
          statusFilter={statusFilter}
          priorityFilter={priorityFilter}
          assigneeFilter={quickAssigneeFilter}
          selectedAssigneeIds={activeAssigneeFilters}
          onlyMyIssues={onlyMyIssues}
          dateFrom={dateFrom}
          dateTo={dateTo}
          isFiltersActive={isFiltersActive}
          canCreateTask={permissions.canCreateTask}
          canInviteMembers={permissions.canInviteMembers}
          canOpenProjectChat={canOpenProjectChat && !["PENDING", "FAILED"].includes(accessState.data?.chat ?? "PENDING")}
          isOpeningProjectChat={openProjectSpaceMutation.isPending}
          onViewChange={handleSidebarViewChange}
          onSearchChange={setSearchQuery}
          onStatusChange={setStatusFilter}
          onPriorityChange={setPriorityFilter}
          onAssigneeChange={setQuickAssigneeFilter}
          onToggleAssignee={toggleAssigneeFilter}
          onToggleOnlyMyIssues={() => setOnlyMyIssues((value) => !value)}
          onDateFromChange={setDateFrom}
          onDateToChange={setDateTo}
          onDateRangeChange={setDateRange}
          onClearFilters={clearAllFilters}
          onToggleMembers={() => setShowMembers((visible) => !visible)}
          navigationOpen={isMobileSidebarOpen}
          onOpenProjectNavigation={openMobileSidebar}
          onCreateTask={() => openCreateTask()}
          onInviteMembers={() => setShowInviteDialog(true)}
          onOpenProjectChat={canOpenProjectChat ? handleOpenProjectChat : undefined}
        />

        <ProjectDetailContent
          project={project}
          projectId={projectId}
          viewMode={viewMode}
          tasks={filteredTasks}
          allTasks={tasks}
          members={projectWithMembers.members}
          dependencies={dependencies}
          isLoading={visibleTasksLoading}
          isError={visibleTasksError}
          showMembers={showMembers}
          permissions={permissions}
          openTaskForm={openCreateTask}
          onTaskSelect={selectTask}
          onChatOpen={setChatTask}
          onTaskMove={handleTaskMove}
          onTaskPriorityChange={handleTaskPriorityChange}
          onCreateTaskInline={handleCreateTaskInline}
          onViewChange={handleSidebarViewChange}
          onTaskReschedule={handleTaskReschedule}
        />
      </main>

      {/* ── Task detail drawer ── */}
      {selectedTask && (
        <TaskDetailDrawer
          key={`task-drawer-${selectedTask.id}`}
          task={selectedTask}
          tasks={tasks}
          members={projectWithMembers.members}
          project={project}
          onClose={closeTaskDrawer}
          focusTarget={selectedTask.id === requestedTaskId ? requestedTaskFocus : undefined}
          onFocusTargetConsumed={consumeTaskFocus}
          onOpenChat={(task) => setChatTask(task)}
          onTaskClick={selectTask}
          onUpdateTask={handleUpdateTaskDirect}
          onCreateChecklist={handleCreateChecklist}
          onUpdateChecklist={handleUpdateChecklist}
          onDeleteChecklist={handleDeleteChecklist}
          labels={labels}
          onToggleLabel={handleToggleLabel}
          dependencies={dependencies}
          onCreateDependency={handleCreateDependency}
          onDeleteDependency={handleDeleteDependency}
          canEditTask={permissions.canEditTask(selectedTask)}
          canContributeTask={permissions.canContributeTask(selectedTask)}
          canComment={Boolean(permissions.role)}
          canEditDocuments={permissions.canEditDocuments}
          onCreateSubtask={
            permissions.canCreateTask
              ? (task) => {
                  if (rejectCompletedTaskChange(task.id)) return;
                  closeTaskDrawer();
                  openCreateTask(TaskStatus.TODO, undefined, false, task.id);
                }
              : undefined
          }
        />
      )}

      <TaskChatDialog
        key={`task-chat-dialog-${chatTask?.id ?? "closed"}`}
        task={chatTask}
        members={members}
        canComment={Boolean(permissions.role)}
        onClose={() => setChatTask(null)}
        onOpenTaskChannel={
          chatTask ? () => handleOpenTaskChannel(chatTask) : undefined
        }
        onOpenTaskThread={
          chatTask ? () => setChannelPickerTask(chatTask) : undefined
        }
        isOpeningChannel={
          openTaskChannelMutation.isPending || openTaskThreadMutation.isPending
        }
      />

      <SelectTaskChannelDialog
        key={`task-select-channel-${channelPickerTask?.id ?? "closed"}`}
        task={channelPickerTask}
        spaceId={projectSpaceStatusQuery.data?.spaceId ?? null}
        isOpen={Boolean(channelPickerTask)}
        isSubmitting={openTaskThreadMutation.isPending}
        onClose={() => setChannelPickerTask(null)}
        onSubmit={({ channelId }) => {
          if (channelPickerTask) {
            handleOpenTaskThread(channelPickerTask, channelId);
          }
        }}
      />

      {permissions.canInviteMembers && (
        <InviteMemberDialog
          key={
            showInviteDialog ? "sidebar-invite-open" : "sidebar-invite-closed"
          }
          open={showInviteDialog}
          projectId={projectId}
          members={projectWithMembers.members}
          pendingInvitations={pendingInvitationsQuery.data ?? []}
          onClose={() => setShowInviteDialog(false)}
        />
      )}

      {(permissions.canManageProject || permissions.canManageLabels) && (
        <ProjectSettingsDialog
          key={`${project.id}-${project.updatedAt ?? ""}-${project.dueDate ?? ""}`}
          project={project}
          open={showProjectSettings}
          isBusy={
            updateProjectMutation.isPending || archiveProjectMutation.isPending
          }
          onClose={() => setShowProjectSettings(false)}
          onSave={handleSaveProjectSettings}
          onArchive={handleArchiveProject}
          canEditProject={permissions.canManageProject}
          showLabelManager={permissions.canManageLabels}
          labels={labels}
          onCreateLabel={
            permissions.canManageLabels ? handleCreateLabel : undefined
          }
          onUpdateLabel={
            permissions.canManageLabels ? handleUpdateLabel : undefined
          }
          onDeleteLabel={
            permissions.canManageLabels ? handleDeleteLabel : undefined
          }
        />
      )}

      <TaskFormDialog
        key={`${showTaskForm}-new-${newTaskStatus}-${newTaskStartDate ?? ""}-${newTaskAllDay}-${newTaskParentId ?? ""}`}
        open={showTaskForm}
        projectId={projectId}
        projectName={project.name}
        projectStartDate={project.startDate}
        projectDueDate={project.dueDate}
        parentTasks={tasks}
        initialParentTaskId={newTaskParentId}
        initialStatus={newTaskStatus}
        initialStartDate={newTaskStartDate}
        initialAllDay={newTaskAllDay}
        onClose={closeTaskForm}
        onSubmit={handleTaskSubmit}
        isSubmitting={createTaskMutation.isPending}
      />
    </div>
  );
}
