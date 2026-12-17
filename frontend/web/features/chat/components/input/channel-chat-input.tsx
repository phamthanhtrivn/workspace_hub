"use client";

import { getActionErrorMessage, logActionError, PERMISSION_REASON } from "@/lib/permission-feedback";
import { isSubmitEnter } from "@/lib/keyboard-submit";
import { getUploadMimeType } from "@/lib/upload-policy";
import { CHAT_COMPOSER_MESSAGES } from "../../constants/composer.constants";
import type { ComposerSendHandler } from "../../types/composer.types";
import { useComposerSend } from "../../hooks/input/useComposerSend";
import { useRefocusAfterSend } from "../../hooks/input/useRefocusAfterSend";
import { isPrivateChannel } from "@/features/chat/utils/channel-membership-permissions";
import { IconButton } from "@/components/ui/icon-button";
import { FIELD_FOCUS_CONTAINER_CLASS_NAME } from "@/components/ui/field-focus";
import { useId as useControlledPopupId } from "react";

import React, {
  useState,
  useRef,
  useEffect,
  useCallback,
  useImperativeHandle,
  forwardRef,
} from "react";
import MessageComposerPreview, { MessageComposerPreviewButton } from "./message-composer-preview";
import PastingMessageFiles from "./pasting-message-files";
import { useCopiedMessagePaste } from "../../hooks/input/useCopiedMessagePaste";
import { CHAT_ATTACHMENT_MAX_SIZE_BYTES, MESSAGE_CLIPBOARD_MESSAGES } from "../../types/message-clipboard.types";
import { composeMessageText } from "../../utils/message-draft";
import {
  Send,
  Image as ImageIcon,
  Paperclip,
  CheckSquare,
  BarChart2,
  FileText,
  Smile,
  Plus,
  X,
  Mic,
  Trash2,
  Voicemail,
  Type,
  Bold,
  Italic,
  Strikethrough,
  Heading,
  Link,
  Code,
  Quote,
  List,
  ListOrdered,
  UploadCloud,
  Folder,
} from "lucide-react";
import { useAppSelector } from "@/store/store";
import { useChatMemberProfiles } from "../../hooks/useChatMemberProfiles";
import { useChannelMembersSearch } from "../../hooks/useChannelMembersSearch";
import { getPresignedUrls, uploadToS3 } from "../../api/media.api";
import { toast } from "sonner";
import MentionDropdown from "./mention-dropdown";
import EmojiPickerPopover from "./emoji-picker-popover";
import { useActiveChat } from "../../hooks/useChatQueries";
import { ChatContextType } from "../../types/chat.types";
import {
  claimVoiceSession,
  releaseVoiceSession,
} from "../../utils/voice-session-coordinator";
import { useTextFormatting } from "../../hooks/input/useTextFormatting";
import { useSpeechToText } from "../../hooks/input/useSpeechToText";
import { useAudioRecorder } from "../../hooks/input/useAudioRecorder";
import MyFilesSelectModal from "../modals/shared/my-files-select-modal";
import { getChannelMentionOptions } from "../../utils/mention-member-utils";
import { useQuery } from "@tanstack/react-query";
import TaskFormDialog, {
  TaskFormValues,
} from "@/features/project/components/dialogs/task-form-dialog";
import { createTask } from "@/features/project/api/task.api";
import { getSpaceDetails } from "@/features/chat/api/space.api";
import { chatKeys } from "@/features/chat/types/chat.constant";
import { Button } from "@/components/ui/button";
import { MentionTextarea } from "./mention-textarea";
import { AnchoredMenu } from "@/components/ui/anchored-popup";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { Spinner } from "@/components/ui/spinner";


interface ChannelChatInputProps {
  onSendMessage?: ComposerSendHandler;
  onCreatePoll?: () => void;
  onCreateNote?: () => void;
  onTypingChange?: (isTyping: boolean) => void;
  autoFocusOnChannelChange?: boolean;
}

interface UploadingMedia {
  id: string;
  file: File;
  status: "uploading" | "success" | "error";
  s3Key?: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
}

export interface ChannelChatInputRef {
  focus: () => void;
  setMessage: (content: string) => void;
}

