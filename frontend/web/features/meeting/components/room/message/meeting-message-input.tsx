"use client";

import { showMeetingActionError } from "../../../utils/meeting-action-errors";
import { useId as useControlledPopupId } from "react";
import { ChatContextType } from "@/features/chat/types/chat.types";
import { MAX_ATTACHMENT_SIZE_BYTES, ATTACHMENT_SIZE_LIMIT_MESSAGE } from "@/lib/upload-policy";
import { isSubmitEnter } from "@/lib/keyboard-submit";
import { useSingleFlight } from "@/lib/hooks/use-single-flight";

import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import EmojiPicker, { EmojiStyle, Theme } from "emoji-picker-react";
import { useTheme } from "next-themes";
import { Folder, Paperclip, Send, Smile, X } from "lucide-react";
import { toast } from "sonner";
import MyFilesSelectModal from "@/features/chat/components/modals/shared/my-files-select-modal";
import { formatFileSize } from "@/lib/file";
import {
  getMeetingMediaPresignedUrls,
  uploadMeetingMediaToS3,
} from "../../../api/meeting.api";
import type {
  MeetingMessageMediaPayload,
  MeetingMessageResponse,
} from "../../../types/meeting.types";
import { MeetingTextarea } from "../../ui/meeting-form-controls";
import { MeetingIconButton } from "../../ui/meeting-icon-button";

import { AnchoredPopover, AnchoredMenu } from "@/components/ui/anchored-popup";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { Spinner } from "@/components/ui/spinner";
import { FIELD_FOCUS_CONTAINER_CLASS_NAME } from "@/components/ui/field-focus";



interface UploadingMeetingMedia extends MeetingMessageMediaPayload {
  id: string;
  file: File;
  status: "uploading" | "success" | "error";
}

interface MeetingMessageInputProps {
  meetingId: string;
  editingMessage: MeetingMessageResponse | null;
  onSubmit: (
    content: string,
    medias?: MeetingMessageMediaPayload[],
  ) => Promise<boolean>;
  onCancelEdit: () => void;
}

export interface MeetingMessageInputRef {
  focus: () => void;
  reset: () => void;
  setMessage: (content: string) => void;
}

export const MeetingMessageInput = forwardRef<
  MeetingMessageInputRef,
  MeetingMessageInputProps
