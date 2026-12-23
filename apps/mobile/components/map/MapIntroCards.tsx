import { useQuery } from "@tanstack/react-query";
import { Link } from "expo-router";
import { CheckIcon, XIcon } from "lucide-react-native";
import { useEffect } from "react";
import { Pressable, View } from "react-native";
import { type RouterOutputs, trpc } from "../../lib/api.ts";
import { cn } from "../../lib/cn.ts";
import { finishMapIntro } from "../../lib/mapIntro.ts";
import { useNotificationSettings } from "../../lib/notifications.ts";
import { type SetupChecklistItem, setupChecklist } from "../../lib/setupChecklist.ts";
import { thisDeviceNoun } from "../../lib/thisDeviceNoun.ts";
import { Button } from "../ui/Button.tsx";
import { Icon } from "../ui/Icon.tsx";
import { Text } from "../ui/Text.tsx";

export const TourOfferCard = ({ onStart, userId }: { onStart: () => void; userId: string }) => (
  <View className="mb-2 gap-3 rounded-3xl bg-card p-4">
    <View className="gap-1">
      <Text accessibilityRole="header" className="text-foreground text-lg font-bold">
        This is your map
      </Text>
      <Text className="text-secondary text-sm">
        Want a quick look at what’s here? It takes 3 taps.
      </Text>
    </View>
    <View className="flex-row flex-wrap gap-2">
      <Button size="sm" onPress={onStart}>
        <Text>Show me around</Text>
      </Button>
      <Button size="sm" variant="ghost" onPress={() => finishMapIntro(userId, "tourOffered")}>
        <Text>Not now</Text>
      </Button>
    </View>
  </View>
);

export const SetupChecklistCard = ({
  groups,
  hasPlace,
  onInvite,
  subscribed,
  userId,
}: {
  groups: RouterOutputs["groupMembership"]["list"] | undefined;
  hasPlace: boolean | undefined;
  onInvite: (groupId: string) => void;
  subscribed: boolean;
  userId: string;
}) => {
  const notifications = useNotificationSettings();
  const recovery = useQuery({
    ...trpc.accountRecovery.status.queryOptions(),
    subscribed,
  });
  const items = setupChecklist({
    groups,
    hasPlace,
    hasRecoveryPhrase: recovery.data ? Boolean(recovery.data.recoveryKey) : undefined,
    notificationsEnabled: notifications.enabled,
    userId,
  });
  const finished = items?.every((item) => item.done) ?? false;
  useEffect(() => {
    if (finished) finishMapIntro(userId, "checklistOpen");
  }, [finished, userId]);
  if (!items || finished) return null;

  const managedGroup = groups?.find((group) =>
    group.members.some((member) => member.userId === userId && member.role !== "MEMBER"),
  );
  const rows: Record<
    SetupChecklistItem["id"],
    { title: string; description: string; action: React.ReactNode }
  > = {
    notifications: {
      title: "Notifications",
      description: `Show when this ${thisDeviceNoun()} is sharing`,
      action: (
        <Button
          size="sm"
          variant="secondary"
          accessibilityLabel="Turn on notifications"
          loading={notifications.turningOn}
          onPress={() => void notifications.turnOn()}
        >
          <Text>Turn on</Text>
        </Button>
      ),
    },
    group: {
      title: "Create or join a group",
      description: "Nobody can see you until you do",
      action: (
        <Link href="/(tabs)/groups/list" asChild>
          <Button size="sm" variant="secondary" accessibilityLabel="Open groups">
            <Text>Open</Text>
          </Button>
        </Link>
      ),
    },
    invite: {
      title: `Invite people to ${managedGroup?.name ?? "your group"}`,
      description: "They choose whether to join",
      action: managedGroup ? (
        <Button size="sm" variant="secondary" onPress={() => onInvite(managedGroup.id)}>
          <Text>Invite</Text>
        </Button>
      ) : null,
    },
    place: {
      title: "Add a place like Home",
      description: "Get an alert when people arrive",
      action: managedGroup ? (
        <Link href={{ pathname: "/place", params: { groupId: managedGroup.id } }} asChild>
          <Button size="sm" variant="secondary" accessibilityLabel="Add a place">
            <Text>Add</Text>
          </Button>
        </Link>
      ) : null,
    },
    recovery: {
      title: "Recovery phrase",
      description: `Get your history back on a new ${thisDeviceNoun()}`,
      action: (
        <Link href="/account/recovery-setup" asChild>
          <Button size="sm" variant="secondary" accessibilityLabel="Set up recovery phrase">
            <Text>Set up</Text>
          </Button>
        </Link>
      ),
    },
  };

  return (
    <View className="mb-2 rounded-3xl bg-card p-4">
      <View className="flex-row items-center justify-between">
        <Text accessibilityRole="header" className="text-foreground text-lg font-bold">
          Finish setting up
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Dismiss"
          hitSlop={12}
          onPress={() => finishMapIntro(userId, "checklistOpen")}
        >
          <Icon as={XIcon} size={20} className="text-secondary" />
        </Pressable>
      </View>
      {items.map(({ id, done }, index) => (
        <View
          key={id}
          accessibilityLabel={done ? `${rows[id].title}, done` : undefined}
          accessible={done}
          className={cn(
            "flex-row items-center gap-3 py-2.5",
            index > 0 && "border-t border-border",
          )}
        >
          {done ? (
            <View className="size-6 items-center justify-center rounded-full bg-success">
              <Icon as={CheckIcon} size={14} className="text-card" />
            </View>
          ) : (
            <View className="size-6 rounded-full border-2 border-border-strong" />
          )}
          <View className="min-w-0 flex-1">
            <Text
              className={cn(
                "text-sm font-semibold",
                done ? "text-secondary line-through" : "text-foreground",
              )}
            >
              {rows[id].title}
            </Text>
            {done ? null : <Text className="text-secondary text-xs">{rows[id].description}</Text>}
          </View>
          {done ? null : rows[id].action}
        </View>
      ))}
    </View>
  );
};
