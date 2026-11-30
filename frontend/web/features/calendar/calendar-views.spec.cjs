const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const {
  createSourceLoader,
  repositoryRoot,
} = require("../../../../tests/support/typescript.cjs");

const projectRoot = path.join(repositoryRoot, "frontend/web");
const load = createSourceLoader(projectRoot);

test("CALENDAR_VIEW_OPTIONS and Help shortcuts expose Google Calendar Year and Schedule views", () => {
  const constants = load("features/calendar/types/calendar.constants.ts");
  const shortcuts = load("features/help/constants/help-shortcuts.ts");

  assert.deepEqual(
    constants.CALENDAR_VIEW_OPTIONS.map((item) => item.value),
    ["year", "dayGridMonth", "timeGridWeek", "timeGridDay", "schedule"],
  );
  assert.deepEqual(
    constants.CALENDAR_VIEW_OPTIONS.map((item) => item.label),
    ["Year", "Month", "Week", "Day", "Schedule"],
  );
  assert.equal(shortcuts.CALENDAR_SHORTCUT_VIEWS.a, "schedule");
  assert.equal(shortcuts.CALENDAR_SHORTCUT_VIEWS.y, "year");
});

test("Year and Schedule range helpers respect timezone and stay within 366-day API limit on leap years", () => {
  const {
    getCustomViewRangeAndTitle,
    shiftAnchorDateForCustomView,
  } = load("features/calendar/utils/calendar-view-range.utils.ts");

  // 2024 is a leap year (366 days)
  const leapRange = getCustomViewRangeAndTitle(
    "year",
    new Date("2024-06-15T12:00:00Z"),
    "Asia/Ho_Chi_Minh",
  );
  assert.equal(leapRange.title, "2024");
  const diffDays =
    (Date.parse(leapRange.endAt) - Date.parse(leapRange.startAt)) /
    (24 * 60 * 60 * 1000);
  assert.ok(diffDays > 365 && diffDays <= 366);

  const scheduleRange = getCustomViewRangeAndTitle(
    "schedule",
    new Date("2026-11-18T12:00:00Z"),
    "Asia/Ho_Chi_Minh",
  );
  assert.equal(scheduleRange.title, "November 2026");
  assert.equal(scheduleRange.startAt, "2026-10-31T17:00:00.000Z");
  assert.equal(scheduleRange.endAt, "2026-11-30T16:59:59.999Z");

  const nextYear = shiftAnchorDateForCustomView(
    "year",
    new Date("2026-11-18T12:00:00Z"),
    "next",
    "Asia/Ho_Chi_Minh",
  );
  assert.equal(nextYear.getFullYear(), 2027);

  const prevMonth = shiftAnchorDateForCustomView(
    "schedule",
    new Date("2026-01-15T12:00:00Z"),
    "prev",
    "Asia/Ho_Chi_Minh",
  );
  assert.equal(prevMonth.getFullYear(), 2025);
  assert.equal(prevMonth.getMonth(), 11);
});

