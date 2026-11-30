export const NOTIFICATION_SOUND_SRC = "/assets/sounds/chat_notification.mp3";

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
      const audio = new Audio(NOTIFICATION_SOUND_SRC);
      audio.muted = true;
      const playPromise = audio.play();
      if (playPromise && typeof playPromise.then === "function") {
        void playPromise
          .then(() => {
            audioUnlocked = true;
            audio.pause();
            audio.currentTime = 0;
            cleanup();
          })
          .catch(() => {
            // Keep listeners active until a valid user gesture succeeds.
          });
      } else {
        audioUnlocked = true;
        cleanup();
      }
    } catch {
      // Ignore environments without HTMLAudioElement playback support.
    }
  };

  window.addEventListener("pointerdown", unlock, { capture: true, passive: true });
  window.addEventListener("keydown", unlock, { capture: true, passive: true });

  return cleanup;
}

export function playNotificationSound() {
  const audio = new Audio(NOTIFICATION_SOUND_SRC);
  audio.play().catch((error) => {
    console.warn(
      "Audio alert play blocked (User must interact with page first):",
      error,
    );
  });
}
