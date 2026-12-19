"use client";

import { useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import { ProjectStatus } from "@/features/project/types/project";
import { PROJECT_STATUS_SELECT_OPTIONS } from "@/features/project/constants/project.constants";
import { ProjectStatusBadge } from "./status-badge";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { cn } from "@/lib/utils";

interface ProjectStatusSelectProps {
  projectName: string;
  status: ProjectStatus;
  archived: boolean;
  canEdit: boolean;
  isUpdating?: boolean;
  onChange: (nextStatus: ProjectStatus) => Promise<void>;
}

export function ProjectStatusSelect({
  projectName,
  status,
  archived,
  canEdit,
  isUpdating = false,
  onChange,
}: ProjectStatusSelectProps) {
  const [open, setOpen] = useState(false);
  const isCompleted = status === ProjectStatus.COMPLETED;
  const isArchived = archived || status === ProjectStatus.ARCHIVED;

  if (!canEdit || isCompleted) {
    return <ProjectStatusBadge status={status} />;
  }

  const options = isArchived
    ? PROJECT_STATUS_SELECT_OPTIONS.filter(
        (option) =>
          option.value === ProjectStatus.ARCHIVED ||
          option.value === ProjectStatus.ACTIVE,
      )
    : PROJECT_STATUS_SELECT_OPTIONS;

  const handleSelect = async (nextStatus: ProjectStatus) => {
    setOpen(false);
    if (nextStatus === status || isUpdating) return;
    await onChange(nextStatus);
  };

  return (
    <div onClick={(event) => event.stopPropagation()}>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            disabled={isUpdating}
            aria-label={`Change status for ${projectName}`}
            className="inline-flex cursor-pointer items-center gap-1 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-wait disabled:opacity-60"
          >
            <ProjectStatusBadge status={status} />
            <ChevronDown
              aria-hidden="true"
              className="size-3.5 text-muted-foreground"
            />
          </button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          className="w-44 p-1.5"
          onClick={(event) => event.stopPropagation()}
        >
          <div className="flex flex-col gap-0.5" role="listbox">
            {options.map((option) => {
              const selected = option.value === status;
              return (
                <button
                  key={option.value}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  disabled={isUpdating}
                  onClick={() => void handleSelect(option.value)}
                  className={cn(
                    "flex w-full cursor-pointer items-center justify-between rounded-control px-2 py-1.5 text-left text-xs font-medium transition hover:bg-accent",
                    selected && "bg-accent/60",
                  )}
                >
                  <ProjectStatusBadge status={option.value} />
                  {selected ? (
                    <Check
                      aria-hidden="true"
                      className="size-3.5 text-info-content"
                    />
                  ) : null}
                </button>
              );
            })}
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}
