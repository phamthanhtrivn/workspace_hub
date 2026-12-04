"use client";

import { useEffect, useRef, type RefObject } from "react";

function isOtherEditableElement(element: Element | null, textarea: HTMLTextAreaElement) {
  if (!element || element === textarea) return false;
  const tag = element.tagName;
  return (
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    (tag === "INPUT" && (element as HTMLInputElement).type !== "file") ||
    (element as HTMLElement).isContentEditable
  );
}

/**
 * The composer textarea is disabled while a message is sending or a file is
 * uploading, which makes the browser drop its focus. Restore it once the busy
 * state ends so the user can keep typing, unless they moved to another text field.
 */
export function useRefocusAfterSend(
  textareaRef: RefObject<HTMLTextAreaElement | null>,
  isBusy: boolean,
) {
  const wasBusyRef = useRef(false);

  useEffect(() => {
    const finishedBusy = wasBusyRef.current && !isBusy;
    wasBusyRef.current = isBusy;
    if (!finishedBusy) return;

    const frame = requestAnimationFrame(() => {
      const textarea = textareaRef.current;
      if (!textarea?.isConnected || textarea.disabled) return;
      if (isOtherEditableElement(document.activeElement, textarea)) return;
      textarea.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [isBusy, textareaRef]);
}
