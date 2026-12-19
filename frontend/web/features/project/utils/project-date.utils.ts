import { Temporal } from "temporal-polyfill";
import { getDateRangeErrors, getTodayDateValue as getToday } from "@/lib/date-range";
import { getDisplayTimezone } from "@/lib/timezone";
import { ProjectStatus } from "@/features/project/types/project";

const PROJECT_DUE_SOON_DAYS = 7;

export function getTodayDateValue(now = new Date()): string {
  return getToday(now, getDisplayTimezone());
}

export function formatProjectDate(value?: string | null): string {
  if (!value) return "—";
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) {
    return `${match[3]}/${match[2]}/${match[1]}`;
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "—";
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: getDisplayTimezone(),
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(parsed);
}

export function isProjectDueSoon(
  dueDate?: string | null,
  status?: ProjectStatus,
  archived?: boolean,
  now = new Date(),
): boolean {
  if (
    !dueDate ||
    archived ||
    status === ProjectStatus.COMPLETED ||
    status === ProjectStatus.ARCHIVED
  ) {
    return false;
  }
  const dueKey = dueDate.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dueKey)) return false;

  const todayKey = getTodayDateValue(now);
  const windowEnd = new Date(`${todayKey}T00:00:00.000Z`);
  windowEnd.setUTCDate(windowEnd.getUTCDate() + PROJECT_DUE_SOON_DAYS);
  const windowEndKey = windowEnd.toISOString().slice(0, 10);

  return dueKey >= todayKey && dueKey <= windowEndKey;
}

export function getCreateProjectDateErrors(
  startDate: string,
  dueDate: string,
  today: string,
): { startDate?: string; dueDate?: string } {
  const errors = getDateRangeErrors({ start: startDate, end: dueDate, today, mode: "create", dateOnly: true });
  return { startDate: errors.start, dueDate: errors.end };
}

function extractDateKey(value?: string | null): string {
  if (!value) return "";
  const match = value.match(/^(\d{4}-\d{2}-\d{2})/);

  return match ? match[1] : "";
}

export function getTaskProjectDateBounds(
  projectStartDate?: string | null,
  projectDueDate?: string | null,
  dateOnly = true,
): { min?: string; max?: string } {
  const startKey = extractDateKey(projectStartDate);
  const endKey = extractDateKey(projectDueDate);

  return {
    min: startKey ? (dateOnly ? startKey : `${startKey}T00:00`) : undefined,
    max: endKey ? (dateOnly ? endKey : `${endKey}T23:59`) : undefined,
  };
}

export function getTaskProjectDateErrors({
  start,
  end,
  projectStartDate,
  projectDueDate,
}: {
  start?: string | null;
  end?: string | null;
  projectStartDate?: string | null;
  projectDueDate?: string | null;
}): { start?: string; end?: string } {
  const projectStartKey = extractDateKey(projectStartDate);
  const projectEndKey = extractDateKey(projectDueDate);
  const startKey = extractDateKey(start);
  const endKey = extractDateKey(end);
  const errors: { start?: string; end?: string } = {};

  if (projectStartKey) {
    if (startKey && startKey < projectStartKey) {
      errors.start = `Must be on or after project start date (${formatProjectDate(projectStartKey)}).`;
    }
    if (endKey && endKey < projectStartKey) {
      errors.end = `Must be on or after project start date (${formatProjectDate(projectStartKey)}).`;
    }
  }

  if (projectEndKey) {
    if (startKey && startKey > projectEndKey) {
      errors.start = `Must be on or before project end date (${formatProjectDate(projectEndKey)}).`;
    }
    if (endKey && endKey > projectEndKey) {
      errors.end = `Must be on or before project end date (${formatProjectDate(projectEndKey)}).`;
    }
  }

  return errors;
}

export type TaskDatePreset =
  | ""
  | "TODAY"
  | "THIS_WEEK"
  | "NEXT_WEEK"
  | "LAST_WEEK"
  | "THIS_MONTH"
  | "CUSTOM";

export const TASK_DATE_PRESET_OPTIONS: Array<{
  value: Exclude<TaskDatePreset, "CUSTOM">;
  label: string;
}> = [
  { value: "", label: "All Time" },
  { value: "TODAY", label: "Today" },
  { value: "THIS_WEEK", label: "This Week" },
  { value: "NEXT_WEEK", label: "Next Week" },
  { value: "LAST_WEEK", label: "Last Week" },
  { value: "THIS_MONTH", label: "This Month" },
];

export function getTaskDatePresetRange(
  preset: Exclude<TaskDatePreset, "CUSTOM">,
  todayKey = getTodayDateValue(),
): { dateFrom: string; dateTo: string } {
  if (!preset) return { dateFrom: "", dateTo: "" };
  const today = Temporal.PlainDate.from(todayKey);
  if (preset === "TODAY") {
    return { dateFrom: todayKey, dateTo: todayKey };
  }
  const monday = today.subtract({ days: today.dayOfWeek - 1 });
  if (preset === "THIS_WEEK") {
    return {
      dateFrom: monday.toString(),
      dateTo: monday.add({ days: 6 }).toString(),
    };
  }
  if (preset === "NEXT_WEEK") {
    const nextMonday = monday.add({ days: 7 });
    return {
      dateFrom: nextMonday.toString(),
      dateTo: nextMonday.add({ days: 6 }).toString(),
    };
  }
  if (preset === "LAST_WEEK") {
    const prevMonday = monday.subtract({ days: 7 });
    return {
      dateFrom: prevMonday.toString(),
      dateTo: prevMonday.add({ days: 6 }).toString(),
    };
  }
  const firstDay = today.with({ day: 1 });
  const lastDay = today.with({ day: today.daysInMonth });
  return {
    dateFrom: firstDay.toString(),
    dateTo: lastDay.toString(),
  };
}

export function detectTaskDatePreset(
  dateFrom: string,
  dateTo: string,
  todayKey = getTodayDateValue(),
): TaskDatePreset {
  if (!dateFrom && !dateTo) return "";
  for (const option of TASK_DATE_PRESET_OPTIONS) {
    if (!option.value) continue;
    const range = getTaskDatePresetRange(option.value, todayKey);
    if (range.dateFrom === dateFrom && range.dateTo === dateTo) {
      return option.value;
    }
  }
  return "CUSTOM";
}
