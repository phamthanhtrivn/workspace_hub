"use client";
import { ChevronRight, FolderKanban } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CollectionPagination } from "@/components/ui/collection-pagination";
import { LoadingState } from "@/components/ui/loading-state";
import { useProjects } from "@/features/project/hooks/use-projects";
import { ProjectIdentityIcon } from "@/features/project/components/ui/project-identity";
import type { PickerProject } from "../../hooks/use-file-picker";

/** Matches the project service's maximum list page size. */
export const PICKER_PROJECT_PAGE_SIZE = 10;

interface PickerProjectListProps {
  page: number;
  search: string;
  searching: boolean;
  disabled?: boolean;
  onPageChange: (page: number) => void;
  onOpen: (project: PickerProject) => void;
}

/** Lists projects the user owns or is an active member of. */
export function PickerProjectList({
  page,
  search,
  searching,
  disabled,
  onPageChange,
  onOpen,
}: PickerProjectListProps) {
  const query = useProjects({
    page,
    limit: PICKER_PROJECT_PAGE_SIZE,
    search: search || undefined,
  });
  const projects = query.data?.data ?? [];

  return (
    <>
      <div
        className="max-h-[min(22rem,40dvh)] min-h-32 overflow-y-auto overscroll-contain rounded-panel border border-border"
        aria-busy={query.isFetching || searching}
      >
        {query.isPending || searching ? (
          <LoadingState label="Loading projects..." className="p-5" />
        ) : query.isError ? (
          <div role="alert" className="space-y-2 p-4 text-sm">
            <p>Unable to load projects.</p>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void query.refetch()}
            >
              Try again
            </Button>
          </div>
        ) : projects.length === 0 ? (
          <div className="grid justify-items-center gap-2 p-6 text-sm text-muted-foreground">
            <FolderKanban className="size-6" aria-hidden="true" />
            No projects
          </div>
        ) : (
          projects.map((project) => (
            <Button
              key={project.id}
              variant="unstyled"
              disabled={disabled}
              onClick={() => onOpen({ id: project.id, name: project.name })}
              className="flex w-full min-w-0 items-center gap-3 border-b border-border px-3 py-3 text-left last:border-b-0"
            >
              <ProjectIdentityIcon
                icon={project.icon}
                color={project.color}
                className="size-9"
              />
              <span className="min-w-0 flex-1 truncate text-sm font-medium">
                {project.name}
              </span>
              <ChevronRight
                className="size-4 shrink-0 text-muted-foreground"
                aria-hidden="true"
              />
            </Button>
          ))
        )}
      </div>
      {query.data && !query.isError && (
        <CollectionPagination
          page={query.data.meta.page}
          limit={PICKER_PROJECT_PAGE_SIZE}
          total={query.data.meta.total}
          totalPages={query.data.meta.totalPages}
          disabled={disabled || searching}
          onPageChange={onPageChange}
        />
      )}
    </>
  );
}
