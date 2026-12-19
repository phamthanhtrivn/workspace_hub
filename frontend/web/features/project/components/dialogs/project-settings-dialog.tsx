"use client";
import { useAccountTimezone } from "@/features/user-setting/hooks/use-account-timezone";
import { PERMISSION_REASON } from "@/lib/permission-feedback";
import { CustomDatePicker } from "@/components/ui/custom/custom-date-picker";


import { useState } from "react";
import { getDateRangeErrors, hasDateRangeErrors } from "@/lib/date-range";
import { Archive } from "lucide-react";
import type { UpdateProjectPayload } from "@/features/project/api/project.api";
import {
  ProjectStatus,
  type Project,
  type TaskLabel,
} from "@/features/project/types/project";
import {
  PROJECT_STATUS_SELECT_OPTIONS,
} from "@/features/project/constants/project.constants";
import { PROJECT_DATE_MESSAGES } from "@/features/project/constants/project-form.constants";
import { getTodayDateValue } from "@/features/project/utils/project-date.utils";
import { WorkspaceIconPicker } from "@/components/ui/custom/workspace-icon-picker";
import { CustomColorPicker } from "@/components/ui/custom/custom-color-picker";
import { ProjectLabelManager } from "../forms/project-label-manager";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ProjectSelect } from "../ui/project-form-controls";
import ProjectPreviewCard from "../ui/project-preview-card";