const ChannelChatInput = React.memo(
  forwardRef<ChannelChatInputRef, ChannelChatInputProps>(
    function ChannelChatInput(
      {
        onSendMessage,
        onCreatePoll,
        onCreateNote,
        onTypingChange,
        autoFocusOnChannelChange = true,
      },
      ref,
    ) {
  const controlledPopupId = useControlledPopupId();
      const [message, setMessage] = useState("");
      const [showPreview, setShowPreview] = useState(false);
      const [showOptions, setShowOptions] = useState(false);
      const [showFormatting, setShowFormatting] = useState(() =>
        typeof window !== "undefined" ? window.matchMedia("(min-width: 768px)").matches : false,
      );
      const [showEmojiPicker, setShowEmojiPicker] = useState(false);
      const [showMicOptions, setShowMicOptions] = useState(false);
      const [uploadingMedia, setUploadingMedia] = useState<UploadingMedia[]>(
        [],
      );
      const [isDraggingOver, setIsDraggingOver] = useState(false);
      const dragCounter = useRef(0);
      const [isMyFilesModalOpen, setIsMyFilesModalOpen] = useState(false);
      const [isTaskModalOpen, setIsTaskModalOpen] = useState(false);
      const [isSubmittingTask, setIsSubmittingTask] = useState(false);

      const activeSpaceId = useAppSelector(
        (state) => state.chat.activeSpaceId,
      );
      const { data: spaceDetail } = useQuery({
        queryKey: chatKeys.spaceDetails(activeSpaceId || ""),
        queryFn: async () => (await getSpaceDetails(activeSpaceId!)).data,
        enabled: Boolean(activeSpaceId),
      });

      const { activeChat: activeChannel, activeChatType } = useActiveChat();
      const groupMention =
        activeChannel && "spaceId" in activeChannel
          ? activeChannel.isDefault ? "all" : "channel"
          : undefined;
      const memberProfiles = useChatMemberProfiles();
      const authUserId = useAppSelector((state) => state.auth.userId);
      const currentMember = activeChannel?.members?.find(
        (member) => member.userId === authUserId,
      );
      const isPrivate = activeChannel && "spaceId" in activeChannel && isPrivateChannel(activeChannel);
      const isMember = isPrivate ? activeChannel.ownerId !== authUserId : currentMember?.role === "MEMBER";
      const allowCreateTask =
        Boolean(currentMember) &&
        (!isMember ||
          (!isPrivate && spaceDetail?.createdBy === authUserId) ||
          activeChannel?.setting?.allowCreateTask !== false);

      const [mentionQuery, setMentionQuery] = useState<string | null>(null);
      const [mentionStartIndex, setMentionStartIndex] = useState<number>(-1);
      const [selectedIndex, setSelectedIndex] = useState(0);
      const [mentions, setMentions] = useState<string[]>([]);
    const [mentionNames, setMentionNames] = useState<string[]>([]);

      const mentionListId = React.useId();
    const textareaRef = useRef<HTMLTextAreaElement>(null);
      const fileInputRef = useRef<HTMLInputElement>(null);
      const emojiButtonRef = useRef<HTMLButtonElement>(null);
      const mainOptionsRef = useRef<HTMLDivElement>(null);
      const typingTimeoutRef = useRef<NodeJS.Timeout | null>(null);
      const isTypingRef = useRef(false);
      const voiceSessionIdRef = useRef(
        `channel-input-${Math.random().toString(36).slice(2)}`,
      );

      const activeChannelId = activeChannel?.id;
      const { isSending, send: sendDraft } = useComposerSend(activeChannelId);
      const { membersResponse } = useChannelMembersSearch({
        channelId: activeChannelId,
        searchQuery: mentionQuery ?? "",
        enabled:
          mentionQuery !== null && activeChatType === ChatContextType.CHANNEL,
      });

      const handleTaskSubmit = async (values: TaskFormValues) => {
        const projectId = spaceDetail?.projectId;
        if (!projectId || !activeChannelId) {
          toast.error("Project channel is not available");
          return;
        }
        if (!allowCreateTask) {
          toast.error("Task creation is disabled in this channel");
          return;
        }
        setIsSubmittingTask(true);
        try {
          const createdTask = await createTask(projectId, {
            ...values,
            channelId: activeChannelId,
          });
          toast.success("Task created successfully");
          setIsTaskModalOpen(false);

          const taskMessagePayload = JSON.stringify({
            type: "TASK",
            taskId: createdTask.id,
            projectId: createdTask.projectId,
            title: createdTask.title,
            status: createdTask.status,
            priority: createdTask.priority,
            dueDate: createdTask.dueDate,
          });

          await onSendMessage?.(taskMessagePayload);
        } catch (error: unknown) {
          toast.error(getActionErrorMessage(error, error instanceof Error ? error.message : "Failed to create task"));
        } finally {
          setIsSubmittingTask(false);
        }
      };


      // 1. Text Formatting Hook
      const { applyFormatting, handleListKeyDown } = useTextFormatting({
        message,
        setMessage,
        textareaRef,
      });

      // 2. Voice-to-Text Hook
      const appendTranscript = useCallback((finalText: string) => {
        setMessage(
          (prev) =>
            prev +
            (prev.endsWith(" ") || prev === "" ? "" : " ") +
            finalText.trim(),
        );
      }, []);

      const {
        isDictating,
        interimMessage,
        startDictation,
        stopDictation,
        clearInterim,
      } = useSpeechToText({ onTranscript: appendTranscript });

      // 3. Audio Recording Hook
      const handleRecordComplete = useCallback(
        (file: File) => {
          uploadFilesList([file]);
        },
        [activeChannelId],
      );

      const {
        isRecording,
        recordingTime,
        startRecording,
        stopRecording,
        cancelRecording,
      } = useAudioRecorder({ onRecordComplete: handleRecordComplete });

      const dictationSessionId = `${voiceSessionIdRef.current}:speech-to-text`;
      const recordingSessionId = `${voiceSessionIdRef.current}:voice-message`;

      const handleStartDictation = useCallback(() => {
        cancelRecording();
        releaseVoiceSession(recordingSessionId);
        claimVoiceSession({
          id: dictationSessionId,
          type: "speech-to-text",
          stop: stopDictation,
        });

        if (!startDictation()) {
          releaseVoiceSession(dictationSessionId);
        }
      }, [
        cancelRecording,
        dictationSessionId,
        recordingSessionId,
        startDictation,
        stopDictation,
      ]);

      const handleStartRecording = useCallback(async () => {
        stopDictation();
        releaseVoiceSession(dictationSessionId);
        claimVoiceSession({
          id: recordingSessionId,
          type: "voice-message",
          stop: cancelRecording,
        });

        const started = await startRecording();
        if (!started) {
          releaseVoiceSession(recordingSessionId);
        }
      }, [
        cancelRecording,
        dictationSessionId,
        recordingSessionId,
        startRecording,
        stopDictation,
      ]);

      const handleStopRecording = useCallback(() => {
        stopRecording();
        releaseVoiceSession(recordingSessionId);
      }, [recordingSessionId, stopRecording]);

      const handleCancelRecording = useCallback(() => {
        cancelRecording();
        releaseVoiceSession(recordingSessionId);
      }, [cancelRecording, recordingSessionId]);

      useEffect(() => {
        if (!isDictating) {
          releaseVoiceSession(dictationSessionId);
        }
      }, [dictationSessionId, isDictating]);

      useEffect(() => {
        if (!isRecording) {
          releaseVoiceSession(recordingSessionId);
        }
      }, [isRecording, recordingSessionId]);

      // Auto resize height according to content
      useEffect(() => {
        const textarea = textareaRef.current;
        if (!textarea) return;

        textarea.style.height = "auto";
        const borderHeight = textarea.offsetHeight - textarea.clientHeight;
        const newHeight = Math.min(textarea.scrollHeight + borderHeight, 240); // Max 240px
        textarea.style.height = `${newHeight}px`;
      }, [message, interimMessage]);

      const filteredMembers = React.useMemo(() => {
        if (mentionQuery === null) return [];

        return getChannelMentionOptions(membersResponse, authUserId, {
          groupMention,
          searchQuery: mentionQuery,
          limit: 4,
        });
      }, [mentionQuery, membersResponse, authUserId, groupMention]);

      useEffect(() => {
        if (selectedIndex >= filteredMembers.length) {
          setSelectedIndex(0);
        }
      }, [filteredMembers.length, selectedIndex]);

      const handleEmojiSelect = useCallback(
        (emoji: string) => {
          const textarea = textareaRef.current;
          if (textarea) {
            const start = textarea.selectionStart;
            const end = textarea.selectionEnd;
            const newMessage =
              message.substring(0, start) + emoji + message.substring(end);
            setMessage(newMessage);
            setTimeout(() => {
              textarea.focus();
              textarea.setSelectionRange(
                start + emoji.length,
                start + emoji.length,
              );
            }, 0);
          } else {
            setMessage((prev) => prev + emoji);
          }
        },
        [message],
      );

      const insertMention = useCallback(
        (user: import("../../utils/mention-member-utils").MentionMemberOption) => {
          if (mentionStartIndex === -1) return;
          const before = message.substring(0, mentionStartIndex);
          const after = message.substring(
            textareaRef.current?.selectionStart || message.length,
          );
          const newText = `${before}@${user.name} ${after}`;
          setMentionNames(previous => previous.includes(user.name) ? previous : [...previous, user.name]);
          setMessage(newText);
          setMentionQuery(null);
          setMentionStartIndex(-1);
          if (!mentions.includes(user.id)) {
            setMentions((prev) => [...prev, user.id]);
          }
          setTimeout(() => {
            if (textareaRef.current) {
              textareaRef.current.focus();
              const newPos = before.length + user.name.length + 2;
              textareaRef.current.setSelectionRange(newPos, newPos);
            }
          }, 0);
        },
        [message, mentionStartIndex, mentions],
      );

      const handleTyping = useCallback(
        (text: string, cursorPosition: number) => {
          setMessage(text);

          const textBeforeCursor = text.substring(0, cursorPosition);
          const match = textBeforeCursor.match(/(?:^|\s)@([^\s]*)$/);

          if (match) {
            setMentionQuery(match[1]);
            setMentionStartIndex(textBeforeCursor.lastIndexOf("@"));
            setSelectedIndex(0);
          } else {
            setMentionQuery(null);
            setMentionStartIndex(-1);
          }

          if (!isTypingRef.current && text.trim().length > 0) {
            isTypingRef.current = true;
            onTypingChange?.(true);
          }

          if (typingTimeoutRef.current) {
            clearTimeout(typingTimeoutRef.current);
          }

          if (text.trim().length === 0) {
            if (isTypingRef.current) {
              isTypingRef.current = false;
              onTypingChange?.(false);
            }
          } else {
            typingTimeoutRef.current = setTimeout(() => {
              isTypingRef.current = false;
              onTypingChange?.(false);
            }, 3000);
          }
        },
        [onTypingChange],
      );

      useImperativeHandle(ref, () => ({
        focus: () => {
          textareaRef.current?.focus();
        },
        setMessage: (content: string) => {
          setMessage(content);
        },
      }));

      useEffect(() => {
        if (
          autoFocusOnChannelChange &&
          activeChannelId &&
          textareaRef.current
        ) {
          textareaRef.current.focus();
        }

        if (isTypingRef.current) {
          isTypingRef.current = false;
          onTypingChange?.(false);
        }
        if (typingTimeoutRef.current) {
          clearTimeout(typingTimeoutRef.current);
        }
      }, [activeChannelId, autoFocusOnChannelChange, onTypingChange]);

      const uploadFilesList = useCallback(async (files: File[], signal?: AbortSignal) => {
        if (signal?.aborted) return;
        const validFiles = files.filter((f) => f.size <= CHAT_ATTACHMENT_MAX_SIZE_BYTES);
        if (validFiles.length < files.length) {
          toast.error(MESSAGE_CLIPBOARD_MESSAGES.fileTooLarge);
        }
        if (validFiles.length === 0) return;

        const newUploads: UploadingMedia[] = validFiles.map((f) => ({
          id: Math.random().toString(36).substring(7) + Date.now(),
          file: f,
          status: "uploading",
          name: f.name,
          mimeType: getUploadMimeType(f.name, f.type),
          sizeBytes: f.size,
        }));

        setUploadingMedia((prev) => [...prev, ...newUploads]);
        setShowOptions(false);
        const cancelUploads = () => setUploadingMedia((prev) => prev.filter((media) => !newUploads.some((upload) => upload.id === media.id)));
        signal?.addEventListener("abort", cancelUploads, { once: true });

        try {
          if (!activeChannelId) throw new Error("No active channel");

          const presignRequests = newUploads.map((u) => ({
            fileName: u.name,
            mimeType: u.mimeType,
            sizeBytes: u.sizeBytes,
          }));

          if (!activeChatType) throw new Error("No active chat type");

          const presignedUrls = await getPresignedUrls({
            chatId: activeChannelId,
            chatType: activeChatType,
            files: presignRequests,
          });

          if (signal?.aborted) return;
          await Promise.all(newUploads.map(async (upload, idx) => {
            const presignedInfo = presignedUrls[idx];
            try {
              const success = await uploadToS3(
                upload.file,
                presignedInfo.presignedUrl,
                signal,
              );
              if (signal?.aborted) return;
              if (success) {
                setUploadingMedia((prev) =>
                  prev.map((m) =>
                    m.id === upload.id
                      ? { ...m, status: "success", s3Key: presignedInfo.s3Key }
                      : m,
                  ),
                );
              } else {
                setUploadingMedia((prev) =>
                  prev.map((m) =>
                    m.id === upload.id ? { ...m, status: "error" } : m,
                  ),
                );
              }
            } catch (e) {
              if (signal?.aborted) return;
              setUploadingMedia((prev) =>
                prev.map((m) =>
                  m.id === upload.id ? { ...m, status: "error" } : m,
                ),
              );
            }
          }));
        } catch (error) {
          if (signal?.aborted) return;
          logActionError("Error initiating upload:", error);
          toast.error(getActionErrorMessage(error, CHAT_COMPOSER_MESSAGES.uploadFailed));
          setUploadingMedia((prev) =>
            prev.map((m) =>
              newUploads.some((nu) => nu.id === m.id)
                ? { ...m, status: "error" }
                : m,
            ),
          );
        } finally {
          signal?.removeEventListener("abort", cancelUploads);
        }
      }, [activeChannelId, activeChatType]);

      const handleFileChange = useCallback(
        async (e: React.ChangeEvent<HTMLInputElement>) => {
          if (e.target.files) {
            const newFiles = Array.from(e.target.files);
            e.target.value = "";
            uploadFilesList(newFiles);
          }
        },
        [activeChannelId],
      );

      const handleSelectMyFiles = useCallback(
        (
          files: Array<{
            name: string;
            s3Key: string;
            mimeType: string;
            sizeBytes: number;
          }>,
        ) => {
          const newUploads: UploadingMedia[] = files.map((f) => ({
            id: Math.random().toString(36).substring(7) + Date.now(),
            status: "success",
            name: f.name,
            mimeType: f.mimeType,
            sizeBytes: f.sizeBytes,
            s3Key: f.s3Key,
            file: new File([], f.name, { type: f.mimeType }),
          }));
          setUploadingMedia((prev) => [...prev, ...newUploads]);
        },
        [],
      );

      const handleDragEnter = useCallback((e: React.DragEvent) => {
        e.preventDefault();
        e.stopPropagation();
        dragCounter.current++;
        if (e.dataTransfer.items && e.dataTransfer.items.length > 0) {
          setIsDraggingOver(true);
        }
      }, []);

      const handleDragLeave = useCallback((e: React.DragEvent) => {
        e.preventDefault();
        e.stopPropagation();
        dragCounter.current--;
        if (dragCounter.current === 0) {
          setIsDraggingOver(false);
        }
      }, []);

      const handleDragOver = useCallback((e: React.DragEvent) => {
        e.preventDefault();
        e.stopPropagation();
      }, []);

      const handleDrop = useCallback(
        async (e: React.DragEvent) => {
          e.preventDefault();
          e.stopPropagation();
          setIsDraggingOver(false);
          dragCounter.current = 0;

          if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
            const files = Array.from(e.dataTransfer.files);
            await uploadFilesList(files);
            e.dataTransfer.clearData();
          }
        },
        [uploadFilesList],
      );

      const copiedPaste = useCopiedMessagePaste({
        chatId: activeChannelId,
        chatType: activeChatType,
        onInsertText: (text, caret) => {
          clearInterim();
          handleTyping(text, caret);
        },
        uploadFiles: uploadFilesList,
      });
      const isUploading = uploadingMedia.some((media) => media.status === "uploading") || copiedPaste.isDownloading;
      const isBusy = isUploading || isSending;
      useRefocusAfterSend(textareaRef, isBusy);
      const hasFailedAttachments = uploadingMedia.some((media) => media.status === "error") || copiedPaste.hasFailedDownloads;

      const handlePaste = async (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
        if (copiedPaste.handlePaste(e)) return;
        if (e.clipboardData.files && e.clipboardData.files.length > 0) {
          e.preventDefault();
          const files = Array.from(e.clipboardData.files);
          await uploadFilesList(files);
        }
      };

      const formatTime = (seconds: number) => {
        const m = Math.floor(seconds / 60);
        const s = seconds % 60;
        return `${m}:${s < 10 ? "0" : ""}${s}`;
      };

      const removeFile = useCallback((id: string) => {
        setUploadingMedia((prev) => prev.filter((m) => m.id !== id));
      }, []);

      const formatFileSize = (bytes: number) => {
        if (bytes === 0) return "0 B";
        const k = 1024;
        const sizes = ["B", "KB", "MB", "GB"];
        const i = Math.floor(Math.log(bytes) / Math.log(k));
        return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + " " + sizes[i];
      };

      const handleSend = useCallback(async () => {
        if (isSending) return;
        if (
          !message.trim() &&
          !interimMessage.trim() &&
          uploadingMedia.length === 0
        )
          return;
        if (isUploading) {
          toast.warning(MESSAGE_CLIPBOARD_MESSAGES.pending);
          return;
        }
        if (hasFailedAttachments) {
          toast.error(MESSAGE_CLIPBOARD_MESSAGES.failedFiles);
          return;
        }
        if (!onSendMessage) return;

        const successfulMedia = uploadingMedia.filter(
          (m) => m.status === "success",
        );

        const mediaList = successfulMedia.map((m) => ({
          name: m.name,
          s3Key: m.s3Key!,
          mimeType: m.mimeType,
          sizeBytes: m.sizeBytes,
        }));

        await sendDraft(() => onSendMessage(
          composeMessageText(message, interimMessage),
          mediaList.length > 0 ? mediaList : undefined,
          mentions.length > 0 ? mentions : undefined,
        ), () => {
          setMessage((current) => current === message ? "" : current);
          clearInterim();
          setShowPreview(false);
          const sentIds = new Set(uploadingMedia.map((media) => media.id));
          setUploadingMedia((current) => current.filter((media) => !sentIds.has(media.id)));
          setMentions([]);
          setMentionNames([]);
          setMentionQuery(null);

          if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
          if (isTypingRef.current) {
            isTypingRef.current = false;
            onTypingChange?.(false);
          }
        });
      }, [
        isSending,
        sendDraft,
        mentions,
        message,
        interimMessage,
        uploadingMedia,
        isUploading,
        hasFailedAttachments,
        onSendMessage,
        onTypingChange,
        clearInterim,
      ]);

      const otherDirectMemberId =
        activeChannel?.members?.find((m) => m.userId !== authUserId)?.userId ??
        null;
      const allowSendMessage =
        isMember && activeChannel?.setting
          ? activeChannel.setting.allowSendMessage
          : true;
      const allowCreatePoll =
        isMember && activeChannel?.setting
          ? activeChannel.setting.allowCreatePoll
          : true;
      const allowCreateNote =
        isMember && activeChannel?.setting
          ? activeChannel.setting.allowCreateNote
          : true;

      if (!allowSendMessage) {
        return (
          <div className="p-4 bg-card border-t border-border">
            <div className="flex items-center justify-center p-3 bg-background rounded-panel border border-border text-muted-foreground text-sm">
              {isPrivate ? "Only the channel owner can send messages" : "Only admins can send messages"}
            </div>
          </div>
        );
      }

      return (
        <div
          onDragEnter={handleDragEnter}
          onDragLeave={handleDragLeave}
          onDragOver={handleDragOver}
          onDrop={handleDrop}
          className="min-w-0 w-full shrink-0 bg-card border-t border-border flex justify-center relative"
        >
          {isDraggingOver && (
            <div className="absolute inset-0 bg-info-soft/80 border-2 border-dashed border-info-outline rounded-panel m-4 flex flex-col items-center justify-center z-50 pointer-events-none animate-in fade-in duration-200">
              <UploadCloud
                className="text-info-content mb-2"
                size={28}
              />
              <p className="text-xs font-semibold text-info-content">
                Drop files here
              </p>
            </div>
          )}
          <div className="w-full p-4 [@media(max-height:30rem)]:p-2">
            <PastingMessageFiles files={copiedPaste.files} onRemove={copiedPaste.removeFile} />
            {/* File Previews */}
            {uploadingMedia.length > 0 && (
              <div className="flex gap-2 flex-wrap mb-2">
                {uploadingMedia.map((media) => (
                  <div
                    key={media.id}
                    className={`flex items-center gap-2 px-3 py-1.5 rounded-lg max-w-[220px] ${
                      media.status === "error"
                        ? "bg-destructive-soft border border-border"
                        : "bg-muted"
                    }`}
                  >
                    {media.mimeType.startsWith("image/") ? (
                      <ImageIcon
                        size={16}
                        className={`${
                          media.status === "error"
                            ? "text-destructive-content"
                            : "text-info-content"
                        } flex-shrink-0`}
                      />
                    ) : (
                      <FileText
                        size={16}
                        className={`${
                          media.status === "error"
                            ? "text-destructive-content"
                            : "text-muted-foreground"
                        } flex-shrink-0`}
                      />
                    )}
                    <div className="flex flex-col flex-1 min-w-0">
                      <span
                        className={`text-xs truncate ${
                          media.status === "error"
                            ? "text-destructive-content"
                            : "text-foreground"
                        }`}
                      >
                        {media.name}
                      </span>
                      <span
                        className={`text-xs ${
                          media.status === "error"
                            ? "text-destructive-content"
                            : "text-muted-foreground"
                        }`}
                      >
                        {media.status === "error" ? MESSAGE_CLIPBOARD_MESSAGES.uploadFailed : formatFileSize(media.sizeBytes)}
                      </span>
                    </div>

                    {media.status === "uploading" && (
                      <Spinner size={14} className="ml-1 flex-shrink-0" />
                    )}

                    <IconButton label={
                        media.status === "uploading"
                          ? "Remove uploading file"
                          : "Remove file"
                      } showTooltip={false} size="icon-sm"
                      type="button"
                      disabled={isSending}
                      onClick={() => removeFile(media.id)}
                      className="text-muted-foreground hover:text-destructive-content transition ml-1 flex-shrink-0 cursor-pointer"
                      title={
                        media.status === "uploading"
                          ? "Remove uploading file"
                          : "Remove file"
                      }
                    >
                      <X size={14} />
                    </IconButton>
                  </div>
                ))}
              </div>
            )}

            <div className={`${FIELD_FOCUS_CONTAINER_CLASS_NAME} @container/composer flex flex-wrap bg-background border border-input transition-all relative rounded-panel p-2 gap-2 items-center`}>
              {/* Hidden Inputs */}
              <input
                type="file"
                multiple
                hidden
                accept="*/*"
                ref={fileInputRef}
                onChange={handleFileChange}
                disabled={isBusy}
              />

              {/* Actions Trigger */}
              <div className="relative flex-shrink-0" ref={mainOptionsRef}>
                <Button aria-expanded={showOptions} aria-controls={`${controlledPopupId}-showOptions`} aria-haspopup="menu" variant="unstyled" aria-label="Message options"
                  type="button"
                  onClick={() => setShowOptions(!showOptions)}
                  disabled={isBusy}
                  className={`cursor-pointer p-2 rounded-full transition-colors ${
                    showOptions
                      ? "bg-info-soft text-info-content"
                      : "text-muted-foreground hover:bg-accent"
                  }`}
                >
                  <Plus
                    size={20}
                    className={`transition-transform ${showOptions ? "rotate-45" : ""}`}
                  />
                </Button>

                {showOptions && (
                  <AnchoredMenu id={`${controlledPopupId}-showOptions`} onClose={() => setShowOptions(false)} side="top" align="start" aria-label="Message attachments" className="bg-card border border-border rounded-panel p-2 flex flex-col gap-1 min-w-[165px] animate-in fade-in zoom-in-95 duration-200 z-50 shadow-panel">
                    <DropdownMenuItem closeOnClick={false}
                      onClick={() => {
                        setShowOptions(false);
                        fileInputRef.current?.click();
                      }}
                      disabled={isBusy}
                      className="flex items-center gap-3 px-3 py-2 text-sm text-foreground hover:bg-muted rounded-control transition-colors cursor-pointer text-left disabled:opacity-50"
                    >
                      <Paperclip size={16} className="text-muted-foreground" />
                      Files
                    </DropdownMenuItem>

                    <DropdownMenuItem closeOnClick={false}
                      onClick={() => {
                        setShowOptions(false);
                        setIsMyFilesModalOpen(true);
                      }}
                      disabled={isBusy}
                      className="flex items-center gap-3 px-3 py-2 text-sm text-foreground hover:bg-muted rounded-control transition-colors cursor-pointer text-left disabled:opacity-50"
                    >
                      <Folder size={16} className="text-info-content" />
                      My Files
                    </DropdownMenuItem>

                    <div className="h-px bg-muted my-1"></div>

                    {spaceDetail?.projectId && allowCreateTask && (
                      <DropdownMenuItem closeOnClick={false}
                        onClick={() => {
                          setShowOptions(false);
                          setIsTaskModalOpen(true);
                        }}
                        disabled={isBusy}
                        className="flex items-center gap-3 px-3 py-2 text-sm text-foreground hover:bg-muted rounded-control transition-colors text-left cursor-pointer disabled:opacity-50"
                      >
                        <CheckSquare size={16} className="text-success-content" />
                        Task
                      </DropdownMenuItem>
                    )}

                    {(
                      <DropdownMenuItem closeOnClick={false}
                        disabledReason={!allowCreatePoll ? PERMISSION_REASON.channelPoll : undefined}
                        onClick={() => {
                          setShowOptions(false);
                          onCreatePoll?.();
                        }}
                        disabled={isBusy}
                        className="flex items-center gap-3 px-3 py-2 text-sm text-foreground hover:bg-muted rounded-control transition-colors cursor-pointer text-left disabled:opacity-50"
                      >
                        <BarChart2 size={16} className="text-info-content" />
                        Poll
                      </DropdownMenuItem>
                    )}

                    {(
                      <DropdownMenuItem closeOnClick={false}
                        disabledReason={!allowCreateNote ? PERMISSION_REASON.channelNote : undefined}
                        onClick={() => {
                          setShowOptions(false);
                          onCreateNote?.();
                        }}
                        disabled={isBusy}
                        className="flex items-center gap-3 px-3 py-2 text-sm text-foreground hover:bg-muted rounded-control transition-colors cursor-pointer text-left disabled:opacity-50"
                      >
                        <FileText size={16} className="text-warning-content" />
                        Note
                      </DropdownMenuItem>
                    )}
                  </AnchoredMenu>
                )}
              </div>

              {/* Mention Dropdown */}
              <MentionDropdown id={mentionListId}
                query={mentionQuery}
                members={filteredMembers}
                selectedIndex={selectedIndex}
                onSelect={insertMention}
              />

              {/* Textarea Area */}
              <div className="flex-1 flex flex-col min-w-0 @max-[480px]/composer:order-first @max-[480px]/composer:basis-full">
                {/* Formatting Toolbar */}
                {showFormatting && (
                  <div className="flex items-center gap-0.5 pb-1.5 mb-1 border-b border-border/60 overflow-x-auto [&>button]:shrink-0">
                    <IconButton label="Bold" showTooltip={false} size="icon-sm"
                      type="button"
                      disabled={isSending}
                      onClick={() => applyFormatting("bold")}
                      className="hover:bg-accent rounded text-muted-foreground hover:text-foreground transition cursor-pointer p-1"
                      title="Bold"
                    >
                      <Bold size={15} />
                    </IconButton>
                    <IconButton label="Italic" showTooltip={false} size="icon-sm"
                      type="button"
                      disabled={isSending}
                      onClick={() => applyFormatting("italic")}
                      className="hover:bg-accent rounded text-muted-foreground hover:text-foreground transition cursor-pointer p-1"
                      title="Italic"
                    >
                      <Italic size={15} />
                    </IconButton>
                    <IconButton label="Strikethrough" showTooltip={false} size="icon-sm"
                      type="button"
                      disabled={isSending}
                      onClick={() => applyFormatting("strikethrough")}
                      className="hover:bg-accent rounded text-muted-foreground hover:text-foreground transition cursor-pointer p-1"
                      title="Strikethrough"
                    >
                      <Strikethrough size={15} />
                    </IconButton>

                    <div className="w-px bg-accent mx-1 h-4"></div>

                    <IconButton label="Heading" showTooltip={false} size="icon-sm"
                      type="button"
                      disabled={isSending}
                      onClick={() => applyFormatting("heading")}
                      className="hover:bg-accent rounded text-muted-foreground hover:text-foreground transition cursor-pointer p-1"
                      title="Heading"
                    >
                      <Heading size={15} />
                    </IconButton>
                    <IconButton label="Link" showTooltip={false} size="icon-sm"
                      type="button"
                      disabled={isSending}
                      onClick={() => applyFormatting("link")}
                      className="hover:bg-accent rounded text-muted-foreground hover:text-foreground transition cursor-pointer p-1"
                      title="Link"
                    >
                      <Link size={15} />
                    </IconButton>
                    <IconButton label="Code Block" showTooltip={false} size="icon-sm"
                      type="button"
                      disabled={isSending}
                      onClick={() => applyFormatting("code")}
                      className="hover:bg-accent rounded text-muted-foreground hover:text-foreground transition cursor-pointer p-1"
                      title="Code Block"
                    >
                      <Code size={15} />
                    </IconButton>
                    <IconButton label="Quote" showTooltip={false} size="icon-sm"
                      type="button"
                      disabled={isSending}
                      onClick={() => applyFormatting("quote")}
                      className="hover:bg-accent rounded text-muted-foreground hover:text-foreground transition cursor-pointer p-1"
                      title="Quote"
                    >
                      <Quote size={15} />
                    </IconButton>
                    <IconButton label="Bulleted List" showTooltip={false} size="icon-sm"
                      type="button"
                      disabled={isSending}
                      onClick={() => applyFormatting("bullet")}
                      className="hover:bg-accent rounded text-muted-foreground hover:text-foreground transition cursor-pointer p-1"
                      title="Bulleted List"
                    >
                      <List size={15} />
                    </IconButton>
                    <IconButton label="Numbered List" showTooltip={false} size="icon-sm"
                      type="button"
                      disabled={isSending}
                      onClick={() => applyFormatting("number")}
                      className="hover:bg-accent rounded text-muted-foreground hover:text-foreground transition cursor-pointer p-1"
                      title="Numbered List"
                    >
                      <ListOrdered size={15} />
                    </IconButton>
                  </div>
                )}

                {/* Textarea Input */}
                <MessageComposerPreview mentionNames={mentionNames} id={`${controlledPopupId}-message-preview`} message={message} interimMessage={interimMessage} memberProfiles={memberProfiles} open={showPreview}>
                <MentionTextarea mentionProfiles={memberProfiles} mentionNames={mentionNames} unstyled focusMode="container" role="combobox" aria-label="Message channel" aria-autocomplete="list" aria-haspopup="listbox" aria-expanded={mentionQuery !== null && filteredMembers.length > 0} aria-controls={mentionQuery !== null && filteredMembers.length > 0 ? mentionListId : undefined} aria-activedescendant={mentionQuery !== null && filteredMembers.length > 0 ? `${mentionListId}-option-${selectedIndex}` : undefined}
                  id="chat-input-textarea"
                  ref={textareaRef}
                  onPaste={handlePaste}
                  value={
                    message +
                    (interimMessage
                      ? (message ? " " : "") + interimMessage
                      : "")
                  }
                  onChange={(e) => {
                    if (interimMessage) {
                      setMessage(e.target.value);
                      clearInterim();
                    } else {
                      handleTyping(e.target.value, e.target.selectionStart);
                    }
                  }}
                  placeholder={
                    activeChatType === ChatContextType.DIRECT_MESSAGE
                      ? `Message ${
                          otherDirectMemberId
                            ? memberProfiles?.[otherDirectMemberId]?.fullName ||
                              "user"
                            : "user"
                        }...`
                      : "Type @ to mention, message " + activeChannel?.name
                  }
                  disabled={isBusy}
                  className="w-full max-h-[min(15rem,30dvh)] bg-transparent resize-none outline-none text-foreground placeholder:text-muted-foreground disabled:opacity-50 overflow-y-auto px-2 py-2 text-sm min-h-[36px] [@media(max-height:30rem)]:max-h-12"
                  rows={1}
                  onKeyDown={(e) => {
                    if (mentionQuery !== null && filteredMembers.length > 0) {
                      if (e.key === "ArrowUp") {
                        e.preventDefault();
                        setSelectedIndex((prev) =>
                          prev > 0 ? prev - 1 : filteredMembers.length - 1,
                        );
                        return;
                      }
                      if (e.key === "ArrowDown") {
                        e.preventDefault();
                        setSelectedIndex((prev) =>
                          prev < filteredMembers.length - 1 ? prev + 1 : 0,
                        );
                        return;
                      }
                      if (e.key === "Enter") {
                        e.preventDefault();
                        insertMention(filteredMembers[selectedIndex]);
                        return;
                      }
                      if (e.key === "Escape") {
                        e.preventDefault();
                        setMentionQuery(null);
                        return;
                      }
                    }

                    const handled = handleListKeyDown(e);
                    if (handled) return;

                    if (isSubmitEnter(e)) {
                      e.preventDefault();
                      handleSend();
                    }
                  }}
                />
                </MessageComposerPreview>
              </div>

              {/* Action Buttons */}
              <div className="flex items-center gap-1.5 flex-shrink-0 relative pb-1 @max-[480px]/composer:ml-auto">
              <MessageComposerPreviewButton message={message} interimMessage={interimMessage} open={showPreview} onOpenChange={setShowPreview} previewId={`${controlledPopupId}-message-preview`} textareaRef={textareaRef} />
                {isRecording ? (
                  <div className="flex items-center gap-2.5 px-1 animate-in fade-in">
                    <div className="w-2 h-2 rounded-full bg-destructive-content animate-pulse"></div>
                    <span className="text-destructive-content font-medium text-xs">
                      {formatTime(recordingTime)}
                    </span>
                    <Button variant="unstyled"
                      onClick={handleCancelRecording}
                      className="p-1.5 text-muted-foreground hover:text-destructive-content hover:bg-accent rounded-full transition cursor-pointer"
                      title="Cancel recording"
                    >
                      <Trash2 size={16} />
                    </Button>
                    <Button variant="unstyled"
                      onClick={handleStopRecording}
                      className="p-1.5 text-primary-foreground bg-primary hover:bg-primary rounded-full transition cursor-pointer"
                      title="Send"
                    >
                      <Send size={14} />
                    </Button>
                  </div>
                ) : (
                  <>
                    {/* Text Formatting Toggle Button */}
                    <Button variant="unstyled"
                      type="button"
                      onClick={() => setShowFormatting(!showFormatting)}
                      className={`cursor-pointer p-2 rounded-full transition-colors ${
                        showFormatting
                          ? "bg-info-soft text-info-content"
                          : "text-muted-foreground hover:text-muted-foreground hover:bg-accent"
                      }`}
                      title="Text formatting"
                      disabled={isBusy}
                    >
                      <Type size={20} />
                    </Button>

                    {/* Emoji Picker Popover Trigger */}
                    <div className="relative">
                      <Button variant="unstyled"
                        ref={emojiButtonRef}
                        onClick={() => setShowEmojiPicker(!showEmojiPicker)}
                        className={`cursor-pointer p-2 rounded-full transition-colors ${
                          showEmojiPicker
                            ? "bg-info-soft text-info-content"
                            : "text-muted-foreground hover:text-muted-foreground hover:bg-accent"
                        }`}
                        disabled={isBusy}
                        title="Insert emoji"
                      >
                        <Smile size={20} />
                      </Button>
                      <EmojiPickerPopover
                        isOpen={showEmojiPicker}
                        onClose={() => setShowEmojiPicker(false)}
                        triggerRef={emojiButtonRef}
                        onEmojiSelect={handleEmojiSelect}
                      />
                    </div>

                    {/* Mic Dictation Trigger */}
                    <div className="relative">
                      <Button aria-expanded={showMicOptions} aria-controls={`${controlledPopupId}-showMicOptions`} aria-haspopup="menu" variant="unstyled"
                        onClick={() => {
                          if (isDictating) {
                            stopDictation();
                          } else {
                            setShowMicOptions(!showMicOptions);
                          }
                        }}
                        className={`cursor-pointer p-2 rounded-full transition-colors ${
                          isDictating
                            ? "bg-destructive-soft text-destructive-content animate-pulse"
                            : showMicOptions
                              ? "bg-info-soft text-info-content"
                              : "text-muted-foreground hover:text-muted-foreground hover:bg-accent"
                        }`}
                        title="Voice options"
                        disabled={isBusy}
                      >
                        <Mic size={20} />
                      </Button>

                      {showMicOptions && !isDictating && (
                        <AnchoredMenu id={`${controlledPopupId}-showMicOptions`} onClose={() => setShowMicOptions(false)} side="top" align="end" aria-label="Microphone options" className="bg-card border border-border rounded-panel p-2 flex flex-col gap-1 min-w-[200px] animate-in fade-in zoom-in-95 duration-200 z-50 shadow-panel">
                          <DropdownMenuItem closeOnClick={false}
                            onClick={() => {
                              setShowMicOptions(false);
                              void handleStartRecording();
                            }}
                            className="flex items-center gap-3 px-3 py-2 text-sm text-foreground hover:bg-muted rounded-control transition text-left cursor-pointer"
                          >
                            <Voicemail size={16} className="text-info-content" />{" "}
                            Send voice message
                          </DropdownMenuItem>
                          <DropdownMenuItem closeOnClick={false}
                            onClick={() => {
                              setShowMicOptions(false);
                              handleStartDictation();
                            }}
                            className="flex items-center gap-3 px-3 py-2 text-sm text-foreground hover:bg-muted rounded-control transition text-left cursor-pointer"
                          >
                            <Type size={16} className="text-success-content" />
                            Speech to text
                          </DropdownMenuItem>
                        </AnchoredMenu>
                      )}
                    </div>

                    {/* Send Message Button */}
                    <Button variant="unstyled" aria-label={isSending ? CHAT_COMPOSER_MESSAGES.sending : CHAT_COMPOSER_MESSAGES.send} aria-busy={isSending}
                      className={`p-2 rounded-full transition-colors flex items-center justify-center ${
                        (message.trim() ||
                          interimMessage.trim() ||
                          uploadingMedia.some((m) => m.status === "success")) &&
                        !isBusy && !hasFailedAttachments
                          ? "bg-primary text-primary-foreground hover:bg-primary cursor-pointer"
                          : "bg-accent text-muted-foreground"
                      }`}
                      disabled={
                        (!message.trim() &&
                          !interimMessage.trim() &&
                          uploadingMedia.length === 0) ||
                        isBusy || hasFailedAttachments
                      }
                      onClick={handleSend}
                    >
                      {isSending ? <Spinner size={18} tone="inherit" /> : <Send size={18} className="mr-0.5" />}
                    </Button>
                  </>
                )}
              </div>
            </div>
          </div>
          {activeChannelId && activeChatType && <MyFilesSelectModal
            context={{ chatId: activeChannelId, chatType: activeChatType }}
            isOpen={isMyFilesModalOpen}
            onClose={() => setIsMyFilesModalOpen(false)}
            onSelect={handleSelectMyFiles}
          />}
          {isTaskModalOpen && spaceDetail?.projectId && (
            <TaskFormDialog
              open={isTaskModalOpen}
              projectId={spaceDetail.projectId}
              projectName={spaceDetail?.name}
              onClose={() => setIsTaskModalOpen(false)}
              onSubmit={handleTaskSubmit}
              isSubmitting={isSubmittingTask}
            />
          )}
        </div>
      );
    },
  ),
);

export default ChannelChatInput;
export type { ChannelChatInputProps };
