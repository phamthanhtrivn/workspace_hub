"use client";
import { useAccountTimezone } from "@/features/user-setting/hooks/use-account-timezone";
import { CustomDatePicker } from "@/components/ui/custom/custom-date-picker";


import { useState } from "react";
import { getDateRangeBounds } from "@/lib/date-range";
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
import { WorkspaceIconPicker } from "@/components/ui/custom/workspace-icon-picker";
import { CustomColorPicker } from "@/components/ui/custom/custom-color-picker";
import type { CreateProjectPayload } from "@/features/project/api/project.api";
import {
  PROJECT_COLOR_OPTIONS,
  PROJECT_DATE_MESSAGES,
  PROJECT_ICON_OPTIONS,
} from "@/features/project/constants/project-form.constants";
import {
  getCreateProjectDateErrors,
  getTodayDateValue,
} from "@/features/project/utils/project-date.utils";
import ProjectPreviewCard from "../ui/project-preview-card";
import { cn } from "@/lib/utils";

interface CreateProjectDialogProps {
  open: boolean;
  onClose: () => void;
  onSubmit?: (payload: CreateProjectPayload) => Promise<void>;
  isSubmitting?: boolean;
}

export default function CreateProjectDialog({
  open,
  onClose,
  onSubmit,
  isSubmitting = false,
}: CreateProjectDialogProps) {
  useAccountTimezone();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [today, setToday] = useState(() => getTodayDateValue());
  const [startDate, setStartDate] = useState(() => getTodayDateValue());
  const [dueDate, setDueDate] = useState("");
  const [selectedColor, setSelectedColor] = useState<string>(
    PROJECT_COLOR_OPTIONS[0],
  );
  const [selectedIcon, setSelectedIcon] = useState<string>(
    PROJECT_ICON_OPTIONS[0],
  );
  const dateErrors = getCreateProjectDateErrors(startDate, dueDate, today);
  const bounds = getDateRangeBounds({ start: startDate, end: dueDate, today, mode: "create", dateOnly: true });
  const hasDateErrors = Boolean(dateErrors.startDate || dateErrors.dueDate);

  const handleStartDateChange = (nextValue: string) => {
    setStartDate(nextValue);
    if (!nextValue) setDueDate("");
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!name.trim() || isSubmitting) return;
    const currentToday = getTodayDateValue();
    setToday(currentToday);
    const currentErrors = getCreateProjectDateErrors(startDate, dueDate, currentToday);
    if (currentErrors.startDate || currentErrors.dueDate) return;

    await onSubmit?.({
      name: name.trim(),
      color: selectedColor,
      icon: selectedIcon,
      description: description.trim() || undefined,
      startDate: startDate || null,
      dueDate: dueDate || null,
    });

    setName("");
    setDescription("");
    setStartDate(getTodayDateValue());
    setDueDate("");
  };

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => !nextOpen && !isSubmitting && onClose()}>
      <DialogContent className="flex max-h-[92dvh] max-w-xl flex-col gap-0 overflow-hidden rounded-dialog border-border bg-card p-0 text-foreground sm:rounded-dialog">
        <form
          onSubmit={handleSubmit}
          onFocusCapture={() => setToday(getTodayDateValue())}
          className="flex min-h-0 max-h-[inherit] flex-col"
        >
          <DialogHeader className="shrink-0 border-b border-border px-4 pt-5 pb-4 pr-12 text-left sm:px-6 sm:pt-6">
            <DialogTitle className="text-section-title font-semibold tracking-tight text-foreground">
              Create Project
            </DialogTitle>
            <DialogDescription className="mt-1 text-sm text-muted-foreground">
              Set up a new workspace project to manage tasks and collaborate with your team.
            </DialogDescription>
          </DialogHeader>

          <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5">
            <ProjectPreviewCard
              name={name}
              description={description}
              icon={selectedIcon}
              color={selectedColor}
            />

            {/* Project Name */}
            <div>
              <label
                htmlFor="project-name"
                className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground"
              >
                Project Name <span className="text-destructive-content">*</span>
              </label>
              <Input
                id="project-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Enter project name..."
                autoFocus
                required
                className="mt-2 h-11 w-full rounded-control border-input bg-card px-3 text-sm font-semibold text-foreground placeholder:font-normal placeholder:text-muted-foreground"
              />
            </div>

            <div>
              <label
                htmlFor="project-description"
                className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground"
              >
                Description <span className="font-semibold normal-case text-muted-foreground">(Optional)</span>
              </label>
              <Textarea
                id="project-description"
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                maxLength={2000}
                rows={3}
                placeholder="Describe the project goals or scope..."
                className="mt-2 min-h-24 resize-none rounded-control border-input bg-card text-sm text-foreground placeholder:font-normal placeholder:text-muted-foreground"
              />
            </div>

            <div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="project-start-date"
                    className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground"
                  >
                    Start Date <span className="font-semibold normal-case text-muted-foreground">(Optional)</span>
                  </label>
                  <CustomDatePicker
                    disabled={isSubmitting}
                    id="project-start-date"
                    value={startDate}
                    onChange={handleStartDateChange}
                    min={today}
                    max={bounds.startMax}
                    invalid={Boolean(dateErrors.startDate)}
                    descriptionId={dateErrors.startDate ? "project-start-date-error" : undefined}
                    triggerClassName="mt-2 h-11 rounded-control border-input bg-card text-sm font-semibold text-foreground"
                    ariaLabel="Start date"
                    allowClear
                  />
                  {dateErrors.startDate && (
                    <p id="project-start-date-error" role="alert" className="mt-2 text-xs font-semibold text-destructive-content">
                      {dateErrors.startDate}
                    </p>
                  )}
                </div>
                <div>
                  <label
                    htmlFor="project-due-date"
                    className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground"
                  >
                    End Date <span className="font-semibold normal-case text-muted-foreground">(Optional)</span>
                  </label>
                  <CustomDatePicker
                    disabled={isSubmitting || !startDate}
                    id="project-due-date"
                    value={dueDate}
                    onChange={nextValue => setDueDate(nextValue)}
                    min={startDate || undefined}
                    invalid={Boolean(dateErrors.dueDate)}
                    descriptionId={dateErrors.dueDate || !startDate ? "project-due-date-description" : undefined}
                    triggerClassName="mt-2 h-11 rounded-control border-input bg-card text-sm font-semibold text-foreground"
                    ariaLabel="End date"
                    allowClear
                  />
                  {(dateErrors.dueDate || !startDate) && (
                    <p
                      id="project-due-date-description"
                      role={dateErrors.dueDate ? "alert" : undefined}
                      className={cn("mt-2 text-xs", dateErrors.dueDate ? "font-semibold text-destructive-content" : "text-muted-foreground")}
                    >
                      {dateErrors.dueDate || PROJECT_DATE_MESSAGES.startDateRequiredForEndDate}
                    </p>
                  )}
                </div>
              </div>
            </div>

            {/* Icon Picker */}
            <fieldset>
              <legend className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Project Icon
              </legend>
              <div className="mt-2">
                <WorkspaceIconPicker value={selectedIcon} onChange={icon => { if (icon) setSelectedIcon(icon); }}
                  disabled={isSubmitting} ariaLabel="Project icon" />
              </div>
            </fieldset>

            {/* Color Picker */}
            <fieldset>
              <legend className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Project Color
              </legend>
              <div className="mt-2">
                <CustomColorPicker value={selectedColor} onChange={setSelectedColor} disabled={isSubmitting} ariaLabel="Project color" />
              </div>
            </fieldset>

          </div>

          <DialogFooter className="flex items-center justify-end gap-2 border-t border-border bg-background px-6 py-4">
            <Button
              type="button"
              variant="outline"
              onClick={onClose}
              disabled={isSubmitting}
              className="cursor-pointer rounded-control border-border font-semibold text-muted-foreground hover:bg-muted"
            >
              Cancel
            </Button>
            <Button loading={isSubmitting}
              type="submit"
              disabled={
                !name.trim() ||
                isSubmitting ||
                hasDateErrors
              }
              className="cursor-pointer rounded-control bg-primary font-semibold text-primary-foreground hover:bg-primary-hover disabled:opacity-50"
            >
              {isSubmitting ? "Creating..." : "Create Project"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
