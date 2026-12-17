import { ALERT_SOUND, type AlertSoundSrc } from "../constants/notification-alert.constants";

let audioUnlocked = false;

export function installNotificationAudioUnlock(): () => void {
  if (
    audioUnlocked ||
    typeof window === "undefined" ||
    typeof Audio === "undefined"
  ) {
    return () => undefined;
  }

  const cleanup = () => {
    window.removeEventListener("pointerdown", unlock, true);
    window.removeEventListener("keydown", unlock, true);
  };

  const unlock = () => {
    if (audioUnlocked) {
      cleanup();
      return;
    }

    try {
      // Unlock every alert sound with the same user gesture.
      const unlocking = Object.values(ALERT_SOUND).map((src) => {
        const audio = new Audio(src);
        audio.muted = true;
        const playPromise = audio.play();
        if (!playPromise || typeof playPromise.then !== "function") {
          return Promise.resolve();
        }
        return playPromise.then(() => {
          audio.pause();
          audio.currentTime = 0;
        });
      });
      void Promise.all(unlocking)
        .then(() => {
          audioUnlocked = true;
          cleanup();
        })
        .catch(() => {
          // Keep listeners active until a valid user gesture succeeds.
        });
    } catch {
      // Ignore environments without HTMLAudioElement playback support.
    }
  };

  window.addEventListener("pointerdown", unlock, { capture: true, passive: true });
  window.addEventListener("keydown", unlock, { capture: true, passive: true });

  return cleanup;
}

function playAlertSound(src: AlertSoundSrc) {
  const audio = new Audio(src);
  audio.play().catch((error) => {
    console.warn(
      "Audio alert play blocked (User must interact with page first):",
      error,
    );
  });
}

/** Workspace header bell, calendar reminders and meeting alerts. */
export function playNotificationSound() {
  playAlertSound(ALERT_SOUND.WORKSPACE_NOTIFICATION);
}

/** Incoming channel, direct and thread chat messages. */
export function playMessageSound() {
  playAlertSound(ALERT_SOUND.MESSAGE);
}
