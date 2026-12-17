export const POMODORO_COMPLETION_RETRY_MS = 15_000;
export const POMODORO_INTERRUPTED_MINIMUM_SECONDS = 30;

export const POMODORO_SESSION_COPY = {
  saving: "Session finished · Saving…",
  waiting: "Session finished · Waiting to retry",
  retry: "Retry now",
  savingAction: "Saving…",
  pendingHelp:
    "Your session is kept until it is saved. The next timer starts after saving.",
  resetHint: "Stop and reset the current timer",
  skipHint: "Save as skipped and move to the next step",
  saveFailed:
    "Unable to save the session. Your session is kept and will retry automatically.",
  stopFailed:
    "Unable to save the session. It has been paused; please try again.",
  stop: "Stop & save",
  settings: "Timer settings",
  allDay: "All day",
  unscheduled: "Unscheduled",
  historyLoading: "Loading session history…",
  historyFailed: "Unable to load session history. Please try again.",
  dailyStatsRegion: "Daily focus statistics, scroll to view more days",
  cycle: (focus: number, interval: number, next: string, duration: number) =>
    `Focus ${focus}/${interval} · Next: ${next} ${duration}m`,
  duration: (actualSeconds: number, plannedMinutes: number) =>
    `${Math.floor(actualSeconds / 60)}m ${actualSeconds % 60}s actual / ${plannedMinutes}m planned`,
  keep: "Keep current session",
  reset: {
    title: "Reset this session?",
    description:
      "Stop this session and reset the current timer. Time spent is saved as stopped early after at least 30 seconds; shorter sessions are not recorded.",
    confirm: "Save & reset",
  },
  skip: {
    title: "Skip this session?",
    description:
      "Save the time spent as skipped and move to the next step in your cycle.",
    confirm: "Save & skip",
  },
  mode: {
    title: "Change timer mode?",
    description:
      "Stop this session and switch timer mode. Time spent is saved as stopped early after at least 30 seconds; shorter sessions are not recorded.",
    confirm: "Save & change mode",
  },
} as const;
