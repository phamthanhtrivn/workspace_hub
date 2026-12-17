import { Temporal } from "temporal-polyfill";
import { getDisplayTimezone, zonedDateKey } from "@/lib/timezone";
import { CALENDAR_CUSTOM_VIEWS } from "../types/calendar.constants";
import type { CalendarEventFilters } from "../types/calendar.types";

export type CustomCalendarViewType =
  (typeof CALENDAR_CUSTOM_VIEWS)[keyof typeof CALENDAR_CUSTOM_VIEWS];

export function isCustomCalendarView(
  view: string,
): view is CustomCalendarViewType {
  return (
    view === CALENDAR_CUSTOM_VIEWS.YEAR ||
    view === CALENDAR_CUSTOM_VIEWS.SCHEDULE
  );
}

export function toCalendarAnchorDate(
  date: Date | string = new Date(),
  timeZone = getDisplayTimezone(),
): Date {
  const key = zonedDateKey(date, timeZone);
  return new Date(`${key}T12:00:00`);
}

export function getPlainDateInZone(
  date: Date | string,
  timeZone = getDisplayTimezone(),
): Temporal.PlainDate {
  return Temporal.PlainDate.from(zonedDateKey(date, timeZone));
}

export function getCustomViewRangeAndTitle(
  view: CustomCalendarViewType,
  anchorDate: Date,
  timeZone = getDisplayTimezone(),
): CalendarEventFilters & { title: string } {
  const plainDate = getPlainDateInZone(anchorDate, timeZone);

  if (view === CALENDAR_CUSTOM_VIEWS.YEAR) {
    const startDate = Temporal.PlainDate.from({
      year: plainDate.year,
      month: 1,
      day: 1,
    });
    const nextYearStart = Temporal.PlainDate.from({
      year: plainDate.year + 1,
      month: 1,
      day: 1,
    });
    const startInstant = startDate.toZonedDateTime(timeZone).toInstant();
    // Subtract 1ms so leap years stay strictly within the 366-day API limit even across DST transitions.
    const endInstant = Temporal.Instant.fromEpochMilliseconds(
      nextYearStart.toZonedDateTime(timeZone).toInstant().epochMilliseconds - 1,
    );

    return {
      startAt: startInstant.toString({ smallestUnit: "millisecond" }),
      endAt: endInstant.toString({ smallestUnit: "millisecond" }),
      title: String(plainDate.year),
    };
  }

  const monthStart = Temporal.PlainDate.from({
    year: plainDate.year,
    month: plainDate.month,
    day: 1,
  });
  const nextMonthStart = monthStart.add({ months: 1 });
  const startInstant = monthStart.toZonedDateTime(timeZone).toInstant();
  const endInstant = Temporal.Instant.fromEpochMilliseconds(
    nextMonthStart.toZonedDateTime(timeZone).toInstant().epochMilliseconds - 1,
  );
  const title = new Intl.DateTimeFormat("en", {
    month: "long",
    year: "numeric",
    timeZone,
  }).format(new Date(startInstant.epochMilliseconds));

  return {
    startAt: startInstant.toString({ smallestUnit: "millisecond" }),
    endAt: endInstant.toString({ smallestUnit: "millisecond" }),
    title,
  };
}

export function shiftAnchorDateForCustomView(
  view: CustomCalendarViewType,
  anchorDate: Date,
  direction: "prev" | "next" | "today",
  timeZone = getDisplayTimezone(),
): Date {
  if (direction === "today") {
    return toCalendarAnchorDate(new Date(), timeZone);
  }

  const plainDate = getPlainDateInZone(anchorDate, timeZone);
  const step = direction === "next" ? 1 : -1;

  if (view === CALENDAR_CUSTOM_VIEWS.YEAR) {
    const target = plainDate.add({ years: step });
    return new Date(`${target.toString()}T12:00:00`);
  }

  const targetMonth = Temporal.PlainDate.from({
    year: plainDate.year,
    month: plainDate.month,
    day: 1,
  }).add({ months: step });
  return new Date(`${targetMonth.toString()}T12:00:00`);
}
