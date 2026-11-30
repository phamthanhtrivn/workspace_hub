import type { EventInput } from "@fullcalendar/core";
import { Temporal } from "temporal-polyfill";
import type { Task } from "@/features/project/types/project";
import { getDisplayTimezone, zonedDateKey } from "@/lib/timezone";
import { CALENDAR_DEFAULT_EVENT_COLOR } from "../types/calendar.constants";
import { CalendarEvent, EventSourceType } from "../types/calendar.types";

export interface CalendarDayEntry {
  id: string;
  dateKey: string;
  title: string;
  allDay: boolean;
  startMinute: number;
  endMinute: number;
  timeLabel: string;
  color: string;
  calendarName?: string;
  location?: string | null;
  hasConference: boolean;
  isTask: boolean;
  isProjectTask: boolean;
  isCompleted: boolean;
  isDeclined: boolean;
  canToggleTask: boolean;
  model?: CalendarEvent;
  projectTask?: Task;
  rawEvent: EventInput;
}

export interface YearMonthCell {
  dateKey: string;
  day: number;
  inMonth: boolean;
}

export interface YearMonthData {
  year: number;
  month: number; // 1..12
  label: string;
  cells: YearMonthCell[];
}

export interface ScheduleDayGroup {
  dateKey: string;
  dayNumber: string;
  monthWeekdayLabel: string;
  isToday: boolean;
  entries: CalendarDayEntry[];
}

function formatTime24(instant: Temporal.Instant, timeZone: string): string {
  const zdt = instant.toZonedDateTimeISO(timeZone);
  return `${String(zdt.hour).padStart(2, "0")}:${String(zdt.minute).padStart(2, "0")}`;
}

function parsePlainDateSafe(value: unknown): Temporal.PlainDate | null {
  if (typeof value !== "string" || !value) return null;
  const datePart = value.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(datePart)) return null;
  try {
    return Temporal.PlainDate.from(datePart);
  } catch {
    return null;
  }
}

function resolveDateRangeForEvent(
  event: EventInput,
  timeZone: string,
): {
  startKey: string;
  endKey: string;
  startInstant: Temporal.Instant | null;
  endInstant: Temporal.Instant | null;
} | null {
  if (!event.start) return null;

  if (event.allDay) {
    const startPlain =
      parsePlainDateSafe(event.start) ??
      Temporal.PlainDate.from(
        zonedDateKey(event.start as string | Date, timeZone),
      );
    const rawEndPlain = event.end
      ? (parsePlainDateSafe(event.end) ??
        Temporal.PlainDate.from(
          zonedDateKey(event.end as string | Date, timeZone),
        ))
      : startPlain.add({ days: 1 });

    // FullCalendar allDay end is exclusive; subtract 1 day for inclusive last day.
    const inclusiveEndPlain =
      Temporal.PlainDate.compare(rawEndPlain, startPlain) > 0
        ? rawEndPlain.subtract({ days: 1 })
        : startPlain;

    return {
      startKey: startPlain.toString(),
      endKey: inclusiveEndPlain.toString(),
      startInstant: null,
      endInstant: null,
    };
  }

  const startDate =
    event.start instanceof Date ? event.start : new Date(String(event.start));
  if (Number.isNaN(startDate.getTime())) return null;

  const endDate = event.end
    ? event.end instanceof Date
      ? event.end
      : new Date(String(event.end))
    : startDate;
  const validEndDate = Number.isNaN(endDate.getTime()) ? startDate : endDate;

  const startInstant = Temporal.Instant.from(startDate.toISOString());
  const endInstant = Temporal.Instant.from(validEndDate.toISOString());
  const startKey = startInstant
    .toZonedDateTimeISO(timeZone)
    .toPlainDate()
    .toString();

  // If a timed event ends exactly at 00:00:00 of the next day, treat previous day as its last day.
  const adjustedEndInstant =
    endInstant.epochMilliseconds > startInstant.epochMilliseconds
      ? Temporal.Instant.fromEpochMilliseconds(endInstant.epochMilliseconds - 1)
      : startInstant;
  const endKey = adjustedEndInstant
    .toZonedDateTimeISO(timeZone)
    .toPlainDate()
    .toString();

  return {
    startKey,
    endKey: endKey < startKey ? startKey : endKey,
    startInstant,
    endInstant,
  };
}

