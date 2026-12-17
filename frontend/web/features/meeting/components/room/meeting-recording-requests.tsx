"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Hand } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import type { RecordingRoomStatus } from "../../types/meeting-recording.types";
import { MeetingButton } from "../ui/meeting-form-controls";
import { MeetingRoomControlButton } from "../common/meeting-room-control-button";

export function MeetingRecordingRequests({
  state,
  saving,
  pendingAnswer,
  requestsPage = 1,
  onPageChange,
  onAnswer,
}: {
  state: RecordingRoomStatus;
  saving: boolean;
  pendingAnswer?: { id: string; approve: boolean };
  requestsPage?: number;
  onPageChange?: (page: number) => void;
  onAnswer: (id: string, approve: boolean) => void;
}) {
  const [dismissed, setDismissed] = useState<{
    count: number;
    knownIds: string[];
  } | null>(null);
  const [cursorIndex, setCursorIndex] = useState(0);
  const previous = useRef<{ id: string; status: string } | null>(null);
  const own = state.recordingRequest;
  useEffect(() => {
    if (!own) {
      previous.current = null;

      return;
    }
    const before = previous.current;
    previous.current = { id: own.id, status: own.status };
    if (before?.id !== own.id || before.status !== "PENDING") return;
    if (own.status === "APPROVED")
      toast.success("The host approved recording. You can now press Record.");
    else if (own.status === "REJECTED")
      toast.info("The host declined your recording request.");
    else if (own.status === "EXPIRED")
      toast.info("Your recording request expired. You can request again.");
  }, [own]);
  const canGrant = state.capabilities.canGrantRecord;
  const requests = canGrant ? (state.recordingRequests ?? []) : [];
  const total = canGrant
    ? (state.recordingRequestsTotal ?? requests.length)
    : 0;
  if (dismissed) {
    if (total === 0) {
      setDismissed(null);
    } else if (total < dismissed.count) {
      const merged = Array.from(
        new Set([...dismissed.knownIds, ...requests.map((r) => r.id)]),
      );
      setDismissed({ count: total, knownIds: merged });
    }
  }
  const pageSize = Math.max(1, state.recordingRequestsLimit ?? 20);
  const activeIndex = total > 0 ? Math.min(cursorIndex, total - 1) : 0;
  const targetPage = Math.floor(activeIndex / pageSize) + 1;
  const serverPage = state.recordingRequestsPage ?? requestsPage;
  useEffect(() => {
    if (total === 0) {
      if (requestsPage !== 1) onPageChange?.(1);

      return;
    }
    if (targetPage !== requestsPage) {
      onPageChange?.(targetPage);
    }
  }, [total, targetPage, requestsPage, onPageChange]);
  if (total <= 0 || !requests.length) return null;
  const localIndex = serverPage === targetPage ? activeIndex % pageSize : 0;
  const request = requests[localIndex] ?? requests[0];
  if (!request) return null;
  const dismissCurrentBatch = () =>
    setDismissed({ count: total, knownIds: requests.map((item) => item.id) });
  const isDismissed = Boolean(
    dismissed &&
    total <= dismissed.count &&
    requests.every((item) => dismissed.knownIds.includes(item.id)),
  );

  return (
    <>
      <MeetingRoomControlButton
        label={`Requests (${total})`}
        ariaLabel={`Recording permission requests (${total})`}
        icon={Hand}
        onClick={() => setDismissed(null)}
      />
      <Dialog
        open={!isDismissed}
        onOpenChange={(open) => {
          if (!open) dismissCurrentBatch();
        }}
      >
        <DialogContent
          className="p-6"
          aria-labelledby="recording-request-title"
        >
          <div className="flex items-center justify-between gap-3">
            <DialogTitle id="recording-request-title">
              Recording permission request
            </DialogTitle>
            <span className="rounded bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
              {activeIndex + 1} / {total}
            </span>
          </div>
          <DialogDescription className="mt-3">
            {request.displayName || "A participant"} wants permission to record
            this meeting. Approving lets them press Record; it does not start
            recording automatically.
          </DialogDescription>
          {total > 1 && (
            <div className="mt-3 flex items-center justify-between gap-2 text-sm text-muted-foreground">
              <span>{total - 1} other request(s) waiting.</span>
              <div className="flex items-center gap-1.5">
                <MeetingButton
                  tone="outline"
                  disabled={saving || activeIndex <= 0}
                  onClick={() => setCursorIndex(Math.max(0, activeIndex - 1))}
                >
                  Previous
                </MeetingButton>
                <MeetingButton
                  tone="outline"
                  disabled={saving || activeIndex >= total - 1}
                  onClick={() =>
                    setCursorIndex(Math.min(total - 1, activeIndex + 1))
                  }
                >
                  Next
                </MeetingButton>
              </div>
            </div>
          )}
          <div className="mt-6 flex flex-wrap justify-end gap-2">
            <MeetingButton
              tone="secondary"
              disabled={saving}
              onClick={dismissCurrentBatch}
            >
              Later
            </MeetingButton>
            <MeetingButton
              tone="outline"
              loading={
                saving &&
                pendingAnswer?.id === request.id &&
                !pendingAnswer.approve
              }
              disabled={saving}
              onClick={() => onAnswer(request.id, false)}
            >
              Decline
            </MeetingButton>
            <MeetingButton
              disabled={saving}
              loading={
                saving &&
                pendingAnswer?.id === request.id &&
                pendingAnswer.approve
              }
              onClick={() => onAnswer(request.id, true)}
            >
              Allow recording
            </MeetingButton>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
