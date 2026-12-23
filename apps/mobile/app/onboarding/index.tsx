import { router } from "expo-router";
import { ListChecksIcon, ShieldCheckIcon } from "lucide-react-native";
import { useEffect, useEffectEvent, useState } from "react";
import { Platform, View } from "react-native";
import { BeaconIcon } from "../../components/BeaconIcon.tsx";
import { LoadingIndicator } from "../../components/LoadingIndicator.tsx";
import {
  OnboardingPoint,
  OnboardingScreen,
} from "../../components/onboarding/OnboardingScreen.tsx";
import { Icon } from "../../components/ui/Icon.tsx";
import { Text } from "../../components/ui/Text.tsx";
import { authClient } from "../../lib/auth-client.ts";
import { cn } from "../../lib/cn.ts";
import { readThisDeviceState } from "../../lib/deviceActivation.ts";
import {
  advanceOnboarding,
  continueOnboarding,
  planCurrentOnboarding,
  readCurrentOnboarding,
} from "../../lib/onboarding.ts";
import type { OnboardingProgress } from "../../lib/onboardingTypes.ts";
import { hasPendingInvite } from "../../lib/pendingJoinCode.ts";
import { useColors } from "../../lib/theme.ts";
import { thisDeviceNoun } from "../../lib/thisDeviceNoun.ts";

const begin = (progress: OnboardingProgress) => {
  if (progress.kind === "newDevice" && readThisDeviceState() === "active") {
    advanceOnboarding("restore");
    return;
  }
  continueOnboarding(progress);
};

const WelcomeScreen = () => {
  const { data: session } = authClient.useSession();
  const colors = useColors();
  const noun = thisDeviceNoun();
  const [progress] = useState(readCurrentOnboarding);
  const [starting, setStarting] = useState(false);
  const resumes = !progress || progress.steps !== null || progress.kind === "returning";

  const start = async () => {
    setStarting(true);
    const planned = await planCurrentOnboarding();
    if (!planned) {
      router.replace("/");
      return;
    }
    begin(planned);
  };

  const startEvent = useEffectEvent(start);

  useEffect(() => {
    if (resumes) void startEvent();
  }, [resumes]);

  if (resumes || !progress) {
    return (
      <View className="flex-1 items-center justify-center bg-background">
        <LoadingIndicator />
      </View>
    );
  }

  const firstName = session?.user.name.split(" ")[0];

  if (progress.kind === "newDevice") {
    return (
      <OnboardingScreen
        illustration={
          <View className="items-center py-10">
            <BeaconIcon size={112} color={colors.primary} />
          </View>
        }
        title={firstName ? `Welcome back, ${firstName}` : "Welcome back"}
        description={`You’re signed in on a new ${noun}. Let’s connect it to your account so you can see your people again.`}
        primary={{ label: `Set up this ${noun}`, onPress: start, loading: starting }}
      >
        <OnboardingPoint
          icon={ShieldCheckIcon}
          title="Why there’s an extra step"
          description="A password alone can’t unlock anyone’s location. This keeps your family safe if someone else learns it."
        />
      </OnboardingScreen>
    );
  }

  const hasInvite = session ? hasPendingInvite(session.user.id) : false;
  const steps = [
    {
      title: "Your profile",
      description: `Your name, a photo and a name for this ${noun}`,
    },
    {
      title: "Notifications",
      description: `Shows when this ${noun} is sharing`,
    },
    { title: "Location", description: "Precise, and all the time" },
    Platform.OS === "android"
      ? {
          title: "Drives and history",
          description:
            "Your drives are recorded and shared with your groups. Choose what they can look back on",
        }
      : {
          title: "Location history",
          description: "Choose what your groups can look back on",
        },
    {
      title: "Recovery phrase",
      description: `Gets your history back on a new ${noun}`,
      optional: true,
    },
    {
      title: "App lock",
      description:
        Platform.OS === "ios"
          ? "Face ID, Touch ID or passcode to open OpenBeacon"
          : "Fingerprint, face or PIN to open OpenBeacon",
      optional: true,
    },
    hasInvite
      ? {
          title: "Your invite",
          description: "Check who’s in the group before you join",
        }
      : {
          title: "Your first group",
          description: "Create one or join with a code",
        },
  ];

  return (
    <OnboardingScreen
      illustration={
        <View className="mt-4 size-14 items-center justify-center rounded-2xl bg-primary-soft">
          <Icon as={ListChecksIcon} className="text-primary-soft-foreground size-7" />
        </View>
      }
      title={`Let’s set up this ${noun}`}
      description="About 2 minutes. You can skip the optional steps and finish them later in Account."
      primary={{ label: "Get started", onPress: start, loading: starting }}
    >
      <View>
        {steps.map((item, index) => (
          <View
            key={item.title}
            className={cn(
              "flex-row items-center gap-4 py-3",
              index < steps.length - 1 && "border-b border-border",
            )}
          >
            <View className="size-8 items-center justify-center rounded-full bg-container">
              <Text className="text-foreground text-sm font-semibold">{index + 1}</Text>
            </View>
            <View className="flex-1">
              <Text className="text-foreground text-base font-semibold">{item.title}</Text>
              <Text className="text-secondary text-sm">{item.description}</Text>
            </View>
            {item.optional ? (
              <View className="rounded-full bg-container px-2.5 py-1">
                <Text className="text-secondary text-xs font-semibold">Optional</Text>
              </View>
            ) : null}
          </View>
        ))}
      </View>
    </OnboardingScreen>
  );
};

export default WelcomeScreen;