export function groupCalendarEventsByDateKey(
  events: EventInput[],
  timeZone = getDisplayTimezone(),
  filterStartKey?: string,
  filterEndKey?: string,
): Map<string, CalendarDayEntry[]> {
  const grouped = new Map<string, CalendarDayEntry[]>();

  for (const event of events) {
    const resolved = resolveDateRangeForEvent(event, timeZone);
    if (!resolved) continue;

    const { startKey, endKey, startInstant, endInstant } = resolved;
    const clampedStartKey =
      filterStartKey && filterStartKey > startKey ? filterStartKey : startKey;
    const clampedEndKey =
      filterEndKey && filterEndKey < endKey ? filterEndKey : endKey;
    if (clampedEndKey < clampedStartKey) continue;

    const extended = (event.extendedProps ?? {}) as Record<string, unknown>;
    const model = extended.model as CalendarEvent | undefined;
    const projectTask = extended.projectTask as Task | undefined;
    const isTask =
      extended.sourceType === EventSourceType.TASK || Boolean(projectTask);
    const isProjectTask = Boolean(projectTask);
    const isCompleted = isTask && Boolean(extended.completedAt);
    const isDeclined = Boolean(extended.isDeclined);
    const canToggleTask =
      isTask && !isProjectTask && Boolean(model?.permissions?.canManage);
    const color = String(
      event.backgroundColor ||
        extended.eventColor ||
        extended.calendarColor ||
        CALENDAR_DEFAULT_EVENT_COLOR,
    );

    let cursor = Temporal.PlainDate.from(clampedStartKey);
    const limit = Temporal.PlainDate.from(clampedEndKey);

    while (Temporal.PlainDate.compare(cursor, limit) <= 0) {
      const dateKey = cursor.toString();
      let allDayForDay = Boolean(event.allDay);
      let startMinute = 0;
      let endMinute = 24 * 60;
      let timeLabel = "All day";

      if (!allDayForDay && startInstant && endInstant) {
        const startsBeforeDay = dateKey > startKey;
        const endsAfterDay = dateKey < endKey;

        if (startsBeforeDay && endsAfterDay) {
          allDayForDay = true;
          timeLabel = "All day";
        } else {
          const startZdt = startInstant.toZonedDateTimeISO(timeZone);
          const endZdt = endInstant.toZonedDateTimeISO(timeZone);
          startMinute = startsBeforeDay
            ? 0
            : startZdt.hour * 60 + startZdt.minute;
          endMinute = endsAfterDay ? 24 * 60 : endZdt.hour * 60 + endZdt.minute;

          if (startsBeforeDay) {
            timeLabel = `Until ${formatTime24(endInstant, timeZone)}`;
          } else if (endsAfterDay) {
            timeLabel = `From ${formatTime24(startInstant, timeZone)}`;
          } else if (
            endInstant.epochMilliseconds <= startInstant.epochMilliseconds
          ) {
            timeLabel = formatTime24(startInstant, timeZone);
          } else {
            timeLabel = `${formatTime24(startInstant, timeZone)} – ${formatTime24(endInstant, timeZone)}`;
          }
        }
      }

      const entry: CalendarDayEntry = {
        id: `${String(event.id ?? event.title ?? "item")}:${dateKey}`,
        dateKey,
        title: String(event.title || "(No title)"),
        allDay: allDayForDay,
        startMinute,
        endMinute,
        timeLabel,
        color: isDeclined ? "var(--muted-foreground)" : color,
        calendarName: model?.calendar?.name ?? undefined,
        location: (extended.location as string | null | undefined) ?? model?.location ?? null,
        hasConference: Boolean(model?.conference?.enabled),
        isTask,
        isProjectTask,
        isCompleted,
        isDeclined,
        canToggleTask,
        model,
        projectTask,
        rawEvent: event,
      };

      const bucket = grouped.get(dateKey);
      if (bucket) {
        bucket.push(entry);
      } else {
        grouped.set(dateKey, [entry]);
      }

      cursor = cursor.add({ days: 1 });
    }
  }

  for (const entries of grouped.values()) {
    entries.sort((a, b) => {
      if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
      if (a.startMinute !== b.startMinute) return a.startMinute - b.startMinute;
      if (a.endMinute !== b.endMinute) return a.endMinute - b.endMinute;
      return a.title.localeCompare(b.title);
    });
  }

  return grouped;
}

