"use client";

import { CalendarApi, DatesSetArg } from "@fullcalendar/core";
import FullCalendar from "@fullcalendar/react";
import { RefObject, useCallback, useEffect, useState } from "react";
import { CALENDAR_INITIAL_VIEW } from "../types/calendar.constants";
import { createInitialCalendarRange } from "../utils/calendar-event.utils";
import { formatLocalDateKey } from "../utils/calendar-date.utils";
import {
  getCustomViewRangeAndTitle,
  isCustomCalendarView,
  shiftAnchorDateForCustomView,
  toCalendarAnchorDate,
} from "../utils/calendar-view-range.utils";
import { useAccountTimezone } from "@/features/user-setting/hooks/use-account-timezone";

export function useCalendarView(calendarRef: RefObject<FullCalendar | null>) {
  const timeZone = useAccountTimezone();
  const [calendarApi, setCalendarApi] = useState<CalendarApi | null>(null);
  const [range, setRange] = useState(createInitialCalendarRange);
  const [title, setTitle] = useState("");
  const [activeView, setActiveView] = useState<string>(CALENDAR_INITIAL_VIEW);
  const [currentDate, setCurrentDate] = useState(() =>
    toCalendarAnchorDate(new Date(), timeZone),
  );
  const [selectedDate, setSelectedDate] = useState<Date | null>(() =>
    toCalendarAnchorDate(new Date(), timeZone),
  );

  const syncCustomViewState = useCallback(
    (view: "year" | "schedule", anchorDate: Date) => {
      const next = getCustomViewRangeAndTitle(view, anchorDate, timeZone);
      setRange({ startAt: next.startAt, endAt: next.endAt });
      setTitle(next.title);
      setCurrentDate(anchorDate);
    },
    [timeZone],
  );

  useEffect(() => {
    if (!isCustomCalendarView(activeView)) return;
    syncCustomViewState(activeView, currentDate);
  }, [activeView, currentDate, syncCustomViewState]);

  const handleDatesSet = useCallback(
    (arg: DatesSetArg) => {
      if (isCustomCalendarView(activeView)) return;
      setRange({
        startAt: arg.start.toISOString(),
        endAt: arg.end.toISOString(),
      });
      setTitle(arg.view.title);
      setActiveView(arg.view.type);
      setCurrentDate(toCalendarAnchorDate(arg.view.calendar.getDate(), timeZone));
      setCalendarApi(calendarRef.current?.getApi() ?? null);
    },
    [activeView, calendarRef, timeZone],
  );

  const handleViewChange = useCallback(
    (view: string) => {
      if (isCustomCalendarView(view)) {
        setActiveView(view);
        syncCustomViewState(view, currentDate);
        return;
      }

      setActiveView(view);
      const api = calendarApi ?? calendarRef.current?.getApi();
      if (!api) return;

      api.gotoDate(formatLocalDateKey(currentDate));
      api.changeView(view);
      requestAnimationFrame(() => api.updateSize());
    },
    [calendarApi, calendarRef, currentDate, syncCustomViewState],
  );

  const navigateToViewOnDate = useCallback(
    (view: string, date: Date) => {
      const anchor = toCalendarAnchorDate(date, timeZone);
      setSelectedDate(anchor);
      setCurrentDate(anchor);

      if (isCustomCalendarView(view)) {
        setActiveView(view);
        syncCustomViewState(view, anchor);
        return;
      }

      setActiveView(view);
      const api = calendarApi ?? calendarRef.current?.getApi();
      if (!api) return;

      api.gotoDate(formatLocalDateKey(anchor));
      api.changeView(view);
      requestAnimationFrame(() => api.updateSize());
    },
    [calendarApi, calendarRef, syncCustomViewState, timeZone],
  );

  const handleCalendarNavigate = useCallback(
    (direction: "prev" | "next" | "today") => {
      if (isCustomCalendarView(activeView)) {
        const nextAnchor = shiftAnchorDateForCustomView(
          activeView,
          currentDate,
          direction,
          timeZone,
        );
        if (direction === "today") {
          setSelectedDate(nextAnchor);
        }
        syncCustomViewState(activeView, nextAnchor);
        return;
      }

      const api = calendarApi ?? calendarRef.current?.getApi();
      if (!api) return;

      if (direction === "prev") api.prev();
      if (direction === "next") api.next();
      if (direction !== "today") return;

      const today = toCalendarAnchorDate(new Date(), timeZone);
      api.today();
      setSelectedDate(today);
      setCurrentDate(today);
    },
    [activeView, calendarApi, calendarRef, currentDate, syncCustomViewState, timeZone],
  );

  const handleMiniCalendarDateSelect = useCallback(
    (date: Date) => {
      const anchor = toCalendarAnchorDate(date, timeZone);
      setSelectedDate(anchor);
      setCurrentDate(anchor);

      if (isCustomCalendarView(activeView)) {
        syncCustomViewState(activeView, anchor);
        return;
      }

      const api = calendarApi ?? calendarRef.current?.getApi();
      api?.gotoDate(formatLocalDateKey(anchor));
    },
    [activeView, calendarApi, calendarRef, syncCustomViewState, timeZone],
  );

  return {
    activeView,
    currentDate,
    handleCalendarNavigate,
    handleDatesSet,
    handleMiniCalendarDateSelect,
    handleViewChange,
    navigateToViewOnDate,
    range,
    selectedDate,
    setSelectedDate,
    title,
  };
}
