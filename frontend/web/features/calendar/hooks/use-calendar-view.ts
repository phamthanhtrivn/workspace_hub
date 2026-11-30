"use client";

import { CalendarApi, DatesSetArg } from "@fullcalendar/core";
import FullCalendar from "@fullcalendar/react";
import { RefObject, useCallback, useEffect, useRef, useState } from "react";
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
  const activeViewRef = useRef<string>(CALENDAR_INITIAL_VIEW);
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
      if (isCustomCalendarView(activeViewRef.current)) return;
      setRange({
        startAt: arg.start.toISOString(),
        endAt: arg.end.toISOString(),
      });
      setTitle(arg.view.title);
      activeViewRef.current = arg.view.type;
      setActiveView(arg.view.type);
      setCurrentDate(toCalendarAnchorDate(arg.view.calendar.getDate(), timeZone));
      setCalendarApi(calendarRef.current?.getApi() ?? null);
    },
    [calendarRef, timeZone],
  );

  const scheduleFullCalendarViewChange = useCallback(
    (view: string, date: Date) => {
      const dateKey = formatLocalDateKey(date);
      queueMicrotask(() => {
        const api = calendarApi ?? calendarRef.current?.getApi();
        if (!api) return;
        api.changeView(view, dateKey);
        requestAnimationFrame(() => api.updateSize());
      });
    },
    [calendarApi, calendarRef],
  );

  const handleViewChange = useCallback(
    (view: string) => {
      activeViewRef.current = view;
      if (isCustomCalendarView(view)) {
        setActiveView(view);
        syncCustomViewState(view, currentDate);
        return;
      }

      setActiveView(view);
      scheduleFullCalendarViewChange(view, currentDate);
    },
    [currentDate, scheduleFullCalendarViewChange, syncCustomViewState],
  );

  const navigateToViewOnDate = useCallback(
    (view: string, date: Date) => {
      const anchor = toCalendarAnchorDate(date, timeZone);
      activeViewRef.current = view;
      setSelectedDate(anchor);
      setCurrentDate(anchor);

      if (isCustomCalendarView(view)) {
        setActiveView(view);
        syncCustomViewState(view, anchor);
        return;
      }

      setActiveView(view);
      scheduleFullCalendarViewChange(view, anchor);
    },
    [scheduleFullCalendarViewChange, syncCustomViewState, timeZone],
  );

  const handleCalendarNavigate = useCallback(
    (direction: "prev" | "next" | "today") => {
      const currentView = activeViewRef.current;
      if (isCustomCalendarView(currentView)) {
        const nextAnchor = shiftAnchorDateForCustomView(
          currentView,
          currentDate,
          direction,
          timeZone,
        );
        if (direction === "today") {
          setSelectedDate(nextAnchor);
        }
        syncCustomViewState(currentView, nextAnchor);
        return;
      }

      if (direction === "today") {
        const today = toCalendarAnchorDate(new Date(), timeZone);
        setSelectedDate(today);
        setCurrentDate(today);
      }

      queueMicrotask(() => {
        const api = calendarApi ?? calendarRef.current?.getApi();
        if (!api) return;
        if (direction === "prev") api.prev();
        else if (direction === "next") api.next();
        else api.today();
      });
    },
    [calendarApi, calendarRef, currentDate, syncCustomViewState, timeZone],
  );

  const handleMiniCalendarDateSelect = useCallback(
    (date: Date) => {
      const anchor = toCalendarAnchorDate(date, timeZone);
      setSelectedDate(anchor);
      setCurrentDate(anchor);

      const currentView = activeViewRef.current;
      if (isCustomCalendarView(currentView)) {
        syncCustomViewState(currentView, anchor);
        return;
      }

      const dateKey = formatLocalDateKey(anchor);
      queueMicrotask(() => {
        const api = calendarApi ?? calendarRef.current?.getApi();
        api?.gotoDate(dateKey);
      });
    },
    [calendarApi, calendarRef, syncCustomViewState, timeZone],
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
