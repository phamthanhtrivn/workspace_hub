export const PROJECT_LIST_PAGE_SIZE = 10;

export const PROJECT_DATE_TIME_ZONE = 'Asia/Ho_Chi_Minh';

export const PROJECT_DUE_SOON_WINDOW_DAYS = 7;

export function formatHoChiMinhDateKey(date: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: PROJECT_DATE_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

export function toHoChiMinhDateStart(date: Date = new Date()): Date {
  return new Date(`${formatHoChiMinhDateKey(date)}T00:00:00.000Z`);
}

export const PROJECT_DATE_MESSAGES = {
  startDateInPast: 'Start date must be today or later.',
  startDateMustBeToday: 'Start date must be today.',
  startDateRequiredForEndDate: 'Select a start date first.',
  endDateInPast: 'End date must be today or later.',
  invalidDateRange: 'Start date cannot be after due date',
  taskBeforeProjectStart: 'Task dates must be on or after the project start date.',
  taskAfterProjectEnd: 'Task dates must be on or before the project end date.',
} as const;
