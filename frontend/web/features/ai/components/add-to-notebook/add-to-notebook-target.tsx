"use client";
import Link from "next/link";
import { ArrowLeft, ArrowUpRight, CheckCircle2, FileText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LoadingState } from "@/components/ui/loading-state";
import {
  ADD_TO_NOTEBOOK_MESSAGES,
  notebookPath,
} from "../../constants/add-to-notebook";
import { useAddToNotebook } from "../../hooks/use-add-to-notebook";
import { useNotebook } from "../../hooks/use-notebook";
import {
  notebookSourceName,
  type NotebookSourceInput,
} from "../../types/add-to-notebook";
import type { NotebookListItem } from "../../types/notebook-list";
import { NOTEBOOK_SOURCE_LIMIT } from "../../utils/notebook-source-selection";
import { NotebookIcon } from "../notebook-identity";

interface AddToNotebookTargetProps {
  notebook: NotebookListItem;
  input: NotebookSourceInput;
  onBack: () => void;
  onClose: () => void;
}

/** Confirms one notebook, adds the file, then offers to open the notebook. */
export function AddToNotebookTarget({
  notebook,
  input,
  onBack,
  onClose,
}: AddToNotebookTargetProps) {
  const detail = useNotebook(notebook.id);
  const sources = detail.data?.sources ?? [];
  const adder = useAddToNotebook(notebook.id, sources, detail.refresh);
  const adding = adder.status === "adding";
  const added = adder.status === "added";
  const ready = !!detail.data && !detail.isError;
  const full = sources.length >= NOTEBOOK_SOURCE_LIMIT;

  return (
    <div className="space-y-4">
      <div className="flex min-w-0 items-center gap-3 rounded-panel border border-border p-3">
        <NotebookIcon theme={notebook.color_theme} className="size-9" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{notebook.title}</p>
          <p className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            <FileText className="size-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">{notebookSourceName(input)}</span>
          </p>
        </div>
      </div>
      {detail.isPending && (
        <LoadingState
          label={ADD_TO_NOTEBOOK_MESSAGES.loadingNotebook}
          className="p-3"
        />
      )}
      {detail.isError && (
        <p role="alert" className="text-sm text-destructive-content">
          {ADD_TO_NOTEBOOK_MESSAGES.notebookFailed}
        </p>
      )}
      {ready && full && !added && (
        <p role="status" className="text-sm text-warning-content">
          {ADD_TO_NOTEBOOK_MESSAGES.full}
        </p>
      )}
      {added && (
        <p
          role="status"
          className="flex items-center gap-2 text-sm text-success-content"
        >
          <CheckCircle2 className="size-4" aria-hidden="true" />
          {ADD_TO_NOTEBOOK_MESSAGES.added}
        </p>
      )}
      {adder.error && (
        <p role="alert" className="text-sm text-destructive-content">
          {adder.error}
        </p>
      )}
      {adder.rejections.length > 0 && (
        <ul role="alert" className="space-y-1 text-sm text-destructive-content">
          {adder.rejections.map((file, index) => (
            <li key={`${index}:${file.name}`}>{file.message}</li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        {added ? (
          <>
            <Button variant="outline" onClick={onClose}>
              Done
            </Button>
            <Button asChild>
              <Link href={notebookPath(notebook.id)}>
                Open notebook
                <ArrowUpRight aria-hidden="true" />
              </Link>
            </Button>
          </>
        ) : (
          <>
            <Button variant="outline" disabled={adding} onClick={onBack}>
              <ArrowLeft aria-hidden="true" />
              Back
            </Button>
            <Button
              loading={adding}
              disabled={!ready || full}
              onClick={() => void adder.add(input)}
            >
              {ADD_TO_NOTEBOOK_MESSAGES.title}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
