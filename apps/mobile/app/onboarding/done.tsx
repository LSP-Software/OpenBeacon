import { historyShareLabel } from "@openbeacon/client-core/historyShare.ts";
import { useQuery } from "@tanstack/react-query";
import { Link } from "expo-router";
import { CheckIcon, CircleAlertIcon, MinusIcon } from "lucide-react-native";
import { useState } from "react";
import { Platform, Pressable, View } from "react-native";
import { OnboardingScreen } from "../../components/onboarding/OnboardingScreen.tsx";
import { Icon } from "../../components/ui/Icon.tsx";
import { Text } from "../../components/ui/Text.tsx";
import { useHistoryShare } from "../../hooks/useHistoryShare.ts";
import { trpc } from "../../lib/api.ts";
import { useAppLock } from "../../lib/appLock.ts";
import { authClient } from "../../lib/auth-client.ts";
import { cn } from "../../lib/cn.ts";
import { useCrashAlerts, useCrashCountdownNotices } from "../../lib/crashAlerts.ts";
import { useDriveDetection } from "../../lib/driveDetection.ts";
import { useNotificationSettings } from "../../lib/notifications.ts";
import { finishOnboarding, readCurrentOnboarding } from "../../lib/onboarding.ts";
import { hasPendingInvite } from "../../lib/pendingJoinCode.ts";
import { isSharingPausedHere } from "../../lib/sharingPausedHere.ts";
import { thisDeviceNoun } from "../../lib/thisDeviceNoun.ts";
import { whoCanSeeYou } from "../../lib/whoCanSeeYou.ts";
import { useLocationPermissions } from "../../providers/LocationPermissionProvider.tsx";

