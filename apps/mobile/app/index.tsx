import { tryCatch } from "@openbeacon/shared";
import { TRPCClientError } from "@trpc/client";
import { Link, router, useFocusEffect, useRootNavigationState } from "expo-router";
import { BellRingIcon, HandIcon, LockIcon } from "lucide-react-native";
import type React from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Animated, Dimensions, Easing, Pressable, ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { AnnouncementBanner } from "../components/AnnouncementBanner.tsx";
import { BeaconIcon } from "../components/BeaconIcon.tsx";
import { MapBackdrop } from "../components/onboarding/MapBackdrop.tsx";
import { screenTitleClass } from "../components/onboarding/screenTitleClass.ts";
import { Button } from "../components/ui/Button.tsx";
import { Icon } from "../components/ui/Icon.tsx";
import { Text } from "../components/ui/Text.tsx";
import { authClient } from "../lib/auth-client.ts";
import { getBaseUrl, hasCustomServerUrl } from "../lib/currentServer.ts";
import { isThisDeviceActive } from "../lib/deviceActivation.ts";
import { ensureDeviceKeyRegistration } from "../lib/deviceKeys.ts";
import { launchRetryDelayMs } from "../lib/launchRetry.ts";
import { readOnboarding, startOnboarding } from "../lib/onboarding.ts";
import { takeInviteForSignIn } from "../lib/pendingJoinCode.ts";
import { readSavedDeviceLink } from "../lib/savedDeviceLink.ts";
import { SERVER_UNREACHABLE_MESSAGE } from "../lib/serverUnreachable.ts";
import { signOutOfThisPhone } from "../lib/signOut.ts";
import { useColors } from "../lib/theme.ts";
import { thisDeviceNoun } from "../lib/thisDeviceNoun.ts";
import { userMessage } from "../lib/userMessage.ts";

const { width: SCREEN_WIDTH } = Dimensions.get("window");
const RING_DIAMETERS = [SCREEN_WIDTH * 1.3, SCREEN_WIDTH, SCREEN_WIDTH * 0.72, SCREEN_WIDTH * 0.46];
const RING_OPACITIES = [0.04, 0.07, 0.11, 0.16];

function LoadingScreen({
  children,
  colors,
}: {
  children?: React.ReactNode;
  colors: ReturnType<typeof useColors>;
}) {
  const pulse = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 0.35,
          duration: 900,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
        Animated.timing(pulse, {
          toValue: 1,
          duration: 900,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
      ]),
    ).start();
  }, [pulse]);

  return (
    <View className="flex-1 items-center justify-center bg-background">
      <View className="absolute inset-0 items-center justify-center" pointerEvents="none">
        {RING_DIAMETERS.map((d, i) => (
          <View
            key={d}
            style={{
              position: "absolute",
              width: d,
              height: d,
              borderRadius: d / 2,
              borderWidth: 1,
              borderColor: colors.primary,
              opacity: RING_OPACITIES[i],
            }}
          />
        ))}
      </View>
      <Animated.View style={{ opacity: pulse }}>
        <BeaconIcon size={80} color={colors.primary} />
      </Animated.View>
      {children}
    </View>
  );
}

