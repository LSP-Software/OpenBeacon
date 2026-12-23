import { zodResolver } from "@hookform/resolvers/zod";
import { initialsFromName } from "@openbeacon/client-core/buildLiveMapMarkers.ts";
import { accountNameSchema } from "@openbeacon/schemas";
import { tryCatch } from "@openbeacon/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { View } from "react-native";
import { z } from "zod";
import { ProfileImage } from "../../components/image/ProfileImage.tsx";
import { LiveMapMarkerPin } from "../../components/map/LiveMapMarkerPin.tsx";
import { MapBackdrop } from "../../components/onboarding/MapBackdrop.tsx";
import {
  OnboardingNote,
  OnboardingScreen,
  useAdvanceOnboardingOnce,
} from "../../components/onboarding/OnboardingScreen.tsx";
import { Input } from "../../components/ui/Input.tsx";
import { Text } from "../../components/ui/Text.tsx";
import { Alert } from "../../lib/alert.ts";
import { trpc } from "../../lib/api.ts";
import { authClient } from "../../lib/auth-client.ts";
import { useColors } from "../../lib/theme.ts";
import { thisDeviceNoun } from "../../lib/thisDeviceNoun.ts";
import { userMessage } from "../../lib/userMessage.ts";

const schema = z.object({ name: accountNameSchema });

const ProfileStepScreen = () => {
  const advance = useAdvanceOnboardingOnce();
  const colors = useColors();
  const queryClient = useQueryClient();
  const { data: session, refetch } = authClient.useSession();
  const updateName = useMutation(trpc.account.updateName.mutationOptions());
  const savedName = session?.user.name ?? "";
  const image = session?.user.image ?? null;
  const form = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema),
    values: { name: savedName },
    resetOptions: { keepDirtyValues: true },
  });
  const shownName = form.watch("name").trim() || savedName;
  const pin = (
    <LiveMapMarkerPin
      image={image}
      initials={initialsFromName(shownName)}
      name={shownName}
      ringColor={colors.primary}
      timestamp={null}
    />
  );

  const save = async ({ name }: z.infer<typeof schema>) => {
    if (name === savedName) {
      advance("profile");
      return;
    }
    const result = await tryCatch(updateName.mutateAsync({ name }));
    if (result.error) {
      Alert.alert("Couldn’t save your name", userMessage(result.error));
      return;
    }
    await tryCatch(
      Promise.all([
        refetch(),
        queryClient.invalidateQueries({
          queryKey: trpc.groupMembership.list.queryKey(),
        }),
      ]),
    );
    advance("profile");
  };

  return (
    <OnboardingScreen
      step="profile"
      title="How your people see you"
      description="Your name and picture show on the map and in the people list."
      primary={{
        label: "Continue",
        onPress: form.handleSubmit(save),
        loading: updateName.isPending,
      }}
    >
      <View className="items-center gap-3">
        <ProfileImage size="lg" />
        <Text className="text-secondary text-sm">
          {image
            ? "Tap the pencil to change your photo"
            : "Tap the pencil to add a photo (optional)"}
        </Text>
      </View>
      <Input
        control={form.control}
        name="name"
        label="Your name"
        autoCapitalize="words"
        autoComplete="name"
        textContentType="name"
      />
      <View
        className="gap-3 rounded-3xl bg-card p-4"
        importantForAccessibility="no-hide-descendants"
        accessibilityElementsHidden
      >
        <Text variant="label" className="px-0">
          Preview
        </Text>
        <View className="flex-row gap-3">
          <View className="h-28 flex-1 items-center justify-center overflow-hidden rounded-2xl">
            <View className="absolute inset-0">
              <MapBackdrop />
            </View>
            {pin}
          </View>
          <View className="h-28 flex-1 items-center justify-center rounded-2xl bg-container">
            {pin}
            <Text className="text-foreground mt-1 text-xs font-semibold" numberOfLines={1}>
              {shownName.split(/\s+/)[0]}
            </Text>
            <Text className="text-tertiary text-xs leading-4">now</Text>
          </View>
        </View>
      </View>
      {image ? (
        <OnboardingNote
          text={`Your picture is encrypted on this ${thisDeviceNoun()}. The server can tell you have one but can’t see it. Your name isn’t encrypted.`}
        />
      ) : null}
    </OnboardingScreen>
  );
};

export default ProfileStepScreen;
