"use client";

import { useEffect, useMemo, useRef } from "react";
import { Temporal } from "temporal-polyfill";
import { Circle, CircleCheck, MapPin, Plus, Video, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";
import type { CalendarEvent } from "../../types/calendar.types";
import type { CalendarDayEntry } from "../../utils/calendar-view-items.utils";

export interface YearPopoverAnchor {
  dateKey: string;
  rect: {
    top: number;
    left: number;
    right: number;
    bottom: number;
  };
}

interface CalendarYearDayPopoverProps {
  anchor: YearPopoverAnchor | null;
  entries: CalendarDayEntry[];
  todayKey: string;
  timeZone: string;
  taskCompletionBusy: boolean;
  onClose: () => void;
  onOpenDayView: (dateKey: string) => void;
  onCreateEvent: (dateKey: string) => void;
  onSelectEntry: (entry: CalendarDayEntry) => void;
  onTaskCompletionToggle: (event: CalendarEvent) => void;
}

export function CalendarYearDayPopover({
  anchor,
  entries,
  todayKey,
  timeZone,
  taskCompletionBusy,
  onClose,
  onOpenDayView,
  onCreateEvent,
  onSelectEntry,
  onTaskCompletionToggle,
}: CalendarYearDayPopoverProps) {
  const popoverRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!anchor) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (popoverRef.current?.contains(target)) return;
      if (
        target instanceof Element &&
        target.closest(`[data-year-date="${anchor.dateKey}"]`)
      ) {
        return;
      }
      onClose();
    };

    window.addEventListener("keydown", handleKeyDown);
    document.addEventListener("pointerdown", handlePointerDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("pointerdown", handlePointerDown);
    };
  }, [anchor, onClose]);

  const headerInfo = useMemo(() => {
    if (!anchor) return null;
    const plain = Temporal.PlainDate.from(anchor.dateKey);
    const instantMs = plain
      .toZonedDateTime({
        timeZone,
        plainTime: Temporal.PlainTime.from("12:00"),
      })
      .toInstant().epochMilliseconds;
    const weekday = new Intl.DateTimeFormat("en", {
      weekday: "short",
      timeZone,
    })
      .format(new Date(instantMs))
      .toUpperCase();
    const monthLabel = new Intl.DateTimeFormat("en", {
      month: "long",
      year: "numeric",
      timeZone,
    }).format(new Date(instantMs));

    return {
      dayNumber: plain.day,
      weekday,
      monthLabel,
      isToday: anchor.dateKey === todayKey,
    };
  }, [anchor, timeZone, todayKey]);

  const desktopPosition = useMemo(() => {
    if (!anchor || typeof window === "undefined") return undefined;
    const popoverWidth = 316;
    const popoverMaxHeight = 360;
    const gap = 8;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    const fitsRight = anchor.rect.right + gap + popoverWidth <= vw - 12;
    const left = fitsRight
      ? anchor.rect.right + gap
      : Math.max(12, anchor.rect.left - popoverWidth - gap);
    const top = Math.min(
      Math.max(12, anchor.rect.top - 12),
      Math.max(12, vh - popoverMaxHeight - 12),
    );

    return { left, top, width: popoverWidth };
  }, [anchor]);

  if (!anchor || !headerInfo) return null;

  return (
    <>
      <div
        aria-hidden="true"
        className="fixed inset-0 z-40 bg-overlay/30 sm:hidden"
        onClick={onClose}
      />
      <div
        ref={popoverRef}
        role="dialog"
        aria-label={`Events for ${anchor.dateKey}`}
        style={
          typeof window !== "undefined" && window.innerWidth >= 640
            ? desktopPosition
            : undefined
        }
        className={cn(
          "fixed z-50 flex max-h-[min(70vh,24rem)] flex-col overflow-hidden rounded-panel border border-border bg-card shadow-panel",
          "inset-x-4 bottom-4 sm:inset-x-auto sm:bottom-auto",
        )}
      >
        <div className="flex items-start justify-between gap-2 border-b border-border/70 px-4 py-3">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => onOpenDayView(anchor.dateKey)}
              title="Open Day view"
              className={cn(
                "flex h-9 w-9 cursor-pointer items-center justify-center rounded-full text-sm font-semibold transition",
                headerInfo.isToday
                  ? "bg-primary text-primary-foreground hover:bg-primary/90"
                  : "bg-muted text-foreground hover:bg-muted/80",
              )}
            >
              {headerInfo.dayNumber}
            </button>
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                {headerInfo.weekday}
              </p>
              <p className="truncate text-xs font-medium text-foreground">
                {headerInfo.monthLabel}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1">
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Create event on this day"
              title="Create event"
              onClick={() => onCreateEvent(anchor.dateKey)}
              className="h-7 w-7 cursor-pointer rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <Plus className="h-4 w-4" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Close day popover"
              onClick={onClose}
              className="h-7 w-7 cursor-pointer rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <X className="h-4 w-4" />
            </Button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
          {entries.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 py-6 text-center">
              <p className="text-xs text-muted-foreground">
                No events scheduled on this day.
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onCreateEvent(anchor.dateKey)}
                className="h-8 cursor-pointer gap-1.5 text-xs"
              >
                <Plus className="h-3.5 w-3.5" />
                Create event
              </Button>
            </div>
          ) : (
            <ul className="space-y-1">
              {entries.map((entry) => {
                const isStrike = entry.isCompleted || entry.isDeclined;
                const toggleLabel = entry.isCompleted
                  ? "Mark task incomplete"
                  : "Mark task completed";

                return (
                  <li key={entry.id}>
                    <div
                      role="button"
                      tabIndex={0}
                      onClick={() => onSelectEntry(entry)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          onSelectEntry(entry);
                        }
                      }}
                      className={cn(
                        "flex cursor-pointer items-start gap-2.5 rounded-control px-2.5 py-2 text-left transition hover:bg-muted/70",
                        entry.isDeclined && "opacity-70",
                      )}
                    >
                      <div className="mt-0.5 flex shrink-0 items-center">
                        {entry.canToggleTask ? (
                          <Checkbox
                            checked={entry.isCompleted}
                            aria-label={toggleLabel}
                            disabled={taskCompletionBusy}
                            data-task-completion-toggle
                            onPointerDown={(e) => e.stopPropagation()}
                            onClick={(e) => e.stopPropagation()}
                            onCheckedChange={() => {
                              if (entry.model) {
                                onTaskCompletionToggle(entry.model);
                              }
                            }}
                            className="h-4 w-4 rounded-full"
                          />
                        ) : entry.isTask && entry.isCompleted ? (
                          <CircleCheck
                            aria-hidden="true"
                            className="h-3.5 w-3.5"
                            style={{ color: entry.color }}
                          />
                        ) : entry.isTask ? (
                          <Circle
                            aria-hidden="true"
                            className="h-3.5 w-3.5"
                            style={{ color: entry.color }}
                          />
                        ) : (
                          <span
                            aria-hidden="true"
                            className="mt-1 h-2.5 w-2.5 rounded-full"
                            style={{ backgroundColor: entry.color }}
                          />
                        )}
                      </div>

                      <div className="min-w-0 flex-1">
                        <p
                          className={cn(
                            "truncate text-xs font-semibold text-foreground",
                            isStrike && "line-through text-muted-foreground",
                          )}
                        >
                          {entry.title}
                        </p>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
                          <span className="tabular-nums">{entry.timeLabel}</span>
                          {entry.hasConference && (
                            <span className="inline-flex items-center gap-0.5">
                              <Video className="h-3 w-3" />
                              Meet
                            </span>
                          )}
                          {entry.location && (
                            <span className="inline-flex max-w-[140px] items-center gap-0.5 truncate">
                              <MapPin className="h-3 w-3 shrink-0" />
                              <span className="truncate">{entry.location}</span>
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </>
  );
}
