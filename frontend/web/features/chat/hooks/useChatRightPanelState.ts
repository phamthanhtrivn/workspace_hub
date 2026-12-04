"use client";

import { useCallback, useState } from "react";

export type ChatRightPanelTab = "search" | null;

type ChatRightPanelState = {
  open: boolean;
  tab: ChatRightPanelTab;
};

const CLOSED_PANEL: ChatRightPanelState = { open: false, tab: null };

/**
 * Keeps the right-panel state per conversation so that a channel and a DM
 * never share (or overwrite) each other's open/search state.
 */
export function useChatRightPanelState(
  activeChatId: string | null | undefined,
  initiallyOpenChatId?: string | null,
) {
  const [panels, setPanels] = useState<Record<string, ChatRightPanelState>>(
    () =>
      initiallyOpenChatId
        ? { [initiallyOpenChatId]: { open: true, tab: null } }
        : {},
  );

  const current =
    (activeChatId ? panels[activeChatId] : undefined) ?? CLOSED_PANEL;

  const update = useCallback(
    (
      updater: (previous: ChatRightPanelState) => ChatRightPanelState,
    ) => {
      if (!activeChatId) return;
      setPanels((prev) => ({
        ...prev,
        [activeChatId]: updater(prev[activeChatId] ?? CLOSED_PANEL),
      }));
    },
    [activeChatId],
  );

  const toggle = useCallback(
    () =>
      update((prev) =>
        prev.open && prev.tab === null
          ? CLOSED_PANEL
          : { open: true, tab: null },
      ),
    [update],
  );
  const openSearch = useCallback(
    () => update(() => ({ open: true, tab: "search" })),
    [update],
  );
  const close = useCallback(() => update(() => CLOSED_PANEL), [update]);

  return {
    isOpen: current.open,
    tab: current.tab,
    toggle,
    openSearch,
    close,
  };
}
