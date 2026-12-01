import { Link } from "expo-router";
import { EyeIcon, HistoryIcon } from "lucide-react-native";
import { Pressable, View } from "react-native";
import { deviceIconFor } from "../../lib/deviceIcons.ts";
import type { MapMemberDevice } from "@openbeacon/client-core/mapTrackingTypes.ts";
import type {
  MapHiddenPerson,
  MapPausedPerson,
  MapPerson,
  MapUnreadablePerson,
  MapWaitingForLocationPerson,
} from "@openbeacon/client-core/mapPeopleTypes.ts";
import { DecryptedAvatarImage } from "../image/DecryptedAvatarImage.tsx";
import { Avatar, AvatarFallback } from "../ui/Avatar.tsx";
import { Button } from "../ui/Button.tsx";
import { Icon } from "../ui/Icon.tsx";
import { Text } from "../ui/Text.tsx";
import { LiveMapBottomSheet } from "./LiveMapBottomSheet.tsx";
import { RequestUpdateSection } from "./RequestUpdateButton.tsx";
import { thisDeviceNoun } from "../../lib/thisDeviceNoun.ts";

export const LiveMapMissingPersonSheet = ({
  devices,
  onDismiss,
  onHeightChange,
  onRequestUpdate,
  onShowGroup,
  person,
}: {
  devices: readonly (MapMemberDevice & { paused: boolean })[];
  onDismiss: () => void;
  onHeightChange: (height: number) => void;
  onRequestUpdate?: (() => Promise<void>) | undefined;
  onShowGroup: (groupId: string) => void;
  person:
    | MapPerson
    | MapUnreadablePerson
    | MapHiddenPerson
    | MapPausedPerson
    | MapWaitingForLocationPerson;
}) => {
  const paused = "sharingPaused" in person;
  const waitingForLocation = "waitingForLocation" in person;
  const unreadable = "reason" in person ? person : null;
  const hidden = "hiddenGroups" in person ? person : null;
  const hiddenGroupNames = hidden?.hiddenGroups.map((group) => group.name) ?? [];
  const name = person.isSelf ? "You" : person.name;
  const status = paused
    ? "Location sharing paused"
    : waitingForLocation
      ? "Waiting for location"
      : hidden
        ? `Hidden on this ${thisDeviceNoun()}`
        : unreadable
          ? "Can’t read their location"
          : "Location unknown";

  return (
    <LiveMapBottomSheet
      accessibilityLabel={`${name} details`}
      onDismiss={onDismiss}
      onHeightChange={onHeightChange}
      header={
        <View className="flex-row items-center gap-3">
          <Avatar alt={person.name} className="size-12" style={{ opacity: 0.45 }}>
            <DecryptedAvatarImage url={person.image} />
            <AvatarFallback className="bg-neutral-500">
              <Text className="font-bold">{person.initials}</Text>
            </AvatarFallback>
          </Avatar>
          <View className="min-w-0 flex-1 gap-1">
            <Text className="text-foreground text-xl font-bold">{name}</Text>
            <Text className="text-secondary text-sm">{status}</Text>
          </View>
        </View>
      }
    >
      {paused ? (
        <View className="mt-3 rounded-2xl bg-container p-3">
          <Text className="text-sm">
            {person.isSelf
              ? "You’ve paused location sharing on all your devices."
              : `${person.name} has paused location sharing.`}
          </Text>
          {person.isSelf ? (
            <Link href="/(tabs)/account/overview" asChild>
              <Button variant="secondary" className="mt-3">
                <Text>Manage sharing</Text>
              </Button>
            </Link>
          ) : null}
          <Link
            href={{
              pathname: "/timeline",
              params: { groupId: person.timelineGroupId, userId: person.userId },
            }}
            asChild
          >
            <Button variant="secondary" className="mt-3" accessibilityRole="link">
              <Icon as={HistoryIcon} size={18} className="text-foreground" />
              <Text>See today’s route</Text>
            </Button>
          </Link>
        </View>
      ) : waitingForLocation ? (
        <View className="mt-3 gap-3">
          <View className="rounded-2xl bg-container p-3">
            <Text className="text-sm">
              {person.isSelf
                ? "You’ve turned location sharing back on. Your location will show when one of your devices sends an update."
                : `${person.name} has turned location sharing back on. Their location will show when one of their devices sends an update.`}
            </Text>
          </View>
          {devices.length > 0 ? (
            <View className="gap-1">
              {devices.map((device) => (
                <View key={device.deviceId} className="min-h-11 flex-row items-center gap-3 py-1.5">
                  <View className="size-9 items-center justify-center rounded-full bg-container">
                    <Icon
                      as={deviceIconFor(device.icon, device.platform).icon}
                      size={18}
                      className="text-foreground"
                    />
                  </View>
                  <View className="min-w-0 flex-1">
                    <Text className="text-foreground font-semibold" numberOfLines={1}>
                      {device.name}
                    </Text>
                    <Text className="text-secondary text-sm" numberOfLines={1}>
                      {device.paused ? "Location sharing paused" : "Waiting for location"}
                    </Text>
                  </View>
                </View>
              ))}
            </View>
          ) : null}
        </View>
      ) : hidden ? (
        <View className="mt-3 gap-3">
          <View className="rounded-2xl bg-container p-3">
            <Text className="text-sm">
              {person.name} is only in{" "}
              {hiddenGroupNames.length > 1
                ? `${hiddenGroupNames.slice(0, -1).join(", ")} and ${hiddenGroupNames.at(-1)}`
                : hiddenGroupNames[0]}
              , which you’ve hidden on the map. They can still see you, and you’re still sharing
              your location with them.
            </Text>
          </View>
          <View className="flex-row flex-wrap gap-2">
            {hidden.hiddenGroups.map((group) => (
              <Button
                key={group.id}
                size="sm"
                className="flex-row gap-1.5"
                onPress={() => onShowGroup(group.id)}
              >
                <Icon as={EyeIcon} size={15} className="text-primary-foreground" />
                <Text>Show {group.name}</Text>
              </Button>
            ))}
          </View>
        </View>
      ) : unreadable ? (
        <View className="mt-3 rounded-2xl border border-destructive px-3 pt-3 pb-1">
          <Text className="text-sm">
            {unreadable.reason === "groupKey"
              ? `This ${thisDeviceNoun()} doesn’t have the encryption key for ${unreadable.groupName}, so it can’t read locations shared there.`
              : `${person.name}’s latest location was encrypted with a key this ${thisDeviceNoun()} doesn’t have.`}
          </Text>
          <Link
            href={{
              pathname: "/(tabs)/groups/[groupId]",
              params: { groupId: unreadable.groupId },
            }}
            asChild
          >
            <Pressable accessibilityRole="link" className="min-h-11 justify-center self-start">
              <Text className="font-semibold text-destructive-text">
                Open {unreadable.groupName}
              </Text>
            </Pressable>
          </Link>
        </View>
      ) : (
        <View className="mt-3 rounded-2xl bg-container p-3">
          <Text className="text-sm">
            {person.isSelf
              ? `Your location hasn’t been shared from this ${thisDeviceNoun()} yet. Check OpenBeacon has location permission and background location turned on.`
              : `This ${thisDeviceNoun()} hasn’t received a recent location from ${person.name}. They might have location sharing turned off, or not have opened OpenBeacon for a while.`}
          </Text>
        </View>
      )}
      {onRequestUpdate && !person.isSelf && !paused && !hidden ? (
        <RequestUpdateSection
          hasLocation={false}
          locationsKey={[status, unreadable?.reason, unreadable?.groupId].join()}
          name={person.name}
          onRequestUpdate={onRequestUpdate}
          phones={devices.length >= 2 ? "devices" : "phone"}
        />
      ) : null}
      {hidden ? null : (
        <Text className="text-secondary mt-2 text-sm">In {person.groupNames.join(", ")}</Text>
      )}
    </LiveMapBottomSheet>
  );
};
