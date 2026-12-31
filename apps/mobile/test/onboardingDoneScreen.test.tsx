import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import React, { act } from "react";
import { createRoot, type Root } from "test-renderer";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
let paused = false;
let permissionState: { locationServicesOn: boolean; shouldShowAccountWarning: boolean };
const Host = ({ children, ...props }: { children?: React.ReactNode; [key: string]: unknown }) =>
  React.createElement("host", props, children);
const query = (key: string) => ({ queryOptions: () => ({ queryKey: [key] }) });

mock.module("react-native", () => ({ Platform: { OS: "ios" }, Pressable: Host, View: Host }));
mock.module("expo-router", () => ({ Link: Host }));
mock.module("lucide-react-native", () => ({
  CheckIcon: () => null,
  CircleAlertIcon: () => null,
  MinusIcon: () => null,
}));
mock.module("@tanstack/react-query", () => ({
  useQuery: ({ queryKey }: { queryKey: string[] }) => ({
    data:
      queryKey[0] === "sharing"
        ? { paused }
        : queryKey[0] === "groups"
          ? [{ name: "Family", members: [{ userId: "alex" }, { userId: "sam" }] }]
          : undefined,
  }),
}));
mock.module("../components/onboarding/OnboardingScreen.tsx", () => ({
  OnboardingScreen: ({
    children,
    description,
  }: {
    children: React.ReactNode;
    description: string;
  }) => <Host description={description}>{children}</Host>,
}));
mock.module("../components/ui/Icon.tsx", () => ({ Icon: () => null }));
mock.module("../components/ui/Text.tsx", () => ({ Text: Host }));
mock.module("../hooks/useHistoryShare.ts", () => ({
  useHistoryShare: () => ({ setting: { account: "MAXIMUM" }, query: {} }),
}));
mock.module("../lib/api.ts", () => ({
  trpc: {
    account: { locationSharing: query("sharing") },
    accountRecovery: { status: query("recovery") },
    groupMembership: { list: query("groups") },
  },
}));
mock.module("../lib/appLock.ts", () => ({ useAppLock: () => ({ enabled: false }) }));
mock.module("../lib/auth-client.ts", () => ({
  authClient: { useSession: () => ({ data: { user: { id: "alex" } } }) },
}));
mock.module("../lib/crashAlerts.ts", () => ({
  useCrashAlerts: () => false,
  useCrashCountdownNotices: () => ({}),
}));
mock.module("../lib/driveDetection.ts", () => ({ useDriveDetection: () => false }));
mock.module("../lib/locationSharing.ts", () => ({
  getPendingSharingChanges: () => ({ account: null, device: null }),
  hasLocallyPausedSharing: () => false,
}));
mock.module("../lib/notifications.ts", () => ({
  useNotificationSettings: () => ({ enabled: true }),
}));
mock.module("../lib/onboarding.ts", () => ({
  finishOnboarding: () => undefined,
  readCurrentOnboarding: () => null,
}));
mock.module("../lib/pendingJoinCode.ts", () => ({ hasPendingInvite: () => false }));
mock.module("../lib/thisDeviceNoun.ts", () => ({ thisDeviceNoun: () => "phone" }));
mock.module("../providers/LocationPermissionProvider.tsx", () => ({
  useLocationPermissions: () => ({
    permissionState,
    openLocationPermissionSettings: async () => undefined,
  }),
}));
const { default: OnboardingDoneScreen } = await import("../app/onboarding/done.tsx");

const render = async () => {
  root ??= createRoot();
  await act(async () => root?.render(<OnboardingDoneScreen />));
  return JSON.stringify(root.container.toJSON());
};

beforeEach(() => {
  paused = false;
  permissionState = { locationServicesOn: false, shouldShowAccountWarning: true };
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
});

test("asks for location when the phone's location is off", async () => {
  const screen = await render();
  expect(screen).toContain("won’t share until location is on");
  expect(screen).toContain("Turn on location so Family can see you");
  expect(screen).toContain("Fix location access");
});

test("doesn't ask for location when it's off during a pause", async () => {
  paused = true;
  const screen = await render();
  expect(screen).not.toContain("until location is on");
  expect(screen).not.toContain("Turn on location");
  expect(screen).not.toContain("Fix location access");
  expect(screen).not.toContain("Always, precise");
});

test("still asks for a missing permission during a pause", async () => {
  paused = true;
  permissionState = { locationServicesOn: true, shouldShowAccountWarning: true };
  expect(await render()).toContain("Fix location access");
});
