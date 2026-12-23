import { tryCatch, type HistoryShare } from "@openbeacon/shared";
import { useQuery } from "@tanstack/react-query";
import { TRPCClientError } from "@trpc/client";
import { Link, router, useNavigation } from "expo-router";
import { useState } from "react";
import { ActivityIndicator, Platform, Pressable, ScrollView, View } from "react-native";
import { Alert } from "../lib/alert.ts";
import { queryClient, trpc, trpcClient } from "../lib/api.ts";
import {
  buildAcceptInviteInput,
  buildAcceptSharedInviteInput,
  submitEpochChange,
} from "../lib/groupEncryption.ts";
import { groupLimitAlert } from "../lib/groupLimitAlert.ts";
import { historyShareLabel } from "@openbeacon/client-core/historyShare.ts";
import { useHistoryShare } from "../hooks/useHistoryShare.ts";
import { storeOwnImageKeyInGroup } from "../lib/imageKeys.ts";
import { initials } from "../lib/initials.ts";
import type { InviteToConfirm } from "../lib/inviteTypes.ts";
import { requestTrackingSync } from "../lib/trackingEvents.ts";
import { useSingleFlight } from "../lib/useSingleFlight.ts";
import { HistoryShareChoices } from "./HistoryShareChoices.tsx";
import { Avatar, AvatarFallback } from "./ui/Avatar.tsx";
import { Button } from "./ui/Button.tsx";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "./ui/Dialog.tsx";
import { Text } from "./ui/Text.tsx";
import { userMessage } from "../lib/userMessage.ts";
import { EyeIcon, HandIcon, HistoryIcon, type LucideIcon } from "lucide-react-native";
import { thisDeviceNoun } from "../lib/thisDeviceNoun.ts";
import { screenTitleClass } from "./onboarding/screenTitleClass.ts";
import { Icon } from "./ui/Icon.tsx";