const OnboardingDoneScreen = () => {
  const noun = thisDeviceNoun();
  const notifications = useNotificationSettings();
  const { permissionState, openLocationPermissionSettings } = useLocationPermissions();
  const recovery = useQuery(trpc.accountRecovery.status.queryOptions());
  const appLock = useAppLock();
  const driveDetection = useDriveDetection();
  const crashAlerts = useCrashAlerts();
  const crashCountdownNotices = useCrashCountdownNotices();
  const historyShare = useHistoryShare();
  const { data: session } = authClient.useSession();
  const userId = session?.user.id ?? "";
  const groups = useQuery(trpc.groupMembership.list.queryOptions());
  const sharing = useQuery(trpc.account.locationSharing.queryOptions());
  const locationOffWhilePaused =
    permissionState?.locationServicesOn === false &&
    isSharingPausedHere(userId, sharing.data?.paused);
  const needsLocation = permissionState?.shouldShowAccountWarning && !locationOffWhilePaused;
  const [progress] = useState(readCurrentOnboarding);
  const hasInvite = hasPendingInvite(userId);

  const rows: {
    label: string;
    tone: "on" | "missing" | "off";
    value: string;
    link?: {
      href: "/account/recovery-setup" | "/account/location-history";
      accessibilityLabel: string;
    };
    action?: { onPress: () => void; accessibilityLabel: string; disabled?: boolean };
  }[] = [
    notifications.enabled === null
      ? { label: "Notifications", tone: "off", value: "Checking…" }
      : notifications.enabled
        ? { label: "Notifications", tone: "on", value: "On" }
        : {
            label: "Notifications",
            tone: "missing",
            value: "Turn on",
            action: {
              onPress: () => void notifications.turnOn(),
              accessibilityLabel: "Turn on notifications",
              disabled: notifications.turningOn,
            },
          },
    permissionState === null
      ? { label: "Location", tone: "off", value: "Checking…" }
      : locationOffWhilePaused
        ? { label: "Location", tone: "off", value: "Off" }
        : !needsLocation
          ? { label: "Location", tone: "on", value: "Always, precise" }
          : {
              label: "Location",
              tone: "missing",
              value: "Fix",
              action: {
                onPress: () => void openLocationPermissionSettings(),
                accessibilityLabel: "Fix location access",
              },
            },
    ...(Platform.OS === "android"
      ? [
          {
            label: "Drive detection",
            tone: driveDetection ? ("on" as const) : ("off" as const),
            value: driveDetection ? "On" : "Off",
          },
          !(driveDetection && crashAlerts)
            ? { label: "Crash alerts", tone: "off" as const, value: "Off" }
            : crashCountdownNotices.canShow === false
              ? {
                  label: "Crash alerts",
                  tone: "missing" as const,
                  value: "Turn on",
                  action: {
                    onPress: crashCountdownNotices.turnOn,
                    accessibilityLabel: "Turn on crash countdown notifications",
                    disabled: crashCountdownNotices.turningOn,
                  },
                }
              : { label: "Crash alerts", tone: "on" as const, value: "On" },
        ]
      : []),
    historyShare.setting
      ? {
          label: "Location history",
          tone: historyShare.setting.account === "LAST_LOCATION" ? "off" : "on",
          value: historyShareLabel(historyShare.setting.account),
        }
      : historyShare.query.isPending && historyShare.query.fetchStatus === "fetching"
        ? { label: "Location history", tone: "off", value: "Checking…" }
        : {
            label: "Location history",
            tone: "missing",
            value: "Check",
            link: {
              href: "/account/location-history",
              accessibilityLabel: "Check your location history setting",
            },
          },
    ...(recovery.data
      ? [
          recovery.data.recoveryKey
            ? { label: "Recovery phrase", tone: "on" as const, value: "Set up" }
            : {
                label: "Recovery phrase",
                tone: "missing" as const,
                value: "Create now",
                link: {
                  href: "/account/recovery-setup" as const,
                  accessibilityLabel: "Create recovery phrase now",
                },
              },
        ]
      : []),
    {
      label: "App lock",
      tone: appLock.enabled ? "on" : "off",
      value: appLock.enabled ? "On" : "Off",
    },
  ];

  return (
    <OnboardingScreen
      illustration={
        <View className="mt-4 size-14 items-center justify-center rounded-full bg-success-soft">
          <Icon as={CheckIcon} className="text-success size-7" />
        </View>
      }
      title="You’re ready"
      description={
        needsLocation
          ? `This ${noun} won’t share until location is on. Fix it below.`
          : `This ${noun} is set up. Here’s where things stand.`
      }
      primary={{
        label: hasInvite ? "Check your invite" : "Go to the map",
        onPress: finishOnboarding,
      }}
    >
      {groups.data && permissionState ? (
        <View className="gap-1 rounded-3xl bg-primary-soft p-4">
          <Text className="text-primary-soft-foreground text-sm font-semibold">
            Who can see you
          </Text>
          <Text className="text-primary-soft-foreground text-lg font-semibold">
            {whoCanSeeYou({
              groups: groups.data,
              hasPendingInvite: hasInvite,
              locationReady: !needsLocation,
              noun,
              userId,
            })}
          </Text>
        </View>
      ) : null}
      <View className="rounded-3xl bg-card px-4">
        {rows.map((row, index) => (
          <View
            key={row.label}
            className={cn(
              "flex-row items-center gap-3 py-3",
              index < rows.length - 1 && "border-b border-border/50",
            )}
          >
            <View
              className={cn(
                "size-7 items-center justify-center rounded-full",
                row.tone === "on" && "bg-primary-soft",
                row.tone === "missing" && "bg-warning-accent/15",
                row.tone === "off" && "bg-secondary",
              )}
            >
              <Icon
                as={
                  row.tone === "on"
                    ? CheckIcon
                    : row.tone === "missing"
                      ? CircleAlertIcon
                      : MinusIcon
                }
                className={cn(
                  "size-4",
                  row.tone === "on" && "text-primary",
                  row.tone === "missing" && "text-warning-accent",
                  row.tone === "off" && "text-tertiary",
                )}
              />
            </View>
            <Text className="text-foreground flex-1 text-base font-medium">{row.label}</Text>
            {row.link ? (
              <Link
                href={row.link.href}
                accessibilityRole="link"
                accessibilityLabel={row.link.accessibilityLabel}
                className="py-1"
              >
                <Text className="text-primary-text text-sm font-semibold">{row.value}</Text>
              </Link>
            ) : row.action ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={row.action.accessibilityLabel}
                accessibilityState={{ disabled: row.action.disabled ?? false }}
                disabled={row.action.disabled ?? false}
                onPress={row.action.onPress}
                hitSlop={8}
                className="py-1"
              >
                <Text className="text-primary-text text-sm font-semibold">{row.value}</Text>
              </Pressable>
            ) : (
              <Text className="text-tertiary text-sm">{row.value}</Text>
            )}
          </View>
        ))}
      </View>
      <Text className="text-tertiary text-center text-sm">
        {progress?.kind === "newAccount"
          ? "You can change these in Account. Anything left to finish stays on the map until you do it or dismiss it."
          : "You can change any of these in Account."}
      </Text>
    </OnboardingScreen>
  );
};

export default OnboardingDoneScreen;
