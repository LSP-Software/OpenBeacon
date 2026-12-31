import { useIsFocused } from "@react-navigation/native";
import { useQuery } from "@tanstack/react-query";
import { MapPinIcon } from "lucide-react-native";
import { Platform } from "react-native";
import { trpc } from "../lib/api.ts";
import { authClient } from "../lib/auth-client.ts";
import { useCrashAlerts } from "../lib/crashAlerts.ts";
import { useDriveDetection } from "../lib/driveDetection.ts";
import {
  getLocationPermissionWarningDescription,
  getLocationPermissionWarningTitle,
} from "../lib/locationPermissions.ts";
import { isSharingPausedHere } from "../lib/sharingPausedHere.ts";
import { useLocationPermissions } from "../providers/LocationPermissionProvider.tsx";
import { PromptCard } from "./PromptCard.tsx";
import { Button } from "./ui/Button.tsx";
import { Text } from "./ui/Text.tsx";

export const LocationWarningCard = () => {
  const { data: session } = authClient.useSession();
  const { openLocationPermissionSettings, permissionState } = useLocationPermissions();
  const driveDetection = useDriveDetection();
  const crashAlerts = useCrashAlerts();
  const sharing = useQuery({
    ...trpc.account.locationSharing.queryOptions(),
    subscribed: useIsFocused(),
  });
  if (!permissionState?.shouldShowAccountWarning) return null;
  const paused = isSharingPausedHere(session?.user.id, sharing.data?.paused);
  if (!permissionState.locationServicesOn && paused) return null;

  return (
    <PromptCard
      icon={MapPinIcon}
      tone="warning"
      title={getLocationPermissionWarningTitle(permissionState)}
      description={getLocationPermissionWarningDescription(permissionState, {
        crashAlertsOn: Platform.OS === "android" && driveDetection && crashAlerts,
      })}
    >
      <Button size="sm" onPress={openLocationPermissionSettings}>
        <Text>{permissionState.locationServicesOn ? "Grant permissions" : "Turn on location"}</Text>
      </Button>
    </PromptCard>
  );
};