export default function HomeScreen() {
  const { data: session, isPending } = authClient.useSession();
  const colors = useColors();
  const rootNavigationState = useRootNavigationState();

  const [failure, setFailure] = useState<{ count: number; message: string | null }>({
    count: 0,
    message: null,
  });
  const [attempt, setAttempt] = useState(0);
  const [signingOut, setSigningOut] = useState(false);

  useFocusEffect(
    useCallback(() => {
      if (!rootNavigationState?.key || isPending || session) return;
      const code = takeInviteForSignIn();
      if (code) router.replace({ pathname: "/join", params: { code } });
    }, [rootNavigationState?.key, session, isPending]),
  );

  useFocusEffect(
    // biome-ignore lint/correctness/useExhaustiveDependencies: attempt reruns the check when the user taps Try again
    useCallback(() => {
      if (!rootNavigationState?.key || !session) {
        return;
      }

      let cancelled = false;
      let retry: ReturnType<typeof setTimeout> | undefined;
      let failed = 0;
      const tryAgainLater = (error: Error) => {
        failed += 1;
        const message = userMessage(error);
        setFailure({
          count: failed,
          message:
            message === SERVER_UNREACHABLE_MESSAGE
              ? null
              : error instanceof TRPCClientError && (error.data?.httpStatus ?? 0) >= 500
                ? "Something went wrong on the server."
                : message,
        });
        retry = setTimeout(() => void route(), launchRetryDelayMs(failed));
      };
      const route = async () => {
        const device = await tryCatch(ensureDeviceKeyRegistration());
        if (cancelled) return;
        if (device.error) {
          tryAgainLater(device.error);
          return;
        }
        const savedLink = await tryCatch(readSavedDeviceLink(device.data));
        if (cancelled) return;
        if (savedLink.data) {
          router.replace("/setup/link");
          return;
        }
        const active = await tryCatch(isThisDeviceActive());
        if (cancelled) return;
        if (active.error) {
          tryAgainLater(active.error);
          return;
        }
        setFailure({ count: 0, message: null });
        const { userId } = device.data;
        const onboarding = readOnboarding(userId);
        if (!active.data && onboarding?.kind !== "newDevice") startOnboarding(userId, "newDevice");
        router.replace(active.data && !onboarding ? "/(tabs)/map" : "/onboarding");
      };
      void route();
      return () => {
        cancelled = true;
        clearTimeout(retry);
      };
    }, [rootNavigationState?.key, session, attempt]),
  );

  const signOut = async () => {
    setSigningOut(true);
    await tryCatch(
      signOutOfThisPhone({
        onSigningOut: () => {},
        removeThisPhone: false,
        sessionTokenToRevoke: session?.session.token ?? null,
      }),
    );
    setSigningOut(false);
    setFailure({ count: 0, message: null });
  };

  if (isPending || session) {
    return (
      <LoadingScreen colors={colors}>
        {session && failure.count > 0 && (
          <View className="absolute bottom-0 left-0 right-0 gap-3 px-6 pb-12">
            <AnnouncementBanner />
            <Text className="text-center text-secondary" accessibilityLiveRegion="polite">
              {failure.message
                ? `${failure.message} Trying again automatically.`
                : hasCustomServerUrl()
                  ? `Couldn’t connect to ${getBaseUrl()}. Check your connection and that your server is running. Trying again automatically.`
                  : "Couldn’t connect to OpenBeacon. Check your connection. Trying again automatically."}
            </Text>
            <Button onPress={() => setAttempt((value) => value + 1)}>
              <Text>Try again</Text>
            </Button>
            <Button variant="secondary" loading={signingOut} onPress={signOut}>
              <Text>Sign out</Text>
            </Button>
            {hasCustomServerUrl() && (
              <Link href="/serverUrl" asChild>
                <Button variant="secondary">
                  <Text>Change server</Text>
                </Button>
              </Link>
            )}
          </View>
        )}
      </LoadingScreen>
    );
  }

  return (
    <SafeAreaView className="flex-1 bg-background">
      <ScrollView
        contentContainerClassName="flex-grow gap-6 px-5 pb-4 pt-2"
        showsVerticalScrollIndicator={false}
      >
        <View className="flex-row items-center gap-2">
          <BeaconIcon size={40} color={colors.primary} />
          <Text className="text-lg font-bold">OpenBeacon</Text>
        </View>
        <AnnouncementBanner />
        <View
          className="h-52 overflow-hidden rounded-3xl"
          importantForAccessibility="no-hide-descendants"
          accessibilityElementsHidden
        >
          <MapBackdrop />
          {[
            { name: "Mum", color: "#F4A3BD", position: "left-[16%] top-[30%]" },
            { name: "Sam", color: "#B9D7F7", position: "left-[56%] top-[48%]" },
          ].map(({ name, color, position }) => (
            <View
              key={name}
              className={`absolute flex-row items-center gap-1.5 rounded-full bg-card p-1 pr-2.5 ${position}`}
            >
              <View
                className="size-7 items-center justify-center rounded-full"
                style={{ backgroundColor: color }}
              >
                <Text className="text-xs font-bold" style={{ color: "#22191B" }}>
                  {name.slice(0, 1)}
                </Text>
              </View>
              <Icon as={LockIcon} className="text-primary-text size-4" />
            </View>
          ))}
          <View className="absolute bottom-3 left-3 right-3 rounded-2xl bg-foreground px-3 py-2">
            <Text className="text-background text-xs" numberOfLines={1}>
              Locations the server sees:{" "}
              <Text className="text-background font-mono text-xs">7f3a…c91e</Text>
            </Text>
          </View>
        </View>
        <View className="gap-3">
          <Text accessibilityRole="header" className={screenTitleClass}>
            Share where you are with the people you choose
          </Text>
          <Text className="text-secondary text-base">
            Locations are encrypted on your {thisDeviceNoun()} before they leave it. The server
            passes them on but can’t read them.
          </Text>
        </View>
        <View className="gap-2">
          {[
            {
              icon: BellRingIcon,
              text: `Your ${thisDeviceNoun()} always says when it’s sharing`,
            },
            {
              icon: HandIcon,
              text: "Pause or leave any time. Nobody can stop you",
            },
          ].map(({ icon, text }) => (
            <View key={text} className="flex-row items-center gap-4 rounded-3xl bg-card p-4">
              <View className="size-10 items-center justify-center rounded-full bg-primary-soft">
                <Icon as={icon} className="text-primary-soft-foreground size-5" />
              </View>
              <Text className="flex-1 text-base font-semibold">{text}</Text>
            </View>
          ))}
        </View>
      </ScrollView>
      <View className="gap-2 px-5 pb-4 pt-2">
        <Link href="/signUp" asChild>
          <Button>
            <Text>Create account</Text>
          </Button>
        </Link>
        <Link href="/signIn" asChild>
          <Button variant="ghost">
            <Text>I have an account</Text>
          </Button>
        </Link>
        <Link href="/serverUrl" asChild>
          <Pressable className="items-center py-2" accessibilityRole="link">
            <Text className="text-secondary text-sm">
              Using your own server?{" "}
              <Text className="text-primary-text text-sm font-medium">Change server</Text>
            </Text>
          </Pressable>
        </Link>
      </View>
    </SafeAreaView>
  );
}
