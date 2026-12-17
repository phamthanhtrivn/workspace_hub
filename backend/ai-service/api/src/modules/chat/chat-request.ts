import { AI_UI_MESSAGES } from "../../common/ai-ui.messages";
import { ConflictException, NotFoundException } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { transaction } from "../../infrastructure/database/database";
import { TooManyRequestsException } from "../../common/errors/rate-limit.exception";
import type { Citation, Snapshot } from "../../common/types";

export async function startChatRequest(
  ownerId: string,
  notebookId: string,
  requestId: string,
  signal?: AbortSignal,
) {
  try {
    await transaction(async (client) => {
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtextextended($1,8087))",
        [ownerId],
      );
      signal?.throwIfAborted();
      await client.query(
        `UPDATE notebook_ai.requests
         SET status='FAILED',updated_at=now()
         WHERE owner_id=$1 AND status='RUNNING' AND created_at<now()-interval '3 minutes'`,
        [ownerId],
      );
      const {
        rows: [usage],
      } = await client.query(
        `SELECT count(*) FILTER (WHERE status='RUNNING')::int active,
        count(*) FILTER (WHERE status IN ('RUNNING','COMPLETED') AND created_at>now()-interval '1 minute')::int recent
        FROM notebook_ai.requests WHERE owner_id=$1`,
        [ownerId],
      );
      if (usage.active >= 2)
        throw new TooManyRequestsException(AI_UI_MESSAGES.CHAT_BUSY);
      if (usage.recent >= 10)
        throw new TooManyRequestsException(AI_UI_MESSAGES.REQUEST_RATE_LIMIT);
      await client.query(
        "INSERT INTO notebook_ai.requests(id,notebook_id,owner_id) VALUES($1,$2,$3)",
        [requestId, notebookId, ownerId],
      );
      signal?.throwIfAborted();
    });
  } catch (error) {
    if ((error as { code?: string }).code === "23505")
      throw new ConflictException(AI_UI_MESSAGES.CHAT_ALREADY_RUNNING);
    throw error;
  }
}

export async function cancelChatRequest(
  ownerId: string,
  notebookId: string,
  requestId: string,
) {
  await transaction(async (client) => {
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtextextended($1,8087))",
      [ownerId],
    );
    const notebook = await client.query(
      "SELECT id FROM notebook_ai.notebooks WHERE id=$1 AND owner_id=$2 FOR KEY SHARE",
      [notebookId, ownerId],
    );
    if (!notebook.rows.length) throw new NotFoundException();
    // Remember cancellation even when it arrives before request registration.
    const canceled = await client.query(
      `INSERT INTO notebook_ai.requests(id,notebook_id,owner_id,status)
       VALUES($1,$2,$3,'CANCELLED') ON CONFLICT(id) DO UPDATE
       SET status=CASE WHEN requests.status='RUNNING' THEN 'CANCELLED' ELSE requests.status END,
           updated_at=now()
       WHERE requests.owner_id=$3 AND requests.notebook_id=$2 RETURNING id`,
      [requestId, notebookId, ownerId],
    );
    if (!canceled.rows.length) throw new NotFoundException();
  });
}

export async function completeChatRequest(
  requestId: string,
  notebookId: string,
  answer: { content: string; citations: Citation[] },
  snapshot: Snapshot[],
) {
  const id = randomUUID();
  await transaction(async (client) => {
    const {
      rows: [request],
    } = await client.query(
      "SELECT status FROM notebook_ai.requests WHERE id=$1 FOR UPDATE",
      [requestId],
    );
    if (request?.status !== "RUNNING")
      throw new Error(AI_UI_MESSAGES.CHAT_CANCELED);
    await client.query(
      "INSERT INTO notebook_ai.messages(id,notebook_id,role,content,citations,sources) VALUES($1,$2,'ASSISTANT',$3,$4,$5)",
      [
        id,
        notebookId,
        answer.content,
        JSON.stringify(answer.citations),
        JSON.stringify(snapshot),
      ],
    );
    await client.query(
      "UPDATE notebook_ai.requests SET status='COMPLETED',updated_at=now() WHERE id=$1",
      [requestId],
    );
  });

  return id;
}
