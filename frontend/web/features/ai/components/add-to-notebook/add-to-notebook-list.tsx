"use client";
import { ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CollectionPagination } from "@/components/ui/collection-pagination";
import { LoadingState } from "@/components/ui/loading-state";
import { SearchInput } from "@/components/ui/search-input";
import { ADD_TO_NOTEBOOK_MESSAGES } from "../../constants/add-to-notebook";
import { useNotebookList } from "../../hooks/use-notebook-list";
import { NOTEBOOK_PAGE_SIZE } from "../../types/notebook-list";
import type { NotebookListItem } from "../../types/notebook-list";
import { NOTEBOOK_SOURCE_LIMIT } from "../../utils/notebook-source-selection";
import { NotebookIcon } from "../notebook-identity";

interface AddToNotebookListProps {
  userId: string;
  onSelect: (notebook: NotebookListItem) => void;
}

export function AddToNotebookList({
  userId,
  onSelect,
}: AddToNotebookListProps) {
  const list = useNotebookList(userId);
  const { query, filters } = list;
  const notebooks = query.data?.data ?? [];

  return (
    <div className="space-y-3">
      <SearchInput
        aria-label={ADD_TO_NOTEBOOK_MESSAGES.searchLabel}
        placeholder={ADD_TO_NOTEBOOK_MESSAGES.searchPlaceholder}
        value={filters.search}
        onChange={(event) => list.setSearch(event.target.value)}
        onClear={() => list.setSearch("")}
      />
      <div
        className="max-h-[min(22rem,40dvh)] min-h-32 overflow-y-auto overscroll-contain rounded-panel border border-border"
        aria-busy={query.isFetching || list.searching}
      >
        {query.isPending || list.searching ? (
          <LoadingState label="Loading notebooks..." className="p-5" />
        ) : query.isError ? (
          <div role="alert" className="space-y-2 p-4 text-sm">
            <p>{ADD_TO_NOTEBOOK_MESSAGES.loadFailed}</p>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void query.refetch()}
            >
              Try again
            </Button>
          </div>
        ) : notebooks.length === 0 ? (
          <p className="grid place-items-center p-6 text-center text-sm text-muted-foreground">
            {ADD_TO_NOTEBOOK_MESSAGES.empty}
          </p>
        ) : (
          notebooks.map((notebook) => {
            const full = notebook.sources_count >= NOTEBOOK_SOURCE_LIMIT;

            return (
              <Button
                key={notebook.id}
                variant="unstyled"
                disabled={full}
                onClick={() => onSelect(notebook)}
                className="flex w-full min-w-0 items-center gap-3 border-b border-border px-3 py-3 text-left last:border-b-0"
              >
                <NotebookIcon theme={notebook.color_theme} className="size-9" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">
                    {notebook.title}
                  </span>
                  <span className="block text-xs text-muted-foreground">
                    {full
                      ? ADD_TO_NOTEBOOK_MESSAGES.full
                      : `${notebook.sources_count}/${NOTEBOOK_SOURCE_LIMIT} sources`}
                  </span>
                </span>
                <ChevronRight
                  className="size-4 shrink-0 text-muted-foreground"
                  aria-hidden="true"
                />
              </Button>
            );
          })
        )}
      </div>
      {query.data && !query.isError && (
        <CollectionPagination
          page={query.data.meta.page}
          limit={NOTEBOOK_PAGE_SIZE}
          total={query.data.meta.total}
          totalPages={query.data.meta.totalPages}
          disabled={list.searching}
          onPageChange={list.setPage}
        />
      )}
    </div>
  );
}
