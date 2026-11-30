import { tryCatch } from "@openbeacon/shared";
import { useCallback, useEffect, useState } from "react";
import { Linking, Platform } from "react-native";
import { useAppForeground } from "../hooks/useAppForeground.ts";
import OpenBeaconTracking from "../modules/openbeacon-tracking/index.ts";
import { Alert } from "./alert.ts";
import { createNativeSetting } from "./nativeSetting.ts";
import {
  areNotificationsEnabled,
  openAppNotificationSettings,
  turnOnNotifications,
} from "./notifications.ts";
import type { SpeedUnit } from "@openbeacon/client-core/units.ts";
import { useSingleFlight } from "./useSingleFlight.ts";

const crashAlertsOn = createNativeSetting(
  () => OpenBeaconTracking.isCrashAlertsOn() !== false,
  true,
);

export const useCrashAlerts = crashAlertsOn.use;

export const setCrashAlerts = async (next: boolean) => {
  const saved = await tryCatch((async () => OpenBeaconTracking.setCrashAlerts(next))());
  if (saved.error) {
    Alert.alert("Couldn’t change Crash alerts", "Try again.");
    return;
  }
  crashAlertsOn.update(next);
};

export const localEmergencyNumber = () => {
  try {
    return OpenBeaconTracking.emergencyNumber();
  } catch {
    return null;
  }
};

export const tryCrashCountdown = async () => {
  const started = await tryCatch((async () => OpenBeaconTracking.startCrashTest())());
  if (started.error) Alert.alert("Couldn’t start the test", "Try again.");
};

export const syncCrashAlertContext = (
  groups: { id: string; name: string }[],
  speedUnit: SpeedUnit,
) => {
  if (Platform.OS !== "android") return;
  void tryCatch(
    (async () =>
      OpenBeaconTracking.setCrashAlertContext(
        Object.fromEntries(groups.map((group) => [group.id, group.name])),
        speedUnit,
      ))(),
  );
};

export const joinGroupNames = (names: string[]) =>
  names.length <= 1
    ? (names[0] ?? "your groups")
    : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

export const openPhoneSafetySettings = async () => {
  const opened = await tryCatch(Linking.sendIntent("android.settings.SAFETY_CENTER"));
  if (opened.error) await tryCatch(Linking.openSettings());
};

const canShowCrashCountdownNotices = async () =>
  Platform.OS === "android" ? OpenBeaconTracking.canShowCrashCountdownNotices() : true;

export const useCrashCountdownNotices = () => {
  const [canShow, setCanShow] = useState<boolean | null>(null);
  const turningOn = useSingleFlight<"turnOn">();

  const refresh = useCallback(async () => {
    const result = await tryCatch(canShowCrashCountdownNotices());
    if (!result.error) setCanShow(result.data);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);
  useAppForeground(() => void refresh());

  const turnOn = () =>
    turningOn.run("turnOn", async () => {
      await turnOnNotifications();
      const crashCountdown = await tryCatch(canShowCrashCountdownNotices());
      if (crashCountdown.data === false && (await areNotificationsEnabled())) {
        await openAppNotificationSettings();
      }
      await refresh();
    });

  return { canShow, turnOn, turningOn: turningOn.isPending };
};
