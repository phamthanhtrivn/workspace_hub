"use client";

import { DatesSetArg, DayHeaderContentArg } from "@fullcalendar/core";
import dayGridPlugin from "@fullcalendar/daygrid";
import interactionPlugin, { DateClickArg } from "@fullcalendar/interaction";
import FullCalendar from "@fullcalendar/react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";

import {
  getMiniCalendarWeekdayLabel,
  isSameDate,
} from "../../utils/calendar-date.utils";
import { useAccountTimezone } from "@/features/user-setting/hooks/use-account-timezone";
import { zonedDateKey } from "@/lib/timezone";

export const MiniCalendar = memo(function MiniCalendar({
  currentDate,
  selectedDate,
  eventDates,
  onSelectDate,
}: {
  currentDate: Date;
  selectedDate: Date | null;
  eventDates?: Set<string>;
  onSelectDate: (date: Date) => void;
}) {
  const timeZone = useAccountTimezone();

  const miniCalendarRef = useRef<FullCalendar | null>(null);
  const [visibleDate, setVisibleDate] = useState(currentDate);

  const title = useMemo(
    () =>
      new Intl.DateTimeFormat("en", {
        month: "long",
        year: "numeric",
      }).format(visibleDate),
    [visibleDate],
  );

  useEffect(() => {
    const api = miniCalendarRef.current?.getApi();
    if (!api || isSameDate(api.getDate(), currentDate)) return;

    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      const currentApi = miniCalendarRef.current?.getApi();
      if (!currentApi || isSameDate(currentApi.getDate(), currentDate)) return;
      currentApi.gotoDate(currentDate);
      setVisibleDate(currentDate);
    });

    return () => {
      cancelled = true;
    };
  }, [currentDate]);

  const move = useCallback((direction: "prev" | "next") => {
    const api = miniCalendarRef.current?.getApi();
    if (!api) return;

    queueMicrotask(() => {
      if (direction === "prev") api.prev();
      if (direction === "next") api.next();
      setVisibleDate(api.getDate());
    });
  }, []);

  const handleDatesSet = useCallback((arg: DatesSetArg) => {
    setVisibleDate(arg.view.currentStart);
  }, []);

  const handleDateClick = useCallback(
    (arg: DateClickArg) => {
      onSelectDate(arg.date);
    },
    [onSelectDate],
  );

  const renderDayHeader = useCallback(
    (arg: DayHeaderContentArg) => getMiniCalendarWeekdayLabel(arg.date, "en"),
    [],
  );

  const dayCellClassNames = useCallback(
    (arg: { date: Date }) => {
      const classes: string[] = [];
      if (isSameDate(arg.date, selectedDate)) {
        classes.push("is-selected-date");
      }
      if (eventDates?.has(zonedDateKey(arg.date, timeZone))) {
        classes.push("has-mini-event");
      }

      return classes;
    },
    [eventDates, selectedDate, timeZone],
  );

  return (
    <div className="calendar-mini-shell mx-3.5 my-2 rounded-panel border border-border bg-muted/30 p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="truncate text-xs font-bold capitalize text-foreground">
          {title}
        </h2>
        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={() => move("prev")}
            className="grid h-7 w-7 cursor-pointer place-items-center rounded-control text-muted-foreground transition hover:bg-muted hover:text-foreground"
            aria-label="Previous"
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={() => move("next")}
            className="grid h-7 w-7 cursor-pointer place-items-center rounded-control text-muted-foreground transition hover:bg-muted hover:text-foreground"
            aria-label="Next"
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </div>

      <FullCalendar
        ref={miniCalendarRef}
        plugins={[dayGridPlugin, interactionPlugin]}
        initialView="dayGridMonth"
        initialDate={currentDate}
        now={zonedDateKey(new Date(), timeZone)}
        locale="en"
        firstDay={1}
        headerToolbar={false}
        height="auto"
        fixedWeekCount={false}
        showNonCurrentDates
        dayHeaderContent={renderDayHeader}
        events={[]}
        datesSet={handleDatesSet}
        dateClick={handleDateClick}
        dayCellClassNames={dayCellClassNames}
      />
    </div>
  );
});
