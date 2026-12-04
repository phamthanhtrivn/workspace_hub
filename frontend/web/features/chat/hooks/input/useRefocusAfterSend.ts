"use client";

import { useEffect, useRef, type RefObject } from "react";

/**
 * The composer textarea is disabled while a message is being sent, which makes
 * the browser drop its focus. Restore it once sending finishes, unless the user
 * has deliberately moved focus to another control in the meantime.
 */
export function useRefocusAfterSend(
  textareaRef: RefObject<HTMLTextAreaElement | null>,
  isSending: boolean,
) {
  const wasSendingRef = useRef(false);

  useEffect(() => {
    const finishedSending = wasSendingRef.current && !isSending;
    wasSendingRef.current = isSending;
    if (!finishedSending) return;

    const frame = requestAnimationFrame(() => {
      const textarea = textareaRef.current;
      if (!textarea?.isConnected || textarea.disabled) return;
      const active = document.activeElement;
      const focusWasDropped =
        !active || active === document.body || active === textarea;
      if (focusWasDropped) textarea.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [isSending, textareaRef]);
}
