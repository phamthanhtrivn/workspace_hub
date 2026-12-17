"use client";

import { useAccountTimezone } from "@/features/user-setting/hooks/use-account-timezone";
import { getActionErrorMessage } from "@/lib/permission-feedback";
import { isSubmitEnter } from "@/lib/keyboard-submit";
import { useSingleFlight } from "@/lib/hooks/use-single-flight";
import { useState } from "react";
import { MessageSquare, Pencil, Send, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useAppSelector } from "@/store/store";
import {
  useCreateTaskComment,
  useDeleteTaskComment,
  useTaskComments,
  useUpdateTaskComment,
} from "@/features/project/hooks/use-comments";
import type { ProjectMember, Task } from "@/features/project/types/project";
import { Avatar } from "../ui/avatar-stack";
import { ProjectConfirmDialog } from "../ui/project-confirm-dialog";
import { useProjectConfirmDialog } from "@/features/project/hooks/use-project-confirm-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { formatSimpleDate } from "@/features/project/utils/task-dates";
import { LoadingState } from "@/components/ui/loading-state";
import {
  TASK_DETAIL_SECTION_ATTRIBUTE,
  TASK_DETAIL_SECTION_READY_ATTRIBUTE,
  TaskDetailSection,
  taskCommentElementId,
} from "@/features/project/constants/task-detail-focus.constants";

interface TaskCommentsSectionProps {
  task: Task;
  members: ProjectMember[];
  isReadOnly: boolean;
}

