import { AI_UI_MESSAGES } from "../../common/ai-ui.messages";
import { Injectable, NotFoundException } from "@nestjs/common";
import type { Actor } from "../../common/types";
import { WorkContextService } from "./work-context";
import { WorkStore, type WorkSession } from "./work-store";
import { contextAudience } from "./work-assistant.schemas";
import type {
  ConversationContext,
  StoredMessage,
  WorkScope,
} from "./work-assistant.types";

@Injectable()
export class WorkAssistantAccessService {
  constructor(
    private readonly context: WorkContextService,
    private readonly store: WorkStore,
  ) {}
  scope(context: ConversationContext): WorkScope {
    return {
      ...(context.projectId ? { projectId: context.projectId } : {}),
      audience: contextAudience(context),
      ...(context.taskId ? { taskId: context.taskId } : {}),
    };
  }

  sessionScope(session: WorkSession): WorkScope {
    return this.scope({
      contextType: session.context_type,
      taskId: session.task_id ?? undefined,
      projectId: session.project_id ?? undefined,
    });
  }

  async visible(actor: Actor, messages: StoredMessage[], signal?: AbortSignal) {
    const references = [...new Set(messages.flatMap((m) => m.project_ids))];
    const allowed = await this.context.authorize(actor, references, signal);

    return Promise.all(
      messages.map(async (m) => {
        let hidden = m.project_ids.some((id) => !allowed.has(id));
        if (
          !hidden &&
          m.context?.scope?.taskId &&
          m.context.documents?.length
        ) {
          try {
            await this.context.authorizeEvidence(
              actor,
              m.context.scope,
              m.context.documents,
              signal,
            );
          } catch {
            signal?.throwIfAborted();
            hidden = true;
          }
        }
        return hidden
          ? {
              ...m,
              content: AI_UI_MESSAGES.HIDDEN_PROJECT_CONTENT,
              sources: [],
              project_ids: [],
              context: undefined,
              hidden: true,
            }
          : m;
      }),
    );
  }

  async owned(actor: Actor, id: string, context: ConversationContext) {
    const session = await this.store.owned(actor, id);
    if (
      session.context_type !== context.contextType ||
      (session.task_id ?? null) !== (context.taskId ?? null) ||
      session.project_id !== (context.projectId ?? null)
    )
      throw new NotFoundException("Conversation not found in this context");
    await this.context.requireScope(actor, this.sessionScope(session));

    return session;
  }
}