>(function MeetingMessageInput(
  { meetingId, editingMessage, onSubmit, onCancelEdit },
  ref,
) {
  const controlledPopupId = useControlledPopupId();
  const { resolvedTheme } = useTheme();
  const [message, setMessage] = useState(editingMessage?.content ?? "");
  const [uploads, setUploads] = useState<UploadingMeetingMedia[]>([]);
  const [isEmojiOpen, setIsEmojiOpen] = useState(false);
  const [isAttachOptionsOpen, setIsAttachOptionsOpen] = useState(false);
  const [isMyFilesModalOpen, setIsMyFilesModalOpen] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const submitLock = useSingleFlight();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const emojiButtonRef = useRef<HTMLButtonElement>(null);
  const emojiPickerRef = useRef<HTMLDivElement>(null);
  const isUploading = uploads.some((upload) => upload.status === "uploading");

  const resetComposer = useCallback(() => {
    setMessage("");
    setUploads([]);
    setIsEmojiOpen(false);
    setIsAttachOptionsOpen(false);
    setIsMyFilesModalOpen(false);
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      focus: () => {
        textareaRef.current?.focus();
      },
      reset: resetComposer,
      setMessage: (content: string) => {
        setMessage(content);
        setUploads([]);
        setIsEmojiOpen(false);
        setIsAttachOptionsOpen(false);
        setIsMyFilesModalOpen(false);
      },
    }),
    [resetComposer],
  );

  useEffect(() => {
    if (!editingMessage) return;

    setIsAttachOptionsOpen(false);
    setIsMyFilesModalOpen(false);
  }, [editingMessage]);

  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.style.height = "auto";
    textarea.style.height = `${Math.min(textarea.scrollHeight, 132)}px`;
  }, [message]);



  const uploadFiles = useCallback(
    async (files: File[]) => {
      const validFiles = files.filter((file) => file.size <= MAX_ATTACHMENT_SIZE_BYTES);
      if (validFiles.length !== files.length) {
        toast.error(ATTACHMENT_SIZE_LIMIT_MESSAGE);
      }
      if (validFiles.length === 0) return;

      const nextUploads = validFiles.map<UploadingMeetingMedia>((file) => ({
        id: `${file.name}-${file.size}-${Date.now()}-${Math.random()}`,
        file,
        name: file.name,
        mimeType: file.type || "application/octet-stream",
        sizeBytes: file.size,
        s3Key: "",
        status: "uploading",
      }));

      setUploads((current) => [...current, ...nextUploads]);

      try {
        const presignedUrls = await getMeetingMediaPresignedUrls({
          meetingId,
          files: nextUploads.map((upload) => ({
            fileName: upload.name,
            mimeType: upload.mimeType,
            sizeBytes: upload.sizeBytes,
          })),
        });

        await Promise.all(
          nextUploads.map(async (upload, index) => {
            const presigned = presignedUrls[index];
            const success = await uploadMeetingMediaToS3(
              upload.file,
              presigned.presignedUrl,
              meetingId,
            );

            setUploads((current) =>
              current.map((item) =>
                item.id === upload.id
                  ? {
                      ...item,
                      s3Key: presigned.s3Key,
                      status: success ? "success" : "error",
                    }
                  : item,
              ),
            );
          }),
        );
      } catch (permissionError) {
        setUploads((current) =>
          current.map((item) =>
            nextUploads.some((upload) => upload.id === item.id)
              ? { ...item, status: "error" }
              : item,
          ),
        );
        showMeetingActionError(permissionError, "Could not upload file");
      }
    },
    [meetingId],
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
      const nextUploads = files.map<UploadingMeetingMedia>((file) => ({
        id: `${file.s3Key}-${Date.now()}-${Math.random()}`,
        file: new File([], file.name, { type: file.mimeType }),
        name: file.name,
        s3Key: file.s3Key,
        mimeType: file.mimeType,
        sizeBytes: file.sizeBytes,
        status: "success",
      }));

      setUploads((current) => [...current, ...nextUploads]);
    },
    [],
  );

  const handleSubmit = async () => {
    if (isUploading) {
      toast.warning("Please wait for uploads to finish");
      return;
    }

    const successfulUploads = uploads.filter(
      (upload) => upload.status === "success",
    );
    const mediaPayload = successfulUploads.map((upload) => ({
      name: upload.name,
      s3Key: upload.s3Key,
      mimeType: upload.mimeType,
      sizeBytes: upload.sizeBytes,
    }));
    const trimmedMessage = message.trim();

    if (editingMessage && !trimmedMessage) return;
    if (!editingMessage && !trimmedMessage && mediaPayload.length === 0) return;

    const submission = await submitLock.run(() =>
      onSubmit(
        trimmedMessage,
        !editingMessage && mediaPayload.length > 0 ? mediaPayload : undefined,
      ),
    );
    if (!submission.started) return;
    if (!editingMessage && submission.value) {
      resetComposer();
    }
  };

  return (
    <div className="relative border-t border-border/10 p-3 mt-2">
      {uploads.length > 0 && (
        <div className="mb-2 flex max-h-24 flex-col gap-1 overflow-y-auto rounded-lg border border-border bg-muted p-2">
          {uploads.map((upload) => (
            <div
              key={upload.id}
              className="flex items-center justify-between gap-2 text-xs font-semibold text-muted-foreground"
            >
              <span className="min-w-0 flex-1 truncate">
                {upload.name} - {formatFileSize(upload.sizeBytes)}
              </span>
              {upload.status === "uploading" ? (
                <Spinner className="shrink-0" />
              ) : (
                <MeetingIconButton
                  label="Remove upload"
                  icon={X}
                  onClick={() =>
                    setUploads((current) =>
                      current.filter((item) => item.id !== upload.id),
                    )
                  }
                  className="size-6 p-0 text-muted-foreground hover:bg-accent"
                />
              )}
            </div>
          ))}
        </div>
      )}

      {isEmojiOpen && (
        <AnchoredPopover id={`${controlledPopupId}-isEmojiOpen`} onClose={() => setIsEmojiOpen(false)} side="top" align="end" aria-label="Message emoji"
          ref={emojiPickerRef}
          className="max-h-[min(340px,55dvh)] max-w-[calc(100vw-1.5rem)] overflow-hidden rounded-lg border border-border bg-card p-0 shadow-panel"
        >
          <EmojiPicker
            onEmojiClick={(emojiData) => {
              setMessage((current) => `${current}${emojiData.emoji}`);
              setIsEmojiOpen(false);
              setTimeout(() => textareaRef.current?.focus(), 0);
            }}
            theme={resolvedTheme === "dark" ? Theme.DARK : Theme.LIGHT}
            emojiStyle={EmojiStyle.NATIVE}
            lazyLoadEmojis
            width="min(320px, calc(100vw - 2rem))"
            height={340}
            searchPlaceHolder="Search emoji..."
            previewConfig={{ showPreview: false }}
          />
        </AnchoredPopover>
      )}

      <div className={`${FIELD_FOCUS_CONTAINER_CLASS_NAME} flex items-end gap-2 rounded-panel border border-input bg-background p-2`}>
        <input
          ref={fileInputRef}
          type="file"
          multiple
          hidden
          onChange={(event) => {
            const files = Array.from(event.target.files ?? []);
            event.target.value = "";
            void uploadFiles(files);
          }}
          disabled={Boolean(editingMessage)}
        />

        {!editingMessage && (
          <div className="relative shrink-0">
            <MeetingIconButton aria-expanded={isAttachOptionsOpen} aria-controls={`${controlledPopupId}-isAttachOptionsOpen`} aria-haspopup="menu"
              label="Attach options"
              icon={Paperclip}
              disabled={isUploading}
              onClick={() => setIsAttachOptionsOpen((value) => !value)}
              className="size-9 text-muted-foreground hover:bg-accent"
            />

            {isAttachOptionsOpen && (
              <AnchoredMenu id={`${controlledPopupId}-isAttachOptionsOpen`} onClose={() => setIsAttachOptionsOpen(false)} side="top" align="start" aria-label="Message attachments" className="z-[95] flex min-w-40 flex-col gap-1 rounded-panel border border-border bg-card p-2 shadow-panel">
                <DropdownMenuItem closeOnClick={false}

                  onClick={() => {
                    setIsAttachOptionsOpen(false);
                    fileInputRef.current?.click();
                  }}
                  disabled={isUploading}
                  className="flex cursor-pointer items-center gap-3 rounded-control px-3 py-2 text-left text-sm font-semibold text-muted-foreground transition hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Paperclip className="h-4 w-4 text-muted-foreground" />
                  Files
                </DropdownMenuItem>
                <DropdownMenuItem closeOnClick={false}

                  onClick={() => {
                    setIsAttachOptionsOpen(false);
                    setIsMyFilesModalOpen(true);
                  }}
                  disabled={isUploading}
                  className="flex cursor-pointer items-center gap-3 rounded-control px-3 py-2 text-left text-sm font-semibold text-muted-foreground transition hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Folder className="h-4 w-4 text-info-content" />
                  My files
                </DropdownMenuItem>
              </AnchoredMenu>
            )}
          </div>
        )}

        <MeetingTextarea
          focusMode="container"
          aria-label="Meeting message"
          ref={textareaRef}
          value={message}
          onChange={(event) => setMessage(event.target.value)}
          placeholder="Message..."
          rows={1}
          className="max-h-32 min-h-9 flex-1 border-0 bg-transparent px-1 py-2 text-sm font-semibold leading-5 text-muted-foreground shadow-none placeholder:text-muted-foreground"
          onKeyDown={(event) => {
            if (isSubmitEnter(event)) {
              event.preventDefault();
              void handleSubmit();
            }
            if (event.key === "Escape" && editingMessage) {
              onCancelEdit();
            }
          }}
        />

        <MeetingIconButton aria-expanded={isEmojiOpen} aria-controls={`${controlledPopupId}-isEmojiOpen`} aria-haspopup="dialog"
          ref={emojiButtonRef}
          label="Insert emoji"
          icon={Smile}
          onClick={() => setIsEmojiOpen((value) => !value)}
          className="size-9 shrink-0 text-muted-foreground hover:bg-accent"
        />

        <MeetingIconButton
          label="Send message"
          icon={Send}
          onClick={() => void handleSubmit()}
          disabled={
            isUploading ||
            (editingMessage
              ? !message.trim()
              : !message.trim() &&
                uploads.every((upload) => upload.status !== "success"))
          }
          className="size-9 shrink-0 bg-primary text-primary-foreground hover:bg-primary disabled:bg-accent disabled:text-muted-foreground"
        />
      </div>

      <MyFilesSelectModal
        context={{ chatId: meetingId, chatType: ChatContextType.MEETING }}
        isOpen={isMyFilesModalOpen}
        onClose={() => setIsMyFilesModalOpen(false)}
        overlayClassName="z-[150]"
        tone="dark"
        onSelect={handleSelectMyFiles}
      />
    </div>
  );
});

MeetingMessageInput.displayName = "MeetingMessageInput";
