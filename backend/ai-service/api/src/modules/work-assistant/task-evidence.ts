import {
  BadRequestException,
  ForbiddenException,
  PayloadTooLargeException,
} from "@nestjs/common";
import { z } from "zod";
import type { Actor } from "../../common/types";
import { resolveDocuments } from "../../infrastructure/integrations/document.client";
import { rag } from "../../infrastructure/integrations/rag.client";
import { workContextRequest } from "../../infrastructure/integrations/work-context.client";
import { downloadSource } from "../sources/source-download";
import {
  attachmentExcerpts,
  extractionSchema,
} from "../conversation-ai/attachment-summary";
import type {
  TaskDocumentRevision,
  TaskEvidence,
  WorkScope,
} from "./work-assistant.types";

const FILE_LIMIT = 4;
const TEXT_BYTES_PER_FILE = 6000;
const detailSchema = z.object({
  id: z.uuid(),
  projectId: z.uuid(),
  title: z.string(),
  description: z.string().nullable(),
  priority: z.string(),
  status: z.string(),
  dueDate: z.string().nullable(),
  startDate: z.string().nullable(),
  assignees: z.array(z.string()),
  checklists: z.array(z.object({ title: z.string(), completed: z.boolean() })),
  children: z.array(
    z.object({ id: z.uuid(), title: z.string(), status: z.string() }),
  ),
  dependenciesTo: z.array(
    z.object({
      predecessor: z.object({ title: z.string(), status: z.string() }),
    }),
  ),
  comments: z.array(
    z.object({
      id: z.uuid(),
      createdAt: z.string(),
      content: z.string(),
      author: z.string(),
    }),
  ),
  documentAttachments: z.array(
    z.object({ documentItemId: z.uuid(), name: z.string() }),
  ),
  partialComments: z.boolean(),
  partialDetail: z.boolean().default(false),
});

export async function taskDocumentIds(
  actor: Actor,
  scope: WorkScope,
  signal?: AbortSignal,
) {
  const result = await workContextRequest(
    "project",
    "task-access",
    {
      projectId: scope.projectId,
      taskId: scope.taskId,
      userId: actor.id,
    },
    signal,
  );
  return new Set(
    z.object({ documentIds: z.array(z.uuid()) }).parse(result).documentIds,
  );
}

export async function taskPermissionState(actor: Actor, scope: WorkScope) {
  const ids = [...(await taskDocumentIds(actor, scope))].sort();
  const state: string[] = [];
  for (let start = 0; start < ids.length; start += FILE_LIMIT) {
    const group = ids.slice(start, start + FILE_LIMIT);
    state.push(
      ...(await Promise.all(
        group.map(async (documentId) => {
          try {
            const [file] = await resolveDocuments(
              actor,
              [{ documentId }],
              false,
              undefined,
              scope.projectId,
            );
            return documentId + ":" + file.revision;
          } catch (error) {
            if (error instanceof ForbiddenException)
              return documentId + ":denied";
            throw error;
          }
        }),
      )),
    );
  }
  return state;
}

export async function authorizeTaskEvidence(
  actor: Actor,
  scope: WorkScope,
  revisions: TaskDocumentRevision[],
  signal?: AbortSignal,
) {
  const linked = await taskDocumentIds(actor, scope, signal);
  if (revisions.some((r) => !linked.has(r.documentId)))
    throw new ForbiddenException();
  if (!revisions.length) return;
  for (let offset = 0; offset < revisions.length; offset += FILE_LIMIT) {
    const group = revisions.slice(offset, offset + FILE_LIMIT);
    const current = await resolveDocuments(
      actor,
      group.map(({ documentId }) => ({ documentId })),
      false,
      signal,
      scope.projectId,
    );
    if (
      group.some(
        (r) =>
          !current.some(
            (m) =>
              m.documentId === r.documentId &&
              m.versionId === r.versionId &&
              m.revision === r.revision,
          ),
      )
    )
      throw new ForbiddenException("Task document access or version changed");
  }
}

export async function readTaskEvidence(
  actor: Actor,
  scope: WorkScope,
  question: string,
  requestId: string,
  signal: AbortSignal,
) {
  const detail = detailSchema.parse(
    await workContextRequest(
      "project",
      "task-detail",
      {
        projectId: scope.projectId,
        taskId: scope.taskId,
        userId: actor.id,
        question,
      },
      signal,
    ),
  );
  if (detail.id !== scope.taskId || detail.projectId !== scope.projectId)
    throw new ForbiddenException();
  const { comments, documentAttachments, partialComments, partialDetail, ...facts } = detail;
  const url = `/projects/${detail.projectId}?taskId=${detail.id}`;
  const evidence: TaskEvidence = {
    facts: { ...facts, url },
    comments: comments.map(({ id, ...c }) => ({
      ...c,
      url: url + "&focus=comments&commentId=" + id,
    })),
    files: [],
    partial: partialDetail || partialComments || documentAttachments.length > FILE_LIMIT,
  };
  const revisions: TaskDocumentRevision[] = [];
  const mentioned = (name: string) =>
    Number(question.toLowerCase().includes(name.toLowerCase()));
  const selected = documentAttachments
    .sort((a, b) => mentioned(b.name) - mentioned(a.name))
    .slice(0, FILE_LIMIT);
  for (const attachment of selected) {
    try {
      const [manifest] = await resolveDocuments(
        actor,
        [{ documentId: attachment.documentItemId }],
        true,
        signal,
        scope.projectId,
      );
      if (manifest?.documentId !== attachment.documentItemId)
        throw new ForbiddenException();
      const bytes = await downloadSource(manifest, signal);
      const result = extractionSchema.parse(
        await rag(
          "/extract",
          {
            scopeId: requestId,
            name: manifest.name,
            content: bytes.toString("base64"),
          },
          signal,
        ),
      );
      const { excerpts, truncated } = attachmentExcerpts(
        result.pages,
        TEXT_BYTES_PER_FILE,
      );
      evidence.files.push({
        name: manifest.name,
        url: "/documents?documentId=" + manifest.documentId,
        pages: excerpts,
        status: truncated ? "partial" : "read",
      });
      revisions.push({
        documentId: manifest.documentId,
        versionId: manifest.versionId,
        revision: manifest.revision,
      });
      evidence.partial ||= truncated || result.images.length > 0;
    } catch (error) {
      signal.throwIfAborted();
      evidence.partial = true;
      let status = "unavailable";
      if (error instanceof ForbiddenException)
        status = "removed or access denied";
      if (error instanceof PayloadTooLargeException)
        status = "file exceeds size limit";
      if (error instanceof BadRequestException) status = error.message;
      evidence.files.push({ name: attachment.name, status });
    }
  }
  for (const omitted of documentAttachments.slice(FILE_LIMIT)) {
    evidence.files.push({
      name: omitted.name,
      status: "not read in this answer",
    });
  }
  return { evidence, revisions };
}
