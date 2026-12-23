import { zodResolver } from "@hookform/resolvers/zod";
import { createGroupSchema } from "@openbeacon/schemas";
import { useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { ClockIcon, MailIcon, QrCodeIcon, Share2Icon } from "lucide-react-native";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { Pressable, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import type { z } from "zod";
import { InviteMemberToGroupDialog } from "../../components/dialogs/InviteMemberToGroupDialog.tsx";
import { InviteConfirmation } from "../../components/InviteConfirmation.tsx";
import { DecryptedAvatarImage } from "../../components/image/DecryptedAvatarImage.tsx";
import { JoinCodeEntry } from "../../components/JoinCodeEntry.tsx";
import {
  OnboardingNote,
  OnboardingProgress,
  OnboardingScreen,
  useAdvanceOnboardingOnce,
} from "../../components/onboarding/OnboardingScreen.tsx";
import { Avatar, AvatarFallback } from "../../components/ui/Avatar.tsx";
import { Icon } from "../../components/ui/Icon.tsx";
import { Input } from "../../components/ui/Input.tsx";
import { SegmentedControl } from "../../components/ui/SegmentedControl.tsx";
import { Text } from "../../components/ui/Text.tsx";
import { useCreateGroup } from "../../hooks/useCreateGroup.ts";
import { useRefetchWhileFocused } from "../../hooks/useRefetchWhileFocused.ts";
import { Alert } from "../../lib/alert.ts";
import { type RouterOutputs, trpc } from "../../lib/api.ts";
import { authClient } from "../../lib/auth-client.ts";
import { getSelectedServerUrl } from "../../lib/currentServer.ts";
import { initials } from "../../lib/initials.ts";
import type { ReadInvite } from "../../lib/inviteTypes.ts";
import { thisDeviceNoun } from "../../lib/thisDeviceNoun.ts";

const GroupStepScreen = () => {
  const advance = useAdvanceOnboardingOnce();
  const { data: session } = authClient.useSession();
  const groups = useQuery(trpc.groupMembership.list.queryOptions());
  const { createGroup, creating } = useCreateGroup();
  const [mode, setMode] = useState<"create" | "join">("create");
  const [code, setCode] = useState("");
  const [inviteCode, setInviteCode] = useState<string | null>(null);
  const form = useForm<z.infer<typeof createGroupSchema>>({
    resolver: zodResolver(createGroupSchema),
    defaultValues: { name: "Family" },
  });
  const [groupId, setGroupId] = useState<string | null>(null);
  const group = groups.data?.find(({ id }) => id === groupId) ?? groups.data?.[0];
  if (group && group.id !== groupId) setGroupId(group.id);

  const openInvite = ({ invite }: ReadInvite) => {
    if (!invite) {
      Alert.alert(
        "This invite can’t be used",
        "It points to a server address the app can’t use. Ask for a new invite.",
      );
      return;
    }
    if (invite.server && invite.server !== getSelectedServerUrl()) {
      router.push({
        pathname: "/join",
        params: { code: invite.code, server: invite.server },
      });
      return;
    }
    setInviteCode(invite.code);
  };

  if (inviteCode) {
    return (
      <SafeAreaView className="flex-1 bg-background">
        <OnboardingProgress step="group" />
        <View className="flex-1 px-5 pb-6 pt-4">
          <InviteConfirmation
            key={inviteCode}
            invite={{ kind: "code", code: inviteCode }}
            onJoined={() => advance("group")}
            onLeave={() => setInviteCode(null)}
            onTryAnotherCode={() => {
              setCode("");
              setInviteCode(null);
            }}
          />
        </View>
      </SafeAreaView>
    );
  }

  if (group && session) {
    return (
      <OnboardingScreen
        step="group"
        title={`Invite people to ${group.name}`}
        description="Only people in your groups can see where you are."
        primary={{ label: "Continue", onPress: () => advance("group") }}
      >
        <InvitePeople key={group.id} group={group} userId={session.user.id} />
      </OnboardingScreen>
    );
  }

  const groupName = form.watch("name").trim();
  return (
    <OnboardingScreen
      step="group"
      title="Your first group"
      description="Only people in your groups can see where you are."
      primary={
        mode === "create"
          ? {
              label: groupName ? `Create ${groupName}` : "Create group",
              onPress: form.handleSubmit((values) => createGroup(values)),
              loading: creating,
              disabled: groups.isPending,
            }
          : undefined
      }
      secondary={{ label: "Skip for now", onPress: () => advance("group"), disabled: creating }}
    >
      <SegmentedControl
        accessibilityLabel="Create or join a group"
        options={[
          { value: "create", label: "Create a group" },
          { value: "join", label: "Join with a code" },
        ]}
        selected={mode}
        disabled={creating}
        onChange={setMode}
      />
      {mode === "create" ? (
        <>
          <Input control={form.control} name="name" label="Group name" autoCapitalize="words" />
          <OnboardingNote
            text={`You’ll invite people next. They choose for themselves whether to join, on their own ${thisDeviceNoun()}, and nobody can add a phone to your group without its owner agreeing on it.`}
          />
        </>
      ) : (
        <JoinCodeEntry code={code} setCode={setCode} onInvite={openInvite} scanOnOpen />
      )}
    </OnboardingScreen>
  );
};

const InvitePeople = ({
  group,
  userId,
}: {
  group: RouterOutputs["groupMembership"]["list"][number];
  userId: string;
}) => {
  const [inviteTab, setInviteTab] = useState<"link" | "qr" | "email" | null>(null);
  const role = group.members.find((member) => member.userId === userId)?.role;
  useRefetchWhileFocused([trpc.groupMembership.list.queryKey()], 10_000);

  return (
    <>
      {role === "OWNER" || role === "ADMIN" ? (
        <View className="flex-row gap-2">
          {(
            [
              { tab: "link", icon: Share2Icon, label: "Share link" },
              { tab: "qr", icon: QrCodeIcon, label: "Show QR code" },
              { tab: "email", icon: MailIcon, label: "Email" },
            ] as const
          ).map(({ tab, icon, label }) => (
            <Pressable
              key={tab}
              accessibilityRole="button"
              onPress={() => setInviteTab(tab)}
              className="flex-1 items-center gap-2 py-2 active:opacity-70"
            >
              <View className="size-14 items-center justify-center rounded-full bg-primary-soft">
                <Icon as={icon} className="text-primary-soft-foreground size-6" />
              </View>
              <Text className="text-foreground text-center text-sm font-medium">{label}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      {inviteTab ? (
        <InviteMemberToGroupDialog
          open
          setOpen={(open) => {
            if (!open) setInviteTab(null);
          }}
          groupId={group.id}
          canInviteAdmins={role === "OWNER"}
          initialTab={inviteTab}
        />
      ) : null}
      <View className="gap-4 rounded-3xl bg-card p-4">
        {group.members.map((member) => (
          <View key={member.id} className="flex-row items-center gap-3">
            <Avatar alt={member.name} className="size-10">
              <DecryptedAvatarImage url={member.image} />
              <AvatarFallback>
                <Text className="text-sm font-bold">{initials(member.name)}</Text>
              </AvatarFallback>
            </Avatar>
            <Text className="text-foreground flex-1 text-base font-medium">
              {member.name}
              {member.userId === userId ? " (you)" : ""}
            </Text>
          </View>
        ))}
        {group.members.length === 1 ? (
          <View className="flex-row items-center gap-3">
            <View className="size-10 items-center justify-center rounded-full bg-container">
              <Icon as={ClockIcon} className="text-secondary size-5" />
            </View>
            <View className="flex-1">
              <Text className="text-foreground text-base font-medium">Nobody else yet</Text>
              <Text className="text-secondary text-sm">
                A link lasts 30 minutes and a QR code lasts 5. Each lets one person join.
              </Text>
            </View>
          </View>
        ) : null}
      </View>
      <OnboardingNote text="People see your location only once they’ve joined. You can invite more people any time from Groups." />
    </>
  );
};

export default GroupStepScreen;
