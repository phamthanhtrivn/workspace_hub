"use client";

import { memo, useEffect, useMemo, useRef, useState } from "react";
import type { EventInput } from "@fullcalendar/core";
import { CalendarDays, Circle, CircleCheck, MapPin, Plus, Video } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { LoadingState } from "@/components/ui/loading-state";
import { zonedDateKey } from "@/lib/timezone";
import { cn } from "@/lib/utils";
import type { CalendarEvent } from "../../types/calendar.types";
import {
  buildScheduleMonthGroups,
  type CalendarDayEntry,
  getCurrentMinuteInZone,
  groupCalendarEventsByDateKey,
} from "../../utils/calendar-view-items.utils";
import { getPlainDateInZone } from "../../utils/calendar-view-range.utils";

interface CalendarScheduleViewProps {
  currentDate: Date;
  events: EventInput[];
  timeZone: string;
  loading: boolean;
  taskCompletionBusy: boolean;
  onOpenDayView: (date: Date) => void;
  onCreateEventOnDate: (date: Date) => void;
  onSelectEntry: (entry: CalendarDayEntry) => void;
  onTaskCompletionToggle: (event: CalendarEvent) => void;
}

function NowIndicatorLine() {
  return (
    <div
      data-schedule-now-line
      aria-label="Current time"
      className="relative my-1 flex items-center"
    >
      <span className="-ml-1 h-2.5 w-2.5 shrink-0 rounded-full bg-destructive" />
      <div className="h-[2px] flex-1 bg-destructive" />
    </div>
  );
}

