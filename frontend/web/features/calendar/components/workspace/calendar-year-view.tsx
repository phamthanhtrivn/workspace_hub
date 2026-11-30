"use client";

import { memo, useCallback, useMemo, useState } from "react";
import type { EventInput } from "@fullcalendar/core";
import { LoadingState } from "@/components/ui/loading-state";
import { zonedDateKey } from "@/lib/timezone";
import { cn } from "@/lib/utils";
import type { CalendarEvent } from "../../types/calendar.types";
import {
  buildYearMonthsGrid,
  type CalendarDayEntry,
  groupCalendarEventsByDateKey,
} from "../../utils/calendar-view-items.utils";
import { getPlainDateInZone } from "../../utils/calendar-view-range.utils";
import {
  CalendarYearDayPopover,
  type YearPopoverAnchor,
} from "./calendar-year-day-popover";

const WEEKDAY_INITIALS = ["M", "T", "W", "T", "F", "S", "S"] as const;

interface CalendarYearViewProps {
  currentDate: Date;
  selectedDate: Date | null;
  events: EventInput[];
  timeZone: string;
  loading: boolean;
  taskCompletionBusy: boolean;
  onSelectDate: (date: Date) => void;
  onOpenMonthView: (date: Date) => void;
  onOpenDayView: (date: Date) => void;
  onCreateEventOnDate: (date: Date) => void;
  onSelectEntry: (entry: CalendarDayEntry) => void;
  onTaskCompletionToggle: (event: CalendarEvent) => void;
}

