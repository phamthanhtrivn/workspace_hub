"use client";

import { useAccountTimezone } from "@/features/user-setting/hooks/use-account-timezone";
import { formatInTimezone } from "@/lib/timezone";
import React, { useState } from "react";
import { LogOut, Monitor, Smartphone } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { UserDeviceKeyword } from "@/features/user-setting/types/settings.enums";
import {
  useRevokeUserSessionMutation,
  useUserSessionsQuery,
} from "@/features/user-setting/hooks/useUserSettingQueries";
import { QueryFeedback } from "@/components/common/query-feedback";
import RevokeSessionModal from "./revoke-session-modal";
import { Spinner } from "@/components/ui/spinner";

const SessionsTab = React.memo(function SessionsTab() {
  useAccountTimezone();
  const sessionsQuery = useUserSessionsQuery();
  const { data: sessionsResponse, isLoading } = sessionsQuery;
  const revokeSessionMutation = useRevokeUserSessionMutation();
  const [revokingSessionId, setRevokingSessionId] = useState<string | null>(
    null,
  );

  const sessions = sessionsResponse?.data ?? [];

  const handleConfirmRevoke = async (password: string) => {
    if (!revokingSessionId) return;

    const response = await revokeSessionMutation.mutateAsync({
      sessionId: revokingSessionId,
      password,
    });

    if (response.success) {
      setRevokingSessionId(null);
    }
  };

  if (!sessionsResponse && (isLoading || sessionsQuery.isError)) return <QueryFeedback label="signed-in sessions" pending={isLoading} error={sessionsQuery.isError} retrying={sessionsQuery.isFetching} onRetry={() => sessionsQuery.refetch()} />;
  if (isLoading) {
    return (
      <div role="status" className="flex h-full min-h-[300px] items-center justify-center">
        <Spinner size={32} />
      <span className="sr-only">Loading…</span></div>
    );
  }

  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-2">
      <QueryFeedback label="signed-in sessions" error={sessionsQuery.isError} retrying={sessionsQuery.isFetching} onRetry={() => sessionsQuery.refetch()} />
      <h3 className="text-section-title font-semibold text-foreground">Signed-in sessions</h3>
      <p className="text-sm font-semibold text-muted-foreground">
        Manage the devices currently signed in to your account.
      </p>

      <div className="space-y-3">
        {sessions.map((session) => {
          const operatingSystem = session.operatingSystem?.toLowerCase() ?? "";
          const isDesktop =
            operatingSystem.includes(UserDeviceKeyword.MAC) ||
            operatingSystem.includes(UserDeviceKeyword.WINDOWS);

          return (
            <div
              key={session.id}
              className="flex flex-col gap-4 rounded-panel border border-border bg-card p-4 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="flex min-w-0 flex-1 items-center gap-4">
                <div className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground">
                  {isDesktop ? (
                    <Monitor className="h-5 w-5" />
                  ) : (
                    <Smartphone className="h-5 w-5" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 break-words text-sm font-semibold text-foreground">
                    {session.deviceName || "Unknown device"}
                    {session.currentSession && (
                      <Badge className="bg-success-soft text-success-content hover:bg-success-soft border-none font-semibold uppercase text-xs px-1.5 py-0.5">
                        Current device
                      </Badge>
                    )}
                  </p>
                  <p className="break-words [overflow-wrap:anywhere] text-xs font-semibold text-muted-foreground">
                    {session.platform || "Unknown platform"}
                  </p>
                  <p className="mt-0.5 break-words [overflow-wrap:anywhere] text-xs font-semibold text-muted-foreground">
                    {session.location || session.ipAddress} • Expires:{" "}
                    {formatInTimezone(session.expiresAt, "en-US", { year: "numeric", month: "numeric", day: "numeric" })}
                  </p>
                </div>
              </div>

              {!session.currentSession && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setRevokingSessionId(session.id)}
                  className="flex w-full shrink-0 cursor-pointer items-center justify-center gap-2 rounded-control border-border bg-destructive-soft text-xs font-semibold text-destructive-content hover:bg-destructive-soft hover:text-destructive-content sm:w-auto"
                >
                  <LogOut className="h-3 w-3" />
                  Sign out
                </Button>
              )}
            </div>
          );
        })}

        {sessions.length === 0 && (
          <p className="text-sm text-muted-foreground text-center py-4">
            No signed-in sessions found.
          </p>
        )}
      </div>

      <RevokeSessionModal
        isOpen={!!revokingSessionId}
        onClose={() => setRevokingSessionId(null)}
        onConfirm={handleConfirmRevoke}
      />
    </div>
  );
});

export default SessionsTab;
