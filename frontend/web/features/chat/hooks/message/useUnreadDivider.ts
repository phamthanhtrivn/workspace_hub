"use client";

import { useEffect, useState } from "react";
import {
  UNREAD_DIVIDER_FADE_MS,
  UNREAD_DIVIDER_VISIBLE_MS,
} from "../../types/chat.constant";
import type { UnreadDividerPosition } from "../../utils/unread-divider";

type UnreadDividerPhase = "shown" | "fading" | "hidden";

export type UnreadDividerState = UnreadDividerPosition & { fading: boolean };

type Snapshot = {
  key: string;
  position: UnreadDividerPosition | null;
  phase: UnreadDividerPhase;
};

/**
 * Captures the read position once when a conversation opens (before it is
 * marked as read), shows the divider for a few seconds, then fades it out.
 *
 * @param conversationKey changes whenever another channel, DM or thread opens
 * @param ready true once that conversation's messages are loaded
 * @param locate computes the divider from the read state at open time
 */
export function useUnreadDivider(
  conversationKey: string | null | undefined,
  ready: boolean,
  locate: () => UnreadDividerPosition | null,
): UnreadDividerState | null {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);

  if (conversationKey && ready && snapshot?.key !== conversationKey) {
    setSnapshot({ key: conversationKey, position: locate(), phase: "shown" });
  }

  const current = snapshot?.key === conversationKey ? snapshot : null;
  const phase = current?.position ? current.phase : "hidden";

  useEffect(() => {
    if (phase === "hidden") return;
    const delay = phase === "shown" ? UNREAD_DIVIDER_VISIBLE_MS : UNREAD_DIVIDER_FADE_MS;
    const next: UnreadDividerPhase = phase === "shown" ? "fading" : "hidden";
    const timer = setTimeout(() => {
      setSnapshot((previous) =>
        previous && previous.key === conversationKey ? { ...previous, phase: next } : previous,
      );
    }, delay);
    return () => clearTimeout(timer);
  }, [conversationKey, phase]);

  if (!current?.position || phase === "hidden") return null;
  return { ...current.position, fading: phase === "fading" };
}