export const CalendarScheduleView = memo(function CalendarScheduleView({
  currentDate,
  events,
  timeZone,
  loading,
  taskCompletionBusy,
  onOpenDayView,
  onCreateEventOnDate,
  onSelectEntry,
  onTaskCompletionToggle,
}: CalendarScheduleViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [nowMinute, setNowMinute] = useState(() =>
    getCurrentMinuteInZone(timeZone),
  );

  useEffect(() => {
    setNowMinute(getCurrentMinuteInZone(timeZone));
    const intervalId = window.setInterval(() => {
      setNowMinute(getCurrentMinuteInZone(timeZone));
    }, 60_000);
    return () => window.clearInterval(intervalId);
  }, [timeZone]);

  const plainCurrent = useMemo(
    () => getPlainDateInZone(currentDate, timeZone),
    [currentDate, timeZone],
  );
  const { year, month } = plainCurrent;
  const todayKey = zonedDateKey(new Date(), timeZone);
  const monthStartKey = `${year}-${String(month).padStart(2, "0")}-01`;
  const monthEndKey = `${year}-${String(month).padStart(2, "0")}-${String(plainCurrent.daysInMonth).padStart(2, "0")}`;

  const groupedEvents = useMemo(
    () =>
      groupCalendarEventsByDateKey(
        events,
        timeZone,
        monthStartKey,
        monthEndKey,
      ),
    [events, timeZone, monthStartKey, monthEndKey],
  );

  const dayGroups = useMemo(
    () =>
      buildScheduleMonthGroups(year, month, groupedEvents, todayKey, timeZone),
    [year, month, groupedEvents, todayKey, timeZone],
  );

  const monthLabel = useMemo(
    () =>
      new Intl.DateTimeFormat("en", {
        month: "long",
        year: "numeric",
      }).format(new Date(Date.UTC(year, month - 1, 15))),
    [year, month],
  );

  useEffect(() => {
    const todayRow = containerRef.current?.querySelector<HTMLElement>(
      "[data-schedule-today='true']",
    );
    if (todayRow) {
      todayRow.scrollIntoView({ block: "nearest" });
    }
  }, [year, month]);

  return (
    <div
      ref={containerRef}
      data-calendar-schedule-view
      className="relative min-h-0 min-w-0 flex-1 overflow-y-auto bg-card"
    >
      {loading && (
        <LoadingState
          label="Loading..."
          className="sticky left-1/2 top-3 z-20 mx-auto w-fit rounded-full border border-border bg-card px-4 py-2 text-xs font-semibold text-info-content shadow-panel"
        />
      )}

      {dayGroups.length === 0 ? (
        <div className="flex h-full min-h-[18rem] flex-col items-center justify-center gap-3 px-6 py-12 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
            <CalendarDays className="h-6 w-6" />
          </div>
          <div className="space-y-1">
            <p className="text-sm font-semibold text-foreground">
              No events scheduled in {monthLabel}
            </p>
            <p className="text-xs text-muted-foreground">
              Create an event or task to see it in your schedule.
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() =>
              onCreateEventOnDate(new Date(`${monthStartKey}T12:00:00`))
            }
            className="mt-1 h-8 cursor-pointer gap-1.5 text-xs font-semibold"
          >
            <Plus className="h-3.5 w-3.5" />
            Create event
          </Button>
        </div>
      ) : (
        <div className="divide-y divide-border/70 px-3 py-2 sm:px-6">
          {dayGroups.map((group) => {
            const nowInsertionIndex = group.isToday
              ? group.entries.findIndex(
                  (entry) => !entry.allDay && entry.startMinute > nowMinute,
                )
              : -1;
            const showNowAtEnd =
              group.isToday &&
              group.entries.length > 0 &&
              nowInsertionIndex === -1;

            return (
              <div
                key={group.dateKey}
                data-schedule-date={group.dateKey}
                data-schedule-today={group.isToday ? "true" : undefined}
                className="flex flex-col gap-2 py-3 @min-[560px]/calendar-canvas:flex-row @min-[560px]/calendar-canvas:items-start @min-[560px]/calendar-canvas:gap-4"
              >
                <div className="flex shrink-0 items-center gap-2.5 @min-[560px]/calendar-canvas:w-36 @min-[560px]/calendar-canvas:pt-1">
                  <button
                    type="button"
                    onClick={() =>
                      onOpenDayView(new Date(`${group.dateKey}T12:00:00`))
                    }
                    title="Open Day view"
                    className={cn(
                      "flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full text-base font-semibold tabular-nums transition",
                      group.isToday
                        ? "bg-primary text-primary-foreground hover:bg-primary/90"
                        : "text-foreground hover:bg-muted",
                    )}
                  >
                    {group.dayNumber}
                  </button>
                  <span
                    className={cn(
                      "text-[11px] font-semibold uppercase tracking-wider",
                      group.isToday ? "text-primary" : "text-muted-foreground",
                    )}
                  >
                    {group.monthWeekdayLabel}
                  </span>
                </div>

                <div className="min-w-0 flex-1 space-y-0.5">
                  {group.entries.length === 0 && group.isToday ? (
                    <div className="space-y-1.5 py-1">
                      <NowIndicatorLine />
                      <div className="flex items-center justify-between gap-2 rounded-control px-2 py-1.5 text-xs text-muted-foreground">
                        <span>No events scheduled for today</span>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() =>
                            onCreateEventOnDate(
                              new Date(`${group.dateKey}T12:00:00`),
                            )
                          }
                          className="h-7 cursor-pointer gap-1 px-2 text-xs font-medium text-primary hover:bg-primary/10 hover:text-primary"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          Create
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <>
                      {group.entries.map((entry, idx) => {
                        const isStrike =
                          entry.isCompleted || entry.isDeclined;
                        const toggleLabel = entry.isCompleted
                          ? "Mark task incomplete"
                          : "Mark task completed";

                        return (
                          <div key={entry.id}>
                            {group.isToday && idx === nowInsertionIndex && (
                              <NowIndicatorLine />
                            )}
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
                                "group flex cursor-pointer items-center gap-3 rounded-control px-2.5 py-2 transition hover:bg-muted/60",
                                entry.isDeclined && "opacity-70",
                              )}
                            >
                              <div className="flex w-4 shrink-0 items-center justify-center">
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
                                    className="h-4 w-4"
                                    style={{ color: entry.color }}
                                  />
                                ) : entry.isTask ? (
                                  <Circle
                                    aria-hidden="true"
                                    className="h-4 w-4"
                                    style={{ color: entry.color }}
                                  />
                                ) : (
                                  <span
                                    aria-hidden="true"
                                    className="h-2.5 w-2.5 rounded-full"
                                    style={{ backgroundColor: entry.color }}
                                  />
                                )}
                              </div>

                              <span className="w-24 shrink-0 text-xs font-medium tabular-nums text-muted-foreground sm:w-28">
                                {entry.timeLabel}
                              </span>

                              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2.5 gap-y-1">
                                <span
                                  className={cn(
                                    "min-w-0 truncate text-sm font-medium text-foreground",
                                    isStrike &&
                                      "line-through text-muted-foreground",
                                  )}
                                >
                                  {entry.title}
                                </span>

                                {entry.hasConference && (
                                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                                    <Video className="h-3 w-3" />
                                    Meet
                                  </span>
                                )}

                                {entry.location && (
                                  <span className="inline-flex max-w-[180px] shrink-0 items-center gap-1 truncate text-xs text-muted-foreground">
                                    <MapPin className="h-3 w-3 shrink-0" />
                                    <span className="truncate">
                                      {entry.location}
                                    </span>
                                  </span>
                                )}

                                {entry.calendarName && (
                                  <span className="hidden shrink-0 text-[11px] text-muted-foreground/80 @min-[700px]/calendar-canvas:inline">
                                    {entry.calendarName}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                      {showNowAtEnd && <NowIndicatorLine />}
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
});