export const CalendarYearView = memo(function CalendarYearView({
  currentDate,
  selectedDate,
  events,
  timeZone,
  loading,
  taskCompletionBusy,
  onSelectDate,
  onOpenMonthView,
  onOpenDayView,
  onCreateEventOnDate,
  onSelectEntry,
  onTaskCompletionToggle,
}: CalendarYearViewProps) {
  const [popoverAnchor, setPopoverAnchor] = useState<YearPopoverAnchor | null>(
    null,
  );

  const plainCurrent = useMemo(
    () => getPlainDateInZone(currentDate, timeZone),
    [currentDate, timeZone],
  );
  const year = plainCurrent.year;
  const todayKey = zonedDateKey(new Date(), timeZone);
  const selectedKey = selectedDate ? zonedDateKey(selectedDate, timeZone) : null;

  const yearStartKey = `${year}-01-01`;
  const yearEndKey = `${year}-12-31`;

  const months = useMemo(() => buildYearMonthsGrid(year), [year]);
  const groupedEvents = useMemo(
    () =>
      groupCalendarEventsByDateKey(events, timeZone, yearStartKey, yearEndKey),
    [events, timeZone, yearStartKey, yearEndKey],
  );

  const activePopoverEntries = useMemo(() => {
    if (!popoverAnchor) return [];
    return groupedEvents.get(popoverAnchor.dateKey) ?? [];
  }, [groupedEvents, popoverAnchor]);

  const handleClosePopover = useCallback(() => {
    setPopoverAnchor(null);
  }, []);

  const handleDayClick = useCallback(
    (dateKey: string, element: HTMLButtonElement) => {
      const targetDate = new Date(`${dateKey}T12:00:00`);
      onSelectDate(targetDate);
      const rect = element.getBoundingClientRect();
      setPopoverAnchor((prev) =>
        prev?.dateKey === dateKey
          ? null
          : {
              dateKey,
              rect: {
                top: rect.top,
                left: rect.left,
                right: rect.right,
                bottom: rect.bottom,
              },
            },
      );
    },
    [onSelectDate],
  );

  const handleOpenDay = useCallback(
    (dateKey: string) => {
      setPopoverAnchor(null);
      onOpenDayView(new Date(`${dateKey}T12:00:00`));
    },
    [onOpenDayView],
  );

  const handleCreateOnDate = useCallback(
    (dateKey: string) => {
      setPopoverAnchor(null);
      onCreateEventOnDate(new Date(`${dateKey}T12:00:00`));
    },
    [onCreateEventOnDate],
  );

  return (
    <div
      data-calendar-year-view
      className="relative min-h-0 min-w-0 flex-1 overflow-y-auto bg-card"
    >
      {loading && (
        <LoadingState
          label="Loading..."
          className="sticky left-1/2 top-3 z-20 mx-auto w-fit rounded-full border border-border bg-card px-4 py-2 text-xs font-semibold text-info-content shadow-panel"
        />
      )}

      <div className="mx-auto grid max-w-[1440px] grid-cols-1 gap-x-6 gap-y-6 p-4 @min-[480px]/calendar-canvas:grid-cols-2 @min-[760px]/calendar-canvas:grid-cols-3 @min-[1120px]/calendar-canvas:grid-cols-4 sm:p-6">
        {months.map((monthData) => (
          <section
            key={monthData.month}
            aria-label={`${monthData.label} ${monthData.year}`}
            className="min-w-0"
          >
            <button
              type="button"
              onClick={() =>
                onOpenMonthView(
                  new Date(
                    `${year}-${String(monthData.month).padStart(2, "0")}-01T12:00:00`,
                  ),
                )
              }
              className="mb-2 inline-flex cursor-pointer items-center rounded px-1.5 py-0.5 text-sm font-semibold text-foreground transition hover:bg-muted"
            >
              {monthData.label}
            </button>

            <div className="grid grid-cols-7 text-center">
              {WEEKDAY_INITIALS.map((weekday, idx) => (
                <span
                  key={`${monthData.month}-wd-${idx}`}
                  className="py-1 text-[11px] font-medium text-muted-foreground"
                >
                  {weekday}
                </span>
              ))}

              {monthData.cells.map((cell) => {
                const isToday = cell.inMonth && cell.dateKey === todayKey;
                const isSelected =
                  cell.inMonth &&
                  (popoverAnchor?.dateKey === cell.dateKey ||
                    selectedKey === cell.dateKey);
                const dayEntries = cell.inMonth
                  ? groupedEvents.get(cell.dateKey) ?? []
                  : [];
                const dotColors: string[] = [];
                for (const entry of dayEntries) {
                  if (!dotColors.includes(entry.color)) {
                    dotColors.push(entry.color);
                  }
                  if (dotColors.length >= 3) break;
                }

                return (
                  <div
                    key={`${monthData.month}-${cell.dateKey}`}
                    className="flex flex-col items-center py-0.5"
                  >
                    <button
                      type="button"
                      data-year-date={cell.inMonth ? cell.dateKey : undefined}
                      onClick={(e) => handleDayClick(cell.dateKey, e.currentTarget)}
                      onDoubleClick={() => handleOpenDay(cell.dateKey)}
                      aria-label={`${cell.dateKey}${dayEntries.length > 0 ? `, ${dayEntries.length} items` : ""}`}
                      className={cn(
                        "flex h-7 w-7 cursor-pointer items-center justify-center rounded-full text-xs tabular-nums transition",
                        !cell.inMonth &&
                          "text-muted-foreground/40 hover:bg-muted/50",
                        cell.inMonth &&
                          !isToday &&
                          !isSelected &&
                          "text-foreground hover:bg-muted",
                        isSelected &&
                          !isToday &&
                          "bg-primary/15 font-semibold text-primary ring-1 ring-primary/40",
                        isToday &&
                          "bg-primary font-semibold text-primary-foreground hover:bg-primary/90",
                      )}
                    >
                      {cell.day}
                    </button>

                    <div
                      aria-hidden="true"
                      className="mt-0.5 flex h-1.5 items-center justify-center gap-0.5"
                    >
                      {dotColors.map((color, idx) => (
                        <span
                          key={`${cell.dateKey}-dot-${idx}`}
                          className="h-1 w-1 rounded-full"
                          style={{ backgroundColor: color }}
                        />
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        ))}
      </div>

      <CalendarYearDayPopover
        anchor={popoverAnchor}
        entries={activePopoverEntries}
        todayKey={todayKey}
        timeZone={timeZone}
        taskCompletionBusy={taskCompletionBusy}
        onClose={handleClosePopover}
        onOpenDayView={handleOpenDay}
        onCreateEvent={handleCreateOnDate}
        onSelectEntry={onSelectEntry}
        onTaskCompletionToggle={onTaskCompletionToggle}
      />
    </div>
  );
});