test("Agenda helpers sort all-day before timed events, expand multi-day ranges, and keep Today in Schedule view", () => {
  const {
    buildScheduleMonthGroups,
    buildYearMonthsGrid,
    groupCalendarEventsByDateKey,
  } = load("features/calendar/utils/calendar-view-items.utils.ts");

  const months = buildYearMonthsGrid(2026);
  assert.equal(months.length, 12);
  assert.equal(months[0].label, "January");
  assert.equal(months[11].label, "December");
  assert.ok(months.every((m) => m.cells.length === 35 || m.cells.length === 42));

  const grouped = groupCalendarEventsByDateKey(
    [
      {
        id: "timed-late",
        title: "Afternoon sync",
        start: "2026-11-10T07:00:00.000Z", // 14:00 ICT
        end: "2026-11-10T08:00:00.000Z",
        allDay: false,
        backgroundColor: "#2563eb",
      },
      {
        id: "all-day-multi",
        title: "Company Retreat",
        start: "2026-11-10",
        end: "2026-11-12", // exclusive -> Nov 10 & Nov 11
        allDay: true,
        backgroundColor: "#16a34a",
      },
      {
        id: "timed-early",
        title: "Morning standup",
        start: "2026-11-10T02:00:00.000Z", // 09:00 ICT
        end: "2026-11-10T02:30:00.000Z",
        allDay: false,
        backgroundColor: "#9333ea",
      },
    ],
    "Asia/Ho_Chi_Minh",
    "2026-11-01",
    "2026-11-30",
  );

  const nov10 = grouped.get("2026-11-10");
  assert.equal(nov10.length, 3);
  assert.deepEqual(
    nov10.map((entry) => entry.title),
    ["Company Retreat", "Morning standup", "Afternoon sync"],
  );
  assert.equal(nov10[0].timeLabel, "All day");
  assert.equal(nov10[1].timeLabel, "09:00 – 09:30");

  assert.equal(grouped.get("2026-11-11").length, 1);
  assert.equal(grouped.get("2026-11-12"), undefined);

  const groups = buildScheduleMonthGroups(
    2026,
    11,
    grouped,
    "2026-11-15",
    "Asia/Ho_Chi_Minh",
  );
  assert.deepEqual(
    groups.map((g) => g.dateKey),
    ["2026-11-10", "2026-11-11", "2026-11-15"],
  );
  assert.equal(groups[2].isToday, true);
  assert.equal(groups[2].entries.length, 0);
});

test("CalendarYearView and CalendarScheduleView render cleanly with Google Calendar structure", () => {
  const { CalendarYearView } = load(
    "features/calendar/components/workspace/calendar-year-view.tsx",
  );
  const { CalendarScheduleView } = load(
    "features/calendar/components/workspace/calendar-schedule-view.tsx",
  );

  const sampleEvents = [
    {
      id: "ev-1",
      title: "Architecture Review",
      start: "2026-11-10T02:00:00.000Z",
      end: "2026-11-10T03:00:00.000Z",
      allDay: false,
      backgroundColor: "#2563eb",
      extendedProps: { calendarColor: "#2563eb" },
    },
  ];

  const yearHtml = renderToStaticMarkup(
    React.createElement(CalendarYearView, {
      currentDate: new Date("2026-11-10T12:00:00Z"),
      selectedDate: new Date("2026-11-10T12:00:00Z"),
      events: sampleEvents,
      timeZone: "Asia/Ho_Chi_Minh",
      loading: false,
      taskCompletionBusy: false,
      onSelectDate: () => {},
      onOpenMonthView: () => {},
      onOpenDayView: () => {},
      onCreateEventOnDate: () => {},
      onSelectEntry: () => {},
      onTaskCompletionToggle: () => {},
    }),
  );
  assert.match(yearHtml, /January/);
  assert.match(yearHtml, /December/);
  assert.match(yearHtml, /data-year-date="2026-11-10"/);

  const scheduleHtml = renderToStaticMarkup(
    React.createElement(CalendarScheduleView, {
      currentDate: new Date("2026-11-10T12:00:00Z"),
      events: sampleEvents,
      timeZone: "Asia/Ho_Chi_Minh",
      loading: false,
      taskCompletionBusy: false,
      onOpenDayView: () => {},
      onCreateEventOnDate: () => {},
      onSelectEntry: () => {},
      onTaskCompletionToggle: () => {},
    }),
  );
  assert.match(scheduleHtml, /Architecture Review/);
  assert.match(scheduleHtml, /09:00 – 10:00/);
  assert.match(scheduleHtml, /NOV, TUE/);
});

