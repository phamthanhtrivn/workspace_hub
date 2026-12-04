"use client";

import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";

interface JumpToRecentBannerProps {
  /** When true: viewing old history — shows text "Jump to Recent" */
  isViewingHistory: boolean;
  onAction: () => void;
}

/**
 * Floating pill centered at the bottom of the message list, just above the
 * composer, so it never covers the header or date separators.
 */
export default function JumpToRecentBanner({
  isViewingHistory,
  onAction,
}: JumpToRecentBannerProps) {
  const label = isViewingHistory ? "Jump to Recent" : "Scroll to Latest";

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-3 z-20 flex justify-center px-4">
      <Button
        variant="unstyled"
        onClick={onAction}
        aria-label={label}
        className="pointer-events-auto flex max-w-full cursor-pointer items-center gap-2 rounded-full border border-border bg-card/95 px-3.5 py-1.5 text-xs font-semibold text-foreground shadow-panel backdrop-blur transition-colors duration-200 animate-in fade-in slide-in-from-bottom-2 hover:bg-muted"
      >
        <ChevronDown size={14} aria-hidden="true" className="shrink-0" />
        {isViewingHistory ? (
          <span className="truncate">
            <span className="hidden text-muted-foreground font-medium @min-[480px]/messages:inline">
              Viewing older messages ·{" "}
            </span>
            Jump to Recent
          </span>
        ) : (
          <span className="truncate">Scroll to Latest</span>
        )}
      </Button>
    </div>
  );
}
