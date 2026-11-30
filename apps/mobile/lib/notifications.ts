import { tryCatch } from "@openbeacon/shared";
import * as Linking from "expo-linking";
import { useCallback, useEffect, useState } from "react";
// biome-ignore lint/correctness/useReactNativePlatformComponents: imports must end in .ts, so Metro cannot pick a .android.ts file; the Android call is guarded by Platform.OS
import { AppState, PermissionsAndroid, Platform } from "react-native";
import appConfig from "../app.json";
import { useAppForeground } from "../hooks/useAppForeground.ts";
import { type AccountRound, isRoundCurrent } from "./accountSession.ts";
import type { Href } from "expo-router";
import type { NoticeSlot } from "../modules/openbeacon-tracking/index.ts";
import type { ApiCompatibilityProblem } from "@openbeacon/client-core/apiCompatibility.ts";
import { clearInAppNotices, showInAppNotice } from "./inAppNotices.ts";
import { loadTrackingModule } from "./trackingModule.ts";
import { withOwnScreen } from "./ownScreen.ts";
import { useSingleFlight } from "./useSingleFlight.ts";

export const showNotice = async (
  notice:
    | { kind: "compatibility"; problem: ApiCompatibilityProblem; selfHosted: boolean }
    | { kind: "deviceRemoved" }
    | { kind: "signedOut" },
): Promise<boolean> => {
  if (AppState.currentState === "active") return false;
  const trackingModule = await loadTrackingModule();
  if (!trackingModule) return false;
  const kind =
    notice.kind !== "compatibility"
      ? notice.kind
      : notice.problem === "serverTooOld" && notice.selfHosted
        ? "selfHostedServerTooOld"
        : notice.problem;
  const result = await tryCatch(Promise.resolve().then(() => trackingModule.showNotice(kind)));
  return result.data ?? false;
};

export const showEventNotice = async ({
  body,
  groupName,
  key,
  kind,
  link,
  round,
  title,
}: {
  body: string | null;
  groupName: string | null;
  key: string;
  kind: Parameters<
    NonNullable<Awaited<ReturnType<typeof loadTrackingModule>>>["showEventNotice"]
  >[0];
  link: { href: Href; url: string };
  round: AccountRound;
  title: string;
}): Promise<boolean> => {
  const trackingModule = await loadTrackingModule();
  if (!isRoundCurrent(round)) return false;
  const active = AppState.currentState === "active";
  if (active) {
    showInAppNotice({ title, body, href: link.href });
    if (kind !== "accountAlert") return true;
  }
  if (!trackingModule) return active;
  const result = await tryCatch(
    Promise.resolve().then(() =>
      trackingModule.showEventNotice(kind, key, title, body, groupName, link.url),
    ),
  );
  return active || (result.data ?? false);
};

export const clearEventNotices = async ({
  keepSecurityAlerts,
}: {
  keepSecurityAlerts: boolean;
}) => {
  clearInAppNotices();
  const trackingModule = await loadTrackingModule();
  if (!trackingModule) return;
  await tryCatch(
    Promise.resolve().then(() => trackingModule.clearEventNotices(keepSecurityAlerts)),
  );
};

export const dismissNotice = async (slot: NoticeSlot) => {
  const trackingModule = await loadTrackingModule();
  if (!trackingModule) return;
  await tryCatch(Promise.resolve().then(() => trackingModule.dismissNotice(slot)));
};

const dismissOpenedNotices = () => {
  void dismissNotice("sharingChanged");
  void dismissNotice("signedOut");
};

export const useDismissNoticesWhenOpened = () => {
  useEffect(dismissOpenedNotices, []);
  useAppForeground(dismissOpenedNotices);
};

export const areNotificationsEnabled = async (): Promise<boolean> => {
  const trackingModule = await loadTrackingModule();
  return trackingModule?.areNotificationsEnabled() ?? true;
};

export const requestNotificationPermissions = async (): Promise<
  "granted" | "denied" | "blocked"
> => {
  if (Platform.OS === "ios") {
    return (await loadTrackingModule())?.requestNotificationPermission() ?? "granted";
  }
  if (Platform.OS !== "android") return "granted";
  const permission = PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS;
  if (Number(Platform.Version) >= 33 && !(await PermissionsAndroid.check(permission))) {
    const dialogWasShownBefore =
      (await loadTrackingModule())?.shouldShowNotificationRationale() ?? false;
    const result = await withOwnScreen(() => PermissionsAndroid.request(permission));
    if (result === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN && !dialogWasShownBefore) {
      return "blocked";
    }
    if (result !== PermissionsAndroid.RESULTS.GRANTED) return "denied";
  }
  return (await areNotificationsEnabled()) ? "granted" : "blocked";
};

export const openAppNotificationSettings = async () => {
  if (Platform.OS === "ios") {
    await tryCatch(Linking.openSettings());
    return;
  }
  const opened = await tryCatch(
    Linking.sendIntent("android.settings.APP_NOTIFICATION_SETTINGS", [
      { key: "android.provider.extra.APP_PACKAGE", value: appConfig.expo.android.package },
    ]),
  );
  if (opened.error) await tryCatch(Linking.openSettings());
};

export const turnOnNotifications = async () => {
  const permission = await tryCatch(requestNotificationPermissions());
  if (permission.data === "blocked") await openAppNotificationSettings();
};

export const useNotificationSettings = () => {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const turningOn = useSingleFlight<"turnOn">();

  const refresh = useCallback(async () => {
    const result = await tryCatch(areNotificationsEnabled());
    if (!result.error) setEnabled(result.data);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);
  useAppForeground(() => void refresh());

  const turnOn = () =>
    turningOn.run("turnOn", async () => {
      await turnOnNotifications();
      await refresh();
    });

  return { enabled, turnOn, turningOn: turningOn.isPending };
};

export const useCrashAlertSound = () => {
  const [duringDoNotDisturb, setDuringDoNotDisturb] = useState<boolean | null>(null);
  const refresh = useCallback(async () => {
    if (Platform.OS !== "android") return;
    const trackingModule = await loadTrackingModule();
    const result = await tryCatch(
      Promise.resolve().then(() => trackingModule?.crashAlertsSoundDuringDoNotDisturb() ?? null),
    );
    if (!result.error) setDuringDoNotDisturb(result.data);
  }, []);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  useAppForeground(() => void refresh());
  const openSettings = async () => {
    const trackingModule = await loadTrackingModule();
    await tryCatch(Promise.resolve().then(() => trackingModule?.openCrashAlertSoundSettings()));
  };
  return { duringDoNotDisturb, openSettings: () => void openSettings() };
};