test("useCalendarView defers FullCalendar changeView to microtask and handles Year -> Month datesSet without dropping", async () => {
  const originalRaf = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = (cb) => {
    cb(0);
    return 0;
  };
  try {
    let cursor = 0;
    const states = [];
    const refs = [];
    const calls = [];
    const fakeApi = {
      changeView: (view, date) => calls.push(["changeView", view, date]),
      updateSize: () => calls.push(["updateSize"]),
      gotoDate: (date) => calls.push(["gotoDate", date]),
      prev: () => calls.push(["prev"]),
      next: () => calls.push(["next"]),
      today: () => calls.push(["today"]),
      getDate: () => new Date("2026-11-01T00:00:00Z"),
    };

    const { useCalendarView } = load(
      "features/calendar/hooks/use-calendar-view.ts",
      {
        react: {
          ...React,
          useState: (initial) => {
            const idx = cursor++;
            if (!(idx in states)) {
              states[idx] =
                typeof initial === "function" ? initial() : initial;
            }
            return [
              states[idx],
              (next) => {
                states[idx] =
                  typeof next === "function" ? next(states[idx]) : next;
              },
            ];
          },
          useRef: (initial) => {
            const idx = cursor++;
            if (!(idx in refs)) refs[idx] = { current: initial };
            return refs[idx];
          },
          useCallback: (fn) => fn,
          useEffect: () => {},
        },
        "@/features/user-setting/hooks/use-account-timezone": {
          useAccountTimezone: () => "Asia/Ho_Chi_Minh",
        },
        "@fullcalendar/react": { default: () => null },
      },
    );

    const calendarRef = { current: { getApi: () => fakeApi } };
    const viewHook = useCalendarView(calendarRef);

    // Switch to Year view first, then back to Month view
    viewHook.handleViewChange("year");
    viewHook.handleViewChange("dayGridMonth");

    // Must NOT invoke FullCalendar synchronously inside render/handler
    assert.equal(calls.length, 0);

    // After microtask flushes, changeView is called with target date
    await Promise.resolve();
    assert.equal(calls[0][0], "changeView");
    assert.equal(calls[0][1], "dayGridMonth");
    assert.match(calls[0][2], /^\d{4}-\d{2}-\d{2}$/);

    // datesSet fired for Month view must not be dropped by stale activeView closure
    viewHook.handleDatesSet({
      start: new Date("2026-11-01T00:00:00Z"),
      end: new Date("2026-12-01T00:00:00Z"),
      view: {
        type: "dayGridMonth",
        title: "November 2026",
        calendar: fakeApi,
      },
    });
    assert.equal(states[2], "November 2026");
    assert.equal(states[3], "dayGridMonth");
  } finally {
    if (originalRaf === undefined) delete globalThis.requestAnimationFrame;
    else globalThis.requestAnimationFrame = originalRaf;
  }
});

test("MiniCalendar renders plain text dayHeaderContent to avoid FullCalendar flushSync portals", () => {
  const capturedProps = [];
  const { MiniCalendar } = load(
    "features/calendar/components/sidebar/mini-calendar.tsx",
    {
      "@fullcalendar/react": {
        __esModule: true,
        default: (props) => {
          capturedProps.push(props);
          return null;
        },
      },
      "@fullcalendar/daygrid": { __esModule: true, default: {} },
      "@fullcalendar/interaction": { __esModule: true, default: {} },
      "@/features/user-setting/hooks/use-account-timezone": {
        useAccountTimezone: () => "Asia/Ho_Chi_Minh",
      },
    },
  );

  renderToStaticMarkup(
    React.createElement(MiniCalendar, {
      currentDate: new Date("2026-11-10T12:00:00Z"),
      selectedDate: new Date("2026-11-10T12:00:00Z"),
      onSelectDate: () => {},
    }),
  );

  assert.equal(capturedProps.length, 1);
  const headerResult = capturedProps[0].dayHeaderContent({
    date: new Date("2026-11-09T12:00:00Z"),
  });
  assert.equal(typeof headerResult, "string");
});
