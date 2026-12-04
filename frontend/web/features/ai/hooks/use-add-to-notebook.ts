"use client";
import { useRef, useState } from "react";
import { isAxiosError } from "axios";
import { store } from "@/store/store";
import { getActionErrorMessage } from "@/lib/permission-feedback";
import { fileCopyAttempt } from "@/features/documents/utils/file-copy-attempt";
import { notebooksApi } from "../api/notebooks.api";
import { ADD_TO_NOTEBOOK_MESSAGES } from "../constants/add-to-notebook";
import type { Source } from "../types";
import type { NotebookSourceInput } from "../types/add-to-notebook";
import { validateUploadBatch } from "../upload";
import { useSourceUpload } from "./use-source-upload";

export type AddToNotebookStatus = "idle" | "adding" | "added";

const STALE_COPY_STATUSES = [410, 412];

/** Adds one external file to a notebook as a source. */
export function useAddToNotebook(
  notebookId: string,
  sources: Source[],
  refresh: () => Promise<unknown>,
) {
  const upload = useSourceUpload(notebookId, sources, refresh);
  const running = useRef(false);
  const [status, setStatus] = useState<AddToNotebookStatus>("idle");
  const [error, setError] = useState("");

  const addDocument = async (
    input: Extract<NotebookSourceInput, { kind: "document" }>,
    actorId: string,
  ) => {
    if (sources.some((source) => source.document_id === input.documentId))
      throw new Error(ADD_TO_NOTEBOOK_MESSAGES.alreadyAdded);
    validateUploadBatch([{ name: input.name, size: input.sizeBytes }], sources);
    const refs = [{ id: input.documentId }];
    const attempt = await fileCopyAttempt(
      actorId,
      `notebook:${notebookId}`,
      refs,
    );
    try {
      await notebooksApi.addCopies(notebookId, refs, attempt.operationId);
      attempt.complete();
    } catch (cause) {
      if (
        isAxiosError(cause) &&
        STALE_COPY_STATUSES.includes(cause.response?.status ?? 0)
      )
        attempt.complete();
      throw cause;
    }
    try {
      await refresh();
    } catch {
      /* The source was added; the notebook refreshes on its next poll. */
    }

    return true;
  };

  const add = async (input: NotebookSourceInput) => {
    if (running.current) return;
    running.current = true;
    setStatus("adding");
    setError("");
    const actorId = store.getState().auth.userId;
    let added = false;
    try {
      if (!actorId) throw new Error(ADD_TO_NOTEBOOK_MESSAGES.accountChanged);
      added =
        input.kind === "file"
          ? await upload.uploadFiles([input.file])
          : await addDocument(input, actorId);
    } catch (cause) {
      setError(
        getActionErrorMessage(
          cause,
          cause instanceof Error
            ? cause.message
            : ADD_TO_NOTEBOOK_MESSAGES.failed,
        ),
      );
    } finally {
      running.current = false;
      setStatus(added ? "added" : "idle");
    }
  };

  return {
    add,
    status,
    error: error || upload.error,
    rejections: upload.rejections,
    stage: upload.stage,
  };
}
