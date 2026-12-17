"use client";

import { useEffect, useRef, type RefObject } from "react";
import {
  HIGHLIGHT_RING_CLASSES,
  highlightElement,
  prefersReducedMotion,
} from "@/lib/highlight-element";
import {
  TASK_DETAIL_SECTION_READY_ATTRIBUTE,
  TASK_FOCUS_HIGHLIGHT_DURATION_MS,
  TASK_FOCUS_WAIT_MS,
  TaskDetailSection,
  taskCommentElementId,
  taskDetailSectionSelector,
  type TaskDetailFocusTarget,
} from "../constants/task-detail-focus.constants";

type UseTaskDetailFocusOptions = {
  taskId: string;
  focusTarget?: TaskDetailFocusTarget;
  scrollContainerRef: RefObject<HTMLElement | null>;
  isDetailsTabActive: boolean;
  showDetailsTab: () => void;
  onFocusTargetConsumed?: () => void;
};

function focusKey(taskId: string, target?: TaskDetailFocusTarget) {
  return target ? `${taskId}|${target.section}|${target.commentId ?? ""}` : null;
}

function revealElement(element: HTMLElement, block: ScrollLogicalPosition) {
  element.scrollIntoView({
    block,
    behavior: prefersReducedMotion() ? "auto" : "smooth",
  });
  highlightElement(element, TASK_FOCUS_HIGHLIGHT_DURATION_MS, HIGHLIGHT_RING_CLASSES);
}

/**
 * Scrolls the task drawer to what a notification is about (a comment or a
 * section) once that content has rendered, then highlights it. Each target
 * runs once, so later re-renders and refetches never pull the user back.
 */
export function useTaskDetailFocus({
  taskId,
  focusTarget,
  scrollContainerRef,
  isDetailsTabActive,
  showDetailsTab,
  onFocusTargetConsumed,
}: UseTaskDetailFocusOptions) {
  const handledKeyRef = useRef<string | null>(null);
  const key = focusKey(taskId, focusTarget);
  const section = focusTarget?.section;
  const commentId = focusTarget?.commentId;
  // Callbacks from the drawer are recreated each render; keep the latest ones
  // without restarting the wait for the target.
  const onConsumedRef = useRef(onFocusTargetConsumed);
  const showDetailsTabRef = useRef(showDetailsTab);
  useEffect(() => {
    onConsumedRef.current = onFocusTargetConsumed;
    showDetailsTabRef.current = showDetailsTab;
  }, [onFocusTargetConsumed, showDetailsTab]);

  useEffect(() => {
    if (!key || !section) {
      // The target was consumed; the same notification may be opened again.
      handledKeyRef.current = null;
      return;
    }
    if (handledKeyRef.current === key) return;
    if (!isDetailsTabActive) {
      showDetailsTabRef.current();
      return;
    }
    const container = scrollContainerRef.current;
    if (!container) return;

    let finished = false;
    let frame = 0;
    let timeout = 0;
    const observer = new MutationObserver(() => schedule());
    const finish = () => {
      finished = true;
      handledKeyRef.current = key;
      observer.disconnect();
      window.clearTimeout(timeout);
      onConsumedRef.current?.();
    };
    const findSection = () =>
      container.querySelector<HTMLElement>(taskDetailSectionSelector(section));

    const tryReveal = (force: boolean) => {
      if (finished) return;
      const sectionElement = findSection();
      if (commentId) {
        const comment = document.getElementById(taskCommentElementId(commentId));
        if (comment && container.contains(comment)) {
          revealElement(comment, "center");
          finish();
          return;
        }
      }
      if (!sectionElement) {
        if (force) finish();
        return;
      }
      if (section === TaskDetailSection.COMMENTS) {
        // Wait for the full comment list; then show its newest end.
        const isReady = sectionElement.getAttribute(TASK_DETAIL_SECTION_READY_ATTRIBUTE) === "true";
        if (!isReady && !force) return;
        revealElement(sectionElement, commentId ? "start" : "end");
      } else {
        revealElement(sectionElement, "start");
      }
      finish();
    };

    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => tryReveal(false));
    };
    observer.observe(container, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: [TASK_DETAIL_SECTION_READY_ATTRIBUTE],
    });
    timeout = window.setTimeout(() => tryReveal(true), TASK_FOCUS_WAIT_MS);
    schedule();

    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      window.clearTimeout(timeout);
    };
  }, [key, section, commentId, isDetailsTabActive, scrollContainerRef]);
}