export default function TaskCommentsSection({
  task,
  members,
  isReadOnly,
}: TaskCommentsSectionProps) {
  useAccountTimezone();
  const [newComment, setNewComment] = useState("");
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [editingComment, setEditingComment] = useState("");
  const { dialogProps, confirm } = useProjectConfirmDialog();
  const createLock = useSingleFlight();
  const updateLock = useSingleFlight();

  const {
    userId: currentUserId,
    fullName: currentUserName,
    avatarUrl: currentUserAvatar,
  } = useAppSelector((state) => state.auth);
  const {
    data: loadedComments,
    isLoading,
    isError,
    refetch,
  } = useTaskComments(task.id);
  const createComment = useCreateTaskComment(task.id);
  const updateComment = useUpdateTaskComment(task.id);
  const deleteComment = useDeleteTaskComment(task.id);

  const rawComments = loadedComments ?? task.comments ?? [];
  const uniqueCommentsMap = new Map<string, (typeof rawComments)[0]>();
  for (const c of rawComments) {
    if (c.id && !uniqueCommentsMap.has(c.id)) {
      uniqueCommentsMap.set(c.id, c);
    }
  }
  const comments = Array.from(uniqueCommentsMap.values()).map((comment) => {
    const author = members.find((member) => member.userId === comment.authorId);
    return author
      ? {
          ...comment,
          authorName: author.displayName,
          authorAvatar: comment.authorAvatar !== undefined ? comment.authorAvatar : author.avatarUrl,
        }
      : comment;
  });

  const handleCreate = async () => {
    const content = newComment.trim();
    if (isReadOnly || !content || createComment.isPending) return;
    try {
      const { started } = await createLock.run(() =>
        createComment.mutateAsync({ content }),
      );
      if (!started) return;
      setNewComment("");
      toast.success("Comment added");
    } catch (error) {
      toast.error(
        getActionErrorMessage(error, error instanceof Error ? error.message : "Failed to add comment"),
      );
    }
  };

  const handleUpdate = async () => {
    const content = editingComment.trim();
    if (isReadOnly || !editingCommentId || !content) return;
    try {
      const { started } = await updateLock.run(() =>
        updateComment.mutateAsync({
          commentId: editingCommentId,
          payload: { content },
        }),
      );
      if (!started) return;
      setEditingCommentId(null);
      setEditingComment("");
      toast.success("Comment updated");
    } catch (error) {
      toast.error(
        getActionErrorMessage(error, error instanceof Error ? error.message : "Failed to update comment"),
      );
    }
  };

  const handleDelete = (commentId: string) => {
    if (isReadOnly) return;
    confirm({
      title: "Delete Comment",
      description: "Are you sure you want to delete this comment? This action cannot be undone.",
      confirmLabel: "Delete",
      cancelLabel: "Cancel",
      variant: "danger",
      onConfirm: async () => {
        await deleteComment.mutateAsync(commentId);
        toast.success("Comment deleted");
      },
    });
  };

  return (
    <div
      className="space-y-4 border-t border-border pb-2 pt-4"
      {...{
        [TASK_DETAIL_SECTION_ATTRIBUTE]: TaskDetailSection.COMMENTS,
        [TASK_DETAIL_SECTION_READY_ATTRIBUTE]: String(!isLoading),
      }}
    >
      <h3 className="flex select-none items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        <MessageSquare className="h-3.5 w-3.5" />
        Activity Comments ({comments.length})
      </h3>

      {isLoading && (
        <LoadingState label="Loading comments..." className="text-xs text-muted-foreground" />
      )}
      {isError && (
        <p role="alert" className="text-xs text-destructive-content">
          Could not load comments.{" "}
          <Button
            type="button"
            variant="link"
            size="sm"
            className="h-auto p-0 underline font-semibold cursor-pointer text-destructive-content hover:text-destructive-content"
            onClick={() => void refetch()}
          >
            Retry
          </Button>
        </p>
      )}
      {comments.length ? (
        <div className="space-y-3">
          {comments.map((comment, index) => (
            <div
              key={`${comment.id}-${index}`}
              id={comment.id ? taskCommentElementId(comment.id) : undefined}
              className="flex gap-2.5 rounded-panel"
            >
              <Avatar
                user={{
                  userId: comment.authorId,
                  displayName: comment.authorName,
                  avatarUrl: comment.authorAvatar,
                }}
                size="sm"
              />
              <div className="min-w-0 flex-1 rounded-panel border border-border bg-background p-3 transition hover:bg-muted">
                <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                  <span className="min-w-0 truncate text-xs font-semibold text-foreground">
                    {comment.authorName}
                  </span>
                  <div className="flex select-none items-center gap-1.5">
                    <span className="text-xs font-semibold text-muted-foreground">
                      {formatSimpleDate(comment.createdAt)}
                      {comment.edited && " (edited)"}
                    </span>
                    {currentUserId === comment.authorId && !isReadOnly && (
                      <div className="flex items-center gap-0.5 ml-1">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          onClick={() => {
                            setEditingCommentId(comment.id);
                            setEditingComment(comment.content);
                          }}
                          className="h-5 w-5 rounded text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer"
                          aria-label="Edit comment"
                        >
                          <Pencil className="h-3 w-3" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          onClick={() => handleDelete(comment.id)}
                          className="h-5 w-5 rounded text-muted-foreground hover:bg-destructive-soft hover:text-destructive-content cursor-pointer"
                          aria-label="Delete comment"
                        >
                          <Trash2 className="h-3 w-3" />
                        </Button>
                      </div>
                    )}
                  </div>
                </div>

                {editingCommentId === comment.id && !isReadOnly ? (
                  <div className="mt-2 space-y-2">
                    <Textarea aria-label="Edit comment"
                      value={editingComment}
                      onChange={(event) =>
                        setEditingComment(event.target.value)
                      }
                      rows={2}
                      className="w-full resize-none rounded-control border-primary p-2 text-xs text-foreground"
                    />
                    <div className="flex justify-end gap-1.5">
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => setEditingCommentId(null)}
                        className="h-7 rounded-control px-2.5 text-xs font-semibold text-muted-foreground"
                      >
                        Cancel
                      </Button>
                      <Button loading={updateComment.isPending && updateComment.variables?.commentId === comment.id}
                        type="button"
                        onClick={() => void handleUpdate()}
                        disabled={
                          !editingComment.trim() || updateComment.isPending
                        }
                        className="h-7 rounded-control bg-primary px-2.5 text-xs font-semibold text-primary-foreground hover:bg-primary-hover disabled:opacity-50"
                      >
                        Save
                      </Button>
                    </div>
                  </div>
                ) : (
                  <p className="mt-1 break-words [overflow-wrap:anywhere] text-xs leading-relaxed text-muted-foreground">
                    {comment.content}
                  </p>
                )}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="select-none rounded-panel border border-dashed border-border bg-background py-6 text-center text-xs font-semibold text-muted-foreground">
          No comments yet. Start the conversation below.
        </div>
      )}

      {!isReadOnly && (
        <div className="flex gap-2.5 border-t border-border pt-3">
          <Avatar
            user={{
              userId: currentUserId || "u-curr",
              displayName: currentUserName || "Me",
              avatarUrl: currentUserAvatar || undefined,
            }}
            size="sm"
          />
          <div className="relative min-w-0 flex-1">
            <Input
              type="text"
              maxLength={10000}
              value={newComment}
              onChange={(event) => setNewComment(event.target.value)}
              onKeyDown={(event) => {
                if (!isSubmitEnter(event)) return;
                event.preventDefault();
                void handleCreate();
              }}
              placeholder="Write a comment..."
              aria-label="Write a comment..."
              className="h-10 w-full rounded-control border-input bg-card py-2 pl-3 pr-10 text-xs font-semibold text-foreground placeholder:text-muted-foreground"
            />
            <Button loading={createComment.isPending}
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => void handleCreate()}
              disabled={!newComment.trim() || createComment.isPending}
              aria-label="Send comment"
              className="absolute right-1.5 top-1/2 z-10 h-7 w-7 -translate-y-1/2 cursor-pointer rounded-control text-info-content hover:bg-muted disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5" strokeWidth={2.5} />
            </Button>
          </div>
        </div>
      )}

      <ProjectConfirmDialog {...dialogProps} />
    </div>
  );
}
