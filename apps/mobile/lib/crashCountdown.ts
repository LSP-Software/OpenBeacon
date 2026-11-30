import { tryCatch } from "@openbeacon/shared";
import { useSyncExternalStore } from "react";
import { AppState, Platform } from "react-native";
import OpenBeaconTracking, {
  type CrashCountdownState,
} from "../modules/openbeacon-tracking/index.ts";

export const crashCountdownView = (state: CrashCountdownState, now: number) =>
  state.phase === "counting"
    ? {
        screen: "counting" as const,
        secondsLeft: Math.max(0, Math.ceil((state.endsAt - now) / 1_000)),
      }
    : state.phase === "testFinished"
      ? { screen: "testFinished" as const }
      : state.deliveries?.some((delivery) => delivery.sentAt !== null)
        ? { screen: "sent" as const }
        : { screen: "waiting" as const };

let current: { state: CrashCountdownState | null; hidden: boolean } = {
  state: null,
  hidden: false,
};
const listeners = new Set<() => void>();
let stopWatching: (() => void) | null = null;
let shownOnPhone = false;

const readState = () => {
  try {
    return OpenBeaconTracking.crashCountdown();
  } catch {
    return null;
  }
};

const tellPhoneIfShown = () => {
  const shown = current.state !== null && !current.hidden && AppState.currentState === "active";
  if (shown === shownOnPhone) return;
  shownOnPhone = shown;
  try {
    OpenBeaconTracking.setCrashCountdownShown(shown);
  } catch {
    shownOnPhone = !shown;
  }
};

const refresh = ({ reveal }: { reveal: boolean }) => {
  const state = readState();
  const hidden =
    !reveal &&
    current.hidden &&
    state !== null &&
    state.phase !== "counting" &&
    state.phase === current.state?.phase;
  current = { state, hidden };
  tellPhoneIfShown();
  for (const listener of listeners) listener();
};

const watch = () => {
  const crashCountdown = OpenBeaconTracking.addListener("onCrashCountdown", () =>
    refresh({ reveal: false }),
  );
  const appState = AppState.addEventListener("change", (next) => {
    if (next === "active") refresh({ reveal: true });
    else tellPhoneIfShown();
  });
  refresh({ reveal: true });
  return () => {
    crashCountdown.remove();
    appState.remove();
    current = { state: null, hidden: false };
    tellPhoneIfShown();
  };
};

export const subscribeToCrashCountdown = (listener: () => void) => {
  listeners.add(listener);
  if (Platform.OS === "android" && !stopWatching) stopWatching = watch();
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0 || !stopWatching) return;
    stopWatching();
    stopWatching = null;
  };
};

export const getCrashCountdown = () => current;

export const hideCrashCountdown = () => {
  if (!current.state || current.state.phase === "counting") return;
  current = { ...current, hidden: true };
  tellPhoneIfShown();
  for (const listener of listeners) listener();
};

export const answerCrashCountdown = async (
  answer: Parameters<typeof OpenBeaconTracking.answerCrashCountdown>[0],
) => {
  const answered = await tryCatch(OpenBeaconTracking.answerCrashCountdown(answer));
  return !answered.error;
};

export const useCrashCountdown = () =>
  useSyncExternalStore(subscribeToCrashCountdown, getCrashCountdown);