export function buildYearMonthsGrid(year: number): YearMonthData[] {
  const monthFormatter = new Intl.DateTimeFormat("en", { month: "long" });

  return Array.from({ length: 12 }, (_, index) => {
    const month = index + 1;
    const firstOfMonth = Temporal.PlainDate.from({ year, month, day: 1 });
    // Monday-first grid: dayOfWeek is 1 (Mon) .. 7 (Sun).
    const leadingDays = firstOfMonth.dayOfWeek - 1;
    const gridStart = firstOfMonth.subtract({ days: leadingDays });
    const totalNeeded = leadingDays + firstOfMonth.daysInMonth;
    const cellCount = totalNeeded <= 35 ? 35 : 42;

    const cells: YearMonthCell[] = Array.from({ length: cellCount }, (_, i) => {
      const cellDate = gridStart.add({ days: i });
      return {
        dateKey: cellDate.toString(),
        day: cellDate.day,
        inMonth: cellDate.month === month,
      };
    });

    return {
      year,
      month,
      label: monthFormatter.format(new Date(Date.UTC(year, index, 15))),
      cells,
    };
  });
}

export function buildScheduleMonthGroups(
  year: number,
  month: number,
  groupedEvents: Map<string, CalendarDayEntry[]>,
  todayKey: string,
  timeZone = getDisplayTimezone(),
): ScheduleDayGroup[] {
  const monthPrefix = `${year}-${String(month).padStart(2, "0")}-`;
  const monthWeekdayFormatter = new Intl.DateTimeFormat("en", {
    month: "short",
    weekday: "short",
    timeZone,
  });

  const dateKeys = new Set<string>();
  for (const key of groupedEvents.keys()) {
    if (key.startsWith(monthPrefix)) {
      dateKeys.add(key);
    }
  }
  if (todayKey.startsWith(monthPrefix)) {
    dateKeys.add(todayKey);
  }

  const sortedKeys = Array.from(dateKeys).sort();
  return sortedKeys.map((dateKey) => {
    const plain = Temporal.PlainDate.from(dateKey);
    const instantMs = plain
      .toZonedDateTime({ timeZone, plainTime: Temporal.PlainTime.from("12:00") })
      .toInstant().epochMilliseconds;
    const parts = monthWeekdayFormatter.formatToParts(new Date(instantMs));
    const monthShort =
      parts.find((p) => p.type === "month")?.value?.toUpperCase() ?? "";
    const weekdayShort =
      parts.find((p) => p.type === "weekday")?.value?.toUpperCase() ?? "";

    return {
      dateKey,
      dayNumber: String(plain.day),
      monthWeekdayLabel: `${monthShort}, ${weekdayShort}`,
      isToday: dateKey === todayKey,
      entries: groupedEvents.get(dateKey) ?? [],
    };
  });
}

export function getCurrentMinuteInZone(timeZone = getDisplayTimezone()): number {
  const now = Temporal.Now.zonedDateTimeISO(timeZone);
  return now.hour * 60 + now.minute;
}

export { buildYearMonthsGrid as buildYearMonths, Temporal };