export const InviteConfirmation = ({
  invite,
  onJoined,
  onLeave = () => router.dismissTo("/(tabs)/groups/list"),
  onTryAnotherCode,
}: {
  invite: InviteToConfirm;
  onJoined?: () => void;
  onLeave?: () => void;
  onTryAnotherCode: () => void;
}) => {
  const navigation = useNavigation();
  const [unavailable, setUnavailable] = useState(false);
  const action = useSingleFlight<"join" | "decline">();
  const historyShare = useHistoryShare();
  const [joinShare, setJoinShare] = useState<HistoryShare | null>(null);
  const [choosingShare, setChoosingShare] = useState(false);
  const noun = thisDeviceNoun();
  const preview = useQuery({
    queryKey: ["invitePreview", invite],
    queryFn: () =>
      invite.kind === "code"
        ? trpcClient.groupInvites.sharedPreview.mutate({ code: invite.code })
        : trpcClient.groupInvites.preview.query({ inviteId: invite.inviteId }),
    gcTime: 0,
    staleTime: Infinity,
    retry: false,
  });

  const refreshInvites = () =>
    queryClient.invalidateQueries({ queryKey: trpc.groupInvites.list.queryKey() });

  const join = () =>
    action.run("join", async () => {
      const result = await tryCatch(
        invite.kind === "code"
          ? submitEpochChange({
              build: async () => ({
                ...(await buildAcceptSharedInviteInput({ code: invite.code })),
                historyShare: joinShare,
              }),
              submit: (input) => trpcClient.groupInvites.acceptShared.mutate(input),
            })
          : submitEpochChange({
              build: async () => ({
                ...(await buildAcceptInviteInput({ inviteId: invite.inviteId })),
                historyShare: joinShare,
              }),
              submit: (input) => trpcClient.groupInvites.accept.mutate(input),
            }),
      );
      const limit = groupLimitAlert(result.error);
      if (limit) {
        Alert.alert(limit.title, limit.message);
        return;
      }
      if (isNotFound(result.error)) {
        setUnavailable(true);
        void refreshInvites();
        return;
      }
      if (result.error) {
        Alert.alert("Couldn’t join", userMessage(result.error));
        return;
      }
      const joinedGroupId = preview.data?.group.id;
      if (joinedGroupId) void tryCatch(storeOwnImageKeyInGroup(joinedGroupId));
      void queryClient.invalidateQueries({
        predicate: (query) => query.queryKey[0] !== "invitePreview",
      });
      requestTrackingSync();
      if (navigation.isFocused()) (onJoined ?? onLeave)();
    });

  const decline = () =>
    action.run("decline", async () => {
      if (invite.kind === "email") {
        const result = await tryCatch(
          trpcClient.groupInvites.decline.mutate({ inviteId: invite.inviteId }),
        );
        if (result.error && !isNotFound(result.error)) {
          Alert.alert("Couldn’t decline invite", userMessage(result.error));
          return;
        }
        await refreshInvites();
      }
      if (navigation.isFocused()) onLeave();
    });

  if (unavailable || isNotFound(preview.error)) {
    return (
      <View className="flex-1">
        <View className="flex-1 items-center justify-center gap-3">
          <View
            aria-hidden
            className="size-28 items-center justify-center rounded-full border-2 border-dashed border-border"
          >
            <Text className="text-4xl text-secondary">?</Text>
          </View>
          <Text role="heading" className="mt-4 text-2xl font-bold">
            Invite unavailable
          </Text>
          <Text className="text-center text-secondary">
            {invite.kind === "code"
              ? "This code is wrong, has expired or was already used. Ask for a new one. If the group is on a different server, ask for an invite link instead."
              : "This invite has expired or is no longer available. Ask for a new one."}
          </Text>
        </View>
        <View className="gap-3">
          {invite.kind === "code" ? (
            <Button onPress={onTryAnotherCode}>
              <Text>Try another code</Text>
            </Button>
          ) : null}
          <Button variant="secondary" onPress={onLeave}>
            <Text>Back</Text>
          </Button>
        </View>
      </View>
    );
  }

  if (preview.isPending) {
    return (
      <View className="flex-1 items-center justify-center gap-4">
        <ActivityIndicator size="large" className="text-primary" />
        <Text className="text-secondary">Checking invite…</Text>
      </View>
    );
  }

  if (preview.isError) {
    return (
      <View className="flex-1">
        <View className="flex-1 items-center justify-center">
          <Text className="text-center text-secondary">
            {!(preview.error instanceof TRPCClientError) || !preview.error.data
              ? "We couldn’t load this invite. Check your connection and try again."
              : preview.error.data.code === "TOO_MANY_REQUESTS"
                ? "Too many attempts. Wait a minute and try again."
                : userMessage(preview.error)}
          </Text>
        </View>
        <View className="gap-3">
          <Button onPress={() => preview.refetch()} loading={preview.isFetching}>
            <Text>Try again</Text>
          </Button>
          <Button variant="secondary" onPress={onLeave}>
            <Text>Back</Text>
          </Button>
        </View>
      </View>
    );
  }

  const { group, inviter, alreadyMember, joinBlockedBy } = preview.data;
  const members = `${group.memberCount} ${group.memberCount === 1 ? "member" : "members"}`;
  const backButton = (
    <Button variant="secondary" onPress={onLeave}>
      <Text>Back</Text>
    </Button>
  );

  return (
    <ScrollView className="flex-1" contentContainerClassName="flex-grow gap-6">
      <View className="flex-1 gap-6 pt-2">
        <View className="gap-2">
          <Text accessibilityRole="header" className={screenTitleClass}>
            Join {group.name}?
          </Text>
          {alreadyMember || joinBlockedBy ? null : (
            <Text className="text-secondary text-base">
              Check what changes on this {noun} before you join.
            </Text>
          )}
        </View>
        <View
          accessible
          accessibilityLabel={`${inviter.name} invited you to join ${group.name}, ${members}`}
          className="flex-row items-center gap-4 rounded-3xl bg-card p-4"
        >
          <Avatar alt={`${group.name}'s image`} className="size-14">
            <AvatarFallback>
              <Text className="text-xl font-bold">{initials(group.name)}</Text>
            </AvatarFallback>
          </Avatar>
          <View className="min-w-0 flex-1 gap-0.5">
            <Text className="text-foreground text-lg font-semibold" numberOfLines={2}>
              {group.name}
            </Text>
            <Text className="text-secondary text-sm">
              {members} · Invited by {inviter.name}
            </Text>
          </View>
        </View>
        {alreadyMember ? (
          <Text className="text-secondary">You’re already in this group.</Text>
        ) : joinBlockedBy ? (
          <Text className="text-secondary">
            {joinBlockedBy === "GROUP_LIMIT"
              ? "You’re already in as many groups as your account allows. Leave a group before joining another."
              : "Your account is scheduled for deletion, so it can’t join groups."}
          </Text>
        ) : (
          <View className="gap-5">
            <InvitePoint
              icon={EyeIcon}
              title={`${group.memberCount} ${group.memberCount === 1 ? "person" : "people"} will see your location`}
              description={`And your battery level${Platform.OS === "android" ? ", and drives if Drive detection is on" : ""}. It’s encrypted, so the server can’t read it.`}
            />
            {historyShare.setting ? (
              <InvitePoint
                icon={HistoryIcon}
                title="How much history they can see"
                description={`${historyShareLabel(joinShare ?? historyShare.setting.account)}, ${joinShare ? "for this group only" : "your account setting"}. You can change this later.`}
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Change how much history you share with this group"
                  hitSlop={12}
                  onPress={() => setChoosingShare(true)}
                  className="self-start pt-1"
                >
                  <Text className="text-sm font-semibold text-primary-text">Change</Text>
                </Pressable>
              </InvitePoint>
            ) : historyShare.query.isError ? (
              <InvitePoint
                icon={HistoryIcon}
                title="How much history they can see"
                description="We couldn’t load your history setting. Check your connection and try again before you join."
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Try loading your history setting again"
                  disabled={historyShare.query.isFetching}
                  hitSlop={12}
                  onPress={() => void historyShare.query.refetch()}
                  className="self-start pt-1"
                >
                  <Text className="text-sm font-semibold text-primary-text">
                    {historyShare.query.isFetching ? "Trying again…" : "Try again"}
                  </Text>
                </Pressable>
              </InvitePoint>
            ) : null}
            <InvitePoint
              icon={HandIcon}
              title="You stay in control"
              description={`Pause sharing or leave ${group.name} whenever you like. Nobody in the group can stop you.`}
            />
            <Dialog open={choosingShare} onOpenChange={setChoosingShare}>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>History you’ll share with {group.name}</DialogTitle>
                </DialogHeader>
                {historyShare.setting ? (
                  <HistoryShareChoices
                    accountShare={historyShare.setting.account}
                    value={joinShare}
                    onChange={(value) => {
                      setJoinShare(value);
                      setChoosingShare(false);
                    }}
                  />
                ) : null}
              </DialogContent>
            </Dialog>
          </View>
        )}
      </View>
      <View className="gap-3">
        {alreadyMember && onJoined ? (
          <Button onPress={onJoined}>
            <Text>Continue</Text>
          </Button>
        ) : alreadyMember ? (
          <>
            <Link href={`/groups/${group.id}`} dismissTo asChild>
              <Button>
                <Text>Open group</Text>
              </Button>
            </Link>
            {backButton}
          </>
        ) : joinBlockedBy ? (
          <>
            {backButton}
            {invite.kind === "email" ? (
              <Button
                variant="secondary"
                onPress={decline}
                loading={action.pendingKey === "decline"}
              >
                <Text>Decline invite</Text>
              </Button>
            ) : null}
          </>
        ) : (
          <>
            <Button
              onPress={join}
              loading={action.pendingKey === "join"}
              disabled={action.pendingKey === "decline" || !historyShare.setting}
            >
              <Text>Join {group.name}</Text>
            </Button>
            <Button
              variant="secondary"
              onPress={decline}
              loading={action.pendingKey === "decline"}
              disabled={action.pendingKey === "join"}
            >
              <Text>Don’t join</Text>
            </Button>
          </>
        )}
      </View>
    </ScrollView>
  );
};

const InvitePoint = ({
  children,
  description,
  icon,
  title,
}: {
  children?: React.ReactNode;
  description: string;
  icon: LucideIcon;
  title: string;
}) => (
  <View className="flex-row gap-4">
    <View className="size-10 items-center justify-center rounded-full bg-primary-soft">
      <Icon as={icon} className="text-primary-soft-foreground size-5" />
    </View>
    <View className="flex-1 gap-1">
      <Text className="text-foreground text-base font-semibold">{title}</Text>
      <Text className="text-secondary text-sm">{description}</Text>
      {children}
    </View>
  </View>
);

const isNotFound = (error: unknown) =>
  error instanceof TRPCClientError && error.data?.code === "NOT_FOUND";