export default function ProjectSettingsDialog({
  project,
  open,
  isBusy,
  onClose,
  onSave,
  onArchive,
  canEditProject = true,
  showLabelManager = false,
  labels = [],
  onCreateLabel,
  onUpdateLabel,
  onDeleteLabel,
}: {
  project: Project;
  open: boolean;
  isBusy?: boolean;
  onClose: () => void;
  onSave: (payload: UpdateProjectPayload) => Promise<void>;
  onArchive: () => Promise<void>;
  canEditProject?: boolean;
  showLabelManager?: boolean;
  labels?: TaskLabel[];
  onCreateLabel?: (payload: { name: string; color: string }) => Promise<void>;
  onUpdateLabel?: (
    labelId: string,
    payload: { name: string; color: string },
  ) => Promise<void>;
  onDeleteLabel?: (labelId: string) => Promise<void>;
}) {
  useAccountTimezone();
  const [name, setName] = useState(project.name);
  const [description, setDescription] = useState(project.description || "");
  const [selectedColor, setSelectedColor] = useState(project.color);
  const [selectedIcon, setSelectedIcon] = useState(project.icon);
  const [status, setStatus] = useState(project.status);
  const startDate = project.startDate?.slice(0, 10) || "";
  const initialDueDate = project.dueDate?.slice(0, 10) || "";
  const [today, setToday] = useState(() => getTodayDateValue());
  const [dueDate, setDueDate] = useState(initialDueDate);
  const [pendingAction, setPendingAction] = useState<"save" | "archive" | null>(null);
  const minEndDate = startDate && startDate > today ? startDate : today;
  const baseDateErrors = getDateRangeErrors({
    start: startDate,
    end: dueDate,
    mode: "edit",
    dateOnly: true,
    allowExistingEndWithoutStart: true,
  });
  const isNewPastEndDate = Boolean(
    dueDate && dueDate !== initialDueDate && dueDate < today,
  );
  const dateErrors = {
    ...baseDateErrors,
    end:
      baseDateErrors.end ??
      (isNewPastEndDate ? PROJECT_DATE_MESSAGES.endDateInPast : undefined),
  };

  const isArchived = project.archived || project.status === ProjectStatus.ARCHIVED;
  const isCompleted = project.status === ProjectStatus.COMPLETED;
  const fieldsDisabled = Boolean(isBusy || isArchived || isCompleted);
  const statusOptions = isArchived
    ? PROJECT_STATUS_SELECT_OPTIONS.filter(
        (item) =>
          item.value === ProjectStatus.ARCHIVED ||
          item.value === ProjectStatus.ACTIVE,
      )
    : PROJECT_STATUS_SELECT_OPTIONS;

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canEditProject || isCompleted || isBusy) return;
    if (isArchived) {
      if (status !== ProjectStatus.ACTIVE) return;
      setPendingAction("save");
      try {
        await onSave({ status: ProjectStatus.ACTIVE });
      } finally {
        setPendingAction(null);
      }
      return;
    }
    if (!name.trim()) return;
    const currentToday = getTodayDateValue();
    setToday(currentToday);
    if (
      hasDateRangeErrors(baseDateErrors) ||
      Boolean(dueDate && dueDate !== initialDueDate && dueDate < currentToday)
    ) {
      return;
    }
    setPendingAction("save");
    try {
      await onSave({
        name: name.trim(),
        color: selectedColor,
        icon: selectedIcon,
        description: description.trim(),
        status,
        dueDate: dueDate || null,
      });
    } finally {
      setPendingAction(null);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => !nextOpen && !isBusy && onClose()}>
      <DialogContent className="flex max-w-lg flex-col p-0 gap-0 overflow-hidden rounded-dialog border-border bg-card sm:rounded-dialog">
        <form
          onSubmit={(event) => void handleSubmit(event)}
          onFocusCapture={() => setToday(getTodayDateValue())}
          className="flex min-h-0 max-h-[inherit] flex-col"
        >
          <DialogHeader className="shrink-0 px-5 pt-5 pb-4 pr-12 text-left border-b border-border">
            <DialogTitle className="text-section-title font-semibold text-foreground">
              {canEditProject ? "Project Settings" : "Project Labels"}
            </DialogTitle>
            <DialogDescription className="mt-1 text-xs font-semibold text-muted-foreground">
              {canEditProject
                ? "Update project details, status, timelines, and manage labels."
                : "Manage custom task tags and labels for this project."}
            </DialogDescription>
          </DialogHeader>

          <div className="min-h-0 flex-1 space-y-4 px-5 py-5 overflow-y-auto">
            <ProjectPreviewCard
              name={name}
              description={description}
              icon={selectedIcon}
              color={selectedColor}
              fallbackName={project.name || "Untitled Project"}
            />

            {canEditProject && (
              <>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="block text-xs font-semibold text-muted-foreground">
                    Start Date <span className="text-destructive-content">*</span>
                    <CustomDatePicker
                      disabled
                      value={startDate}
                      onChange={() => undefined}
                      triggerClassName="mt-1 h-10 rounded-control border-input text-xs font-semibold"
                      ariaLabel="Start date"
                      allowClear={false}
                    />
                  </label>
                  <label className="block text-xs font-semibold text-muted-foreground">
                    End Date
                    <CustomDatePicker
                      disabled={fieldsDisabled}
                      value={dueDate}
                      onChange={nextValue => setDueDate(nextValue)}
                      min={minEndDate}
                      invalid={Boolean(dateErrors.end)}
                      descriptionId={dateErrors.end ? "settings-end-description" : undefined}
                      triggerClassName="mt-1 h-10 rounded-control border-input text-xs font-semibold"
                      ariaLabel="End date"
                      allowClear
                    />
                    {dateErrors.end && <p id="settings-end-description" role="alert"
                      className="mt-1 text-xs text-destructive-content">{dateErrors.end}</p>}
                  </label>
                </div>

                <label className="block text-xs font-semibold text-muted-foreground">
                  Project Name <span className="text-destructive-content">*</span>
                  <Input
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    disabled={fieldsDisabled}
                    required
                    placeholder="Project name"
                    className="mt-1 h-10 rounded-control border-input text-xs font-semibold"
                  />
                </label>

                <label className="block text-xs font-semibold text-muted-foreground">
                  Description
                  <Textarea
                    value={description}
                    onChange={(event) => setDescription(event.target.value)}
                    disabled={fieldsDisabled}
                    rows={3}
                    placeholder="Optional project description..."
                    className="mt-1 resize-none rounded-control border-input text-xs font-medium"
                  />
                </label>

                <fieldset>
                  <legend className="block text-xs font-semibold text-muted-foreground">
                    Project Icon
                  </legend>
                  <div className="mt-2">
                    <WorkspaceIconPicker value={selectedIcon} onChange={icon => { if (icon) setSelectedIcon(icon); }}
                      disabled={fieldsDisabled} ariaLabel="Project icon" />
                  </div>
                </fieldset>

                <fieldset>
                  <legend className="block text-xs font-semibold text-muted-foreground">
                    Project Color
                  </legend>
                  <div className="mt-2">
                    <CustomColorPicker value={selectedColor} onChange={setSelectedColor} disabled={fieldsDisabled} ariaLabel="Project color" />
                  </div>
                </fieldset>

                <div>
                  <span className="block mb-1 text-xs font-semibold text-muted-foreground">
                    Status
                  </span>
                  <ProjectSelect
                    value={status}
                    options={statusOptions.map((item) => ({
                      value: item.value,
                      label: item.label,
                    }))}
                    onChange={(val) => setStatus(val as ProjectStatus)}
                    disabled={isBusy || isCompleted}
                    ariaLabel="Project status"
                    className="w-full h-10"
                  />
                  {isArchived && (
                    <p className="mt-1.5 text-xs text-muted-foreground">
                      Archived projects are read-only. Switch status to Active and save to restore.
                    </p>
                  )}
                  {isCompleted && (
                    <p className="mt-1.5 text-xs text-muted-foreground">
                      Completed projects are final and read-only.
                    </p>
                  )}
                </div>
              </>
            )}

            {showLabelManager ? (
              <ProjectLabelManager
                labels={labels}
                onCreateLabel={onCreateLabel}
                onUpdateLabel={onUpdateLabel}
                onDeleteLabel={onDeleteLabel}
              />
            ) : null}
          </div>

          <DialogFooter className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border bg-background px-5 py-4">
            {canEditProject && !isArchived && !isCompleted ? (
              <Button
                type="button"
                variant="ghost"
                loading={isBusy && pendingAction === "archive"}
                disabled={isBusy}
                onClick={() => {
                  setPendingAction("archive");
                  void onArchive().finally(() => setPendingAction(null));
                }}
                className="cursor-pointer inline-flex items-center gap-1.5 rounded-control px-3 text-xs font-semibold text-destructive-content hover:bg-destructive-soft hover:text-destructive-content disabled:opacity-50"
              >
                <Archive className="h-3.5 w-3.5" /> Archive Project
              </Button>
            ) : (
              <span />
            )}
            <div className="ml-auto flex gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={onClose}
                className="cursor-pointer rounded-control font-semibold text-muted-foreground hover:bg-muted"
              >
                Cancel
              </Button>
              {!isCompleted && (
                <Button disabledReason={!(canEditProject) ? PERMISSION_REASON.projectAdmin : undefined} loading={isBusy && pendingAction === "save"}
                  type="submit"
                  disabled={
                    isBusy ||
                    (isArchived
                      ? status !== ProjectStatus.ACTIVE
                      : !name.trim() || hasDateRangeErrors(dateErrors))
                  }
                  className="cursor-pointer rounded-control bg-primary font-semibold text-primary-foreground hover:bg-primary-hover disabled:opacity-50"
                >
                  {isBusy && pendingAction === "save"
                    ? "Saving..."
                    : isArchived
                      ? "Restore Project"
                      : "Save Changes"}
                </Button>
              )}
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
