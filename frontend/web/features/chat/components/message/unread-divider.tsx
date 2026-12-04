"use client";

import { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";

interface UnreadDividerProps {
  count: number;
  fading: boolean;
  className?: string;
}

/** "N unread messages" marker between read and unread messages. */
export default function UnreadDivider({ count, fading, className }: UnreadDividerProps) {
  const ref = useRef<HTMLDivElement>(null);

  // When the unread run is taller than the view, the divider starts above it:
  // pin it to the top so reading starts at the first unread message. When it is
  // already visible (short list), keep the conversation at the bottom.
  useEffect(() => {
    const divider = ref.current;
    const container = divider?.closest<HTMLElement>("[data-chat-scroll-container]");
    if (!divider || !container) return;
    const startsAboveView =
      divider.getBoundingClientRect().top < container.getBoundingClientRect().top;
    if (startsAboveView) divider.scrollIntoView({ block: "start" });
  }, []);

  const label = `${count} unread ${count === 1 ? "message" : "messages"}`;

  return (
    <div
      ref={ref}
      role="separator"
      data-unread-divider=""
      aria-label={label}
      className={cn(
        "flex w-full shrink-0 items-center gap-3 overflow-hidden transition-[opacity,max-height,margin] duration-400 animate-in fade-in",
        // Collapse while fading so the messages do not jump when it disappears.
        fading ? "my-0 max-h-0 opacity-0" : "my-3 max-h-12",
        className,
      )}
    >
      <div className="h-px flex-1 bg-info-outline" />
      <span className="shrink-0 rounded-full bg-info-soft px-3 py-1 text-xs font-semibold text-info-content">
        {label}
      </span>
      <div className="h-px flex-1 bg-info-outline" />
    </div>
  );
}
