import { View } from "react-native";
import "../global.css";
import { PortalHost } from "@rn-primitives/portal";
import { QueryClientProvider } from "@tanstack/react-query";
import { type ErrorBoundaryProps, Stack } from "expo-router";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import {
  ApiCompatibilityGate,
  useApiCompatibilityGateShown,
} from "../components/ApiCompatibilityGate.tsx";
import { AppLockScreen } from "../components/AppLockScreen.tsx";
import { CrashCountdownScreen } from "../components/CrashCountdownScreen.tsx";
import { InAppNoticeBanner } from "../components/InAppNoticeBanner.tsx";
import { useHeaderOptions } from "../components/headers/useHeaderOptions.ts";
import { AlertHost } from "../components/ui/Alert.tsx";
import { Button } from "../components/ui/Button.tsx";
import { Text } from "../components/ui/Text.tsx";
import { OfflineBanner } from "../components/OfflineBanner.tsx";
import { queryClient } from "../lib/api.ts";
import { useAppLock } from "../lib/appLock.ts";
import { authClient } from "../lib/auth-client.ts";
import { useThisDeviceState } from "../lib/deviceActivation.ts";
import { useDismissNoticesWhenOpened } from "../lib/notifications.ts";
import { DeletionCancellationNotice } from "../providers/DeletionCancellationNotice.tsx";
import { LocationPermissionProvider } from "../providers/LocationPermissionProvider.tsx";
import { SessionDataCleanup } from "../providers/SessionDataCleanup.tsx";
import { ThemeProvider } from "../providers/ThemeProvider.tsx";
import { TrackingProvider } from "../providers/TrackingProvider.tsx";

const RootLayout = () => {
  const compatibilityGateShown = useApiCompatibilityGateShown();
  const { data: session, isPending } = authClient.useSession();
  const thisDevice = useThisDeviceState();
  const { locked, away } = useAppLock();
  const covered = locked || away;
  useDismissNoticesWhenOpened();

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <QueryClientProvider client={queryClient}>
        <ThemeProvider>
          <LocationPermissionProvider>
            <TrackingProvider>
              <SessionDataCleanup />
              <DeletionCancellationNotice />
              <View className="flex-1 bg-background">
                <View
                  className="flex-1"
                  importantForAccessibility={
                    compatibilityGateShown || covered ? "no-hide-descendants" : "auto"
                  }
                  accessibilityElementsHidden={compatibilityGateShown || covered}
                >
                  <RootStack>
                    <Stack.Screen name="index" />
                    <Stack.Protected
                      guard={
                        thisDevice === "active" ||
                        (!session && (!isPending || thisDevice === "unregistered"))
                      }
                    >
                      <Stack.Screen name="(tabs)" />
                      <Stack.Screen name="join" />
                      <Stack.Screen name="place" />
                      <Stack.Screen name="place-alerts" />
                      <Stack.Screen name="timeline" />
                      <Stack.Screen name="setup/name" />
                      <Stack.Screen name="onboarding/profile" />
                      <Stack.Screen name="onboarding/notifications" />
                      <Stack.Screen name="onboarding/location" />
                      <Stack.Screen name="onboarding/background" />
                      <Stack.Screen name="onboarding/drives" />
                      <Stack.Screen name="onboarding/history" />
                      <Stack.Screen name="onboarding/recovery" />
                      <Stack.Screen name="onboarding/app-lock" />
                      <Stack.Screen name="onboarding/group" />
                      <Stack.Screen name="onboarding/done" />
                      <Stack.Screen name="setup/remove-devices" />
                      <Stack.Screen name="account/about" />
                      <Stack.Screen name="account/add-device" />
                      <Stack.Screen name="account/app-lock" />
                      <Stack.Screen name="account/contact-us" />
                      <Stack.Screen name="account/delete" />
                      <Stack.Screen name="account/link-web-viewer" />
                      <Stack.Screen name="account/devices" />
                      <Stack.Screen name="account/notifications" />
                      <Stack.Screen name="account/password" />
                      <Stack.Screen name="account/recovery" />
                      <Stack.Screen name="account/recovery-change" />
                      <Stack.Screen name="account/recovery-setup" />
                      <Stack.Screen name="account/remove-device" />
                      <Stack.Screen name="account/sign-out-others" />
                      <Stack.Screen name="account/sign-in-codes" />
                      <Stack.Screen name="account/theme" />
                      <Stack.Screen name="account/units" />
                      <Stack.Screen name="account/directions" />
                      <Stack.Screen name="account/location-history" />
                      <Stack.Screen name="account/save-battery" />
                      <Stack.Screen name="account/drive-detection" />
                      <Stack.Screen name="account/who-can-see-me" />
                    </Stack.Protected>
                  </RootStack>
                </View>
                <View
                  className="absolute inset-0"
                  pointerEvents="box-none"
                  importantForAccessibility={covered ? "no-hide-descendants" : "auto"}
                  accessibilityElementsHidden={covered}
                >
                  <ApiCompatibilityGate />
                  <OfflineBanner />
                  {session ? <InAppNoticeBanner /> : null}
                </View>
              </View>
              <View
                className="absolute inset-0"
                pointerEvents="box-none"
                importantForAccessibility={covered ? "no-hide-descendants" : "auto"}
                accessibilityElementsHidden={covered}
              >
                <AlertHost />
                <PortalHost />
              </View>
            </TrackingProvider>
          </LocationPermissionProvider>
          <AppLockScreen />
          <CrashCountdownScreen />
        </ThemeProvider>
      </QueryClientProvider>
    </GestureHandlerRootView>
  );
};

const RootStack = ({ children }: { children: React.ReactNode }) => (
  <Stack screenOptions={useHeaderOptions()}>{children}</Stack>
);

export const ErrorBoundary = ({ retry }: ErrorBoundaryProps) => (
  <View className="flex-1 justify-center gap-4 bg-background px-6">
    <Text variant="h3" accessibilityLiveRegion="polite">
      Something went wrong
    </Text>
    <Button onPress={() => void retry()}>
      <Text>Try again</Text>
    </Button>
  </View>
);

export default RootLayout;
