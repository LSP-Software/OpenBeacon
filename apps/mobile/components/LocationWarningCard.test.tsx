import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import React, { act } from "react";
import { createRoot, type Root } from "test-renderer";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
let permissionState: {
  locationServicesOn: boolean;
  shouldShowAccountWarning: boolean;
  missing: ("foreground" | "precise" | "background")[];
} | null = null;
let locallyPaused = false;
let pendingResume = false;
let serverPaused: boolean | undefined = false;
let crashAlerts = true;
let settingsOpened = 0;
const Host = ({ children, ...props }: { children?: React.ReactNode; [key: string]: unknown }) =>
  React.createElement("host", props, children);

mock.module("react-native", () => ({ Linking: {}, Platform: { OS: "android" }, View: Host }));
mock.module("lucide-react-native", () => ({ MapPinIcon: () => null }));
mock.module("@react-navigation/native", () => ({ useIsFocused: () => true }));
mock.module("@tanstack/react-query", () => ({
  useQuery: () => ({ data: serverPaused === undefined ? undefined : { paused: serverPaused } }),
}));
mock.module("expo-location", () => ({
  enableNetworkProviderAsync: async () => undefined,
  getBackgroundPermissionsAsync: async () => ({}),
  getForegroundPermissionsAsync: async () => ({}),
  hasServicesEnabledAsync: async () => true,
  requestBackgroundPermissionsAsync: async () => ({}),
  requestForegroundPermissionsAsync: async () => ({}),
}));
mock.module("../lib/api.ts", () => ({
  trpc: { account: { locationSharing: { queryOptions: () => ({}) } } },
}));
mock.module("../lib/auth-client.ts", () => ({
  authClient: { useSession: () => ({ data: { user: { id: "alex" } } }) },
}));
mock.module("../lib/crashAlerts.ts", () => ({ useCrashAlerts: () => crashAlerts }));
mock.module("../lib/driveDetection.ts", () => ({ useDriveDetection: () => true }));
mock.module("../lib/locationSharing.ts", () => ({
  getPendingSharingChanges: () => ({
    account: null,
    device: pendingResume ? { paused: false } : null,
  }),
  hasLocallyPausedSharing: () => locallyPaused,
}));
mock.module("../providers/LocationPermissionProvider.tsx", () => ({
  useLocationPermissions: () => ({
    permissionState,
    openLocationPermissionSettings: async () => {
      settingsOpened += 1;
    },
  }),
}));
mock.module("./PromptCard.tsx", () => ({ PromptCard: Host }));
mock.module("./ui/Button.tsx", () => ({
  Button: ({ children, ...props }: { children?: React.ReactNode; [key: string]: unknown }) =>
    React.createElement("mock-button", props, children),
}));
mock.module("./ui/Text.tsx", () => ({ Text: Host }));
const { LocationWarningCard } = await import("./LocationWarningCard.tsx");

const render = async () => {
  root ??= createRoot();
  await act(async () => root?.render(<LocationWarningCard />));
  return JSON.stringify(root.container.toJSON());
};
const switchedOff = { locationServicesOn: false, shouldShowAccountWarning: true, missing: [] };

beforeEach(() => {
  permissionState = switchedOff;
  locallyPaused = false;
  pendingResume = false;
  serverPaused = false;
  crashAlerts = true;
  settingsOpened = 0;
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
});

test("says nobody can see the phone while its location is switched off, with a way to fix it", async () => {
  const card = await render();
  expect(card).toContain("Location is switched off");
  expect(card).toContain("Crash alerts may not work");
  expect(card).toContain("Turn on location");
  const onPress = root?.container.queryAll((node) => node.type === "mock-button")[0]?.props[
    "onPress"
  ];
  if (typeof onPress !== "function") throw new Error("Missing button");
  await act(async () => onPress());
  expect(settingsOpened).toBe(1);
});

test("leaves out Crash alerts when they're off", async () => {
  crashAlerts = false;
  expect(await render()).not.toContain("Crash alerts");
});

test("clears once location is back on", async () => {
  await render();
  permissionState = { locationServicesOn: true, shouldShowAccountWarning: false, missing: [] };
  expect(await render()).not.toContain("Location is switched off");
});

test("stays away while sharing is paused, on this phone or from another one", async () => {
  locallyPaused = true;
  expect(await render()).not.toContain("Location is switched off");
  locallyPaused = false;
  serverPaused = true;
  expect(await render()).not.toContain("Location is switched off");
  pendingResume = true;
  expect(await render()).toContain("Location is switched off");
});

test("a missing permission still shows during a pause", async () => {
  permissionState = {
    locationServicesOn: true,
    shouldShowAccountWarning: true,
    missing: ["background"],
  };
  locallyPaused = true;
  const card = await render();
  expect(card).toContain("Background location is off");
  expect(card).toContain("Grant permissions");
});
