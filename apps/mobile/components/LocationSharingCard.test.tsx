import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import type { SharingPreference } from "@openbeacon/shared";
import type { setLocationSharingSchema } from "@openbeacon/schemas";
import React, { act } from "react";
import { createRoot, type Root } from "test-renderer";
import type { z } from "zod";
import type { changeLocationSharing } from "../lib/locationSharing.ts";
import { mockLocationSharingCardUi } from "./locationSharingCardMocks.testUtil.ts";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
let locallyPaused = false;
let rejectedChange = false;
let mutationError: Error | null = null;
let mutationStatus: Awaited<ReturnType<typeof changeLocationSharing>> = "applied";
let pauseLocallyBeforeFailing = false;
let sharingData: { account: SharingPreference; device: SharingPreference };
let pendingAccount: z.infer<typeof setLocationSharingSchema> | null = null;
let groupsData: { id: string }[] | undefined = [{ id: "family" }];
let hasSharingKeys: boolean | null | undefined = true;
let compatibilityProblem: "appTooOld" | "serverTooOld" | "outOfSync" | null = null;
let permissionState: {
  isReadyForSharing: boolean;
  locationServicesOn: boolean;
  shouldShowAccountWarning: boolean;
  missing: ("foreground" | "precise" | "background")[];
} | null = null;
const changes: Parameters<typeof changeLocationSharing>[0][] = [];
const preference = (overrides: Partial<SharingPreference> = {}): SharingPreference => ({
  sharingPaused: false,
  sharingPausedUntil: null,
  sharingChangedAt: null,
  sharingRevision: 0,
  ...overrides,
});
const pendingPause = (
  durationMinutes: 15 | 60 | 480 | 1440 | null,
): z.infer<typeof setLocationSharingSchema> => ({
  expectedUserId: "alex",
  requestId: "sharing-1",
  expectedRevision: 0,
  replacesRequestId: null,
  scope: "account",
  paused: true,
  durationMinutes,
  pausedUntil: durationMinutes === null ? null : new Date(Date.now() + durationMinutes * 60_000),
  requestedAt: new Date(),
});
const Host = ({ children, ...props }: { children?: React.ReactNode; [key: string]: unknown }) =>
  React.createElement("host", props, children);
mock.module("react-native", () => ({
  Linking: {},
  Platform: { OS: "ios" },
  View: Host,
  ScrollView: Host,
  Pressable: Host,
}));
mockLocationSharingCardUi();
const appLock = { locked: false, away: false };
mock.module("expo-location", () => ({
  enableNetworkProviderAsync: async () => undefined,
  getBackgroundPermissionsAsync: async () => ({}),
  getForegroundPermissionsAsync: async () => ({}),
  hasServicesEnabledAsync: async () => true,
  requestBackgroundPermissionsAsync: async () => ({}),
  requestForegroundPermissionsAsync: async () => ({}),
}));
mock.module("../providers/LocationPermissionProvider.tsx", () => ({
  useLocationPermissions: () => ({ permissionState }),
}));
mock.module("../lib/appLock.ts", () => ({ useAppLock: () => ({ ...appLock }) }));
mock.module("lucide-react-native", () => ({
  CheckIcon: () => null,
  MapPinIcon: () => null,
  PauseIcon: () => null,
  TimerIcon: () => null,
}));
mock.module("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
mock.module("@react-navigation/native", () => ({ useIsFocused: () => true }));
mock.module("@tanstack/react-query", () => ({
  useQuery: ({ queryKey }: { queryKey: string[] }) =>
    queryKey[0] === "groups"
      ? { data: groupsData }
      : queryKey[0] === "thisPhoneHasSharingKeys"
        ? { data: hasSharingKeys }
        : { data: sharingData, isPending: false, isError: false },
  useQueryClient: () => ({ invalidateQueries: async () => {} }),
  useMutation: () => ({
    isPending: false,
    mutateAsync: async (input: Parameters<typeof changeLocationSharing>[0]) => {
      if (pauseLocallyBeforeFailing) {
        locallyPaused = true;
        pendingAccount = pendingPause(input.durationMinutes);
        return "queued";
      }
      if (mutationError) throw mutationError;
      changes.push(input);
      if (mutationStatus === "rejected") rejectedChange = true;
      return mutationStatus;
    },
  }),
}));
mock.module("../lib/api.ts", () => ({
  trpc: {
    account: {
      locationSharing: { queryOptions: () => ({ queryKey: ["sharing"] }), queryKey: () => [] },
      listDevices: { queryKey: () => [] },
    },
    groupMembership: { list: { queryOptions: () => ({ queryKey: ["groups"] }) } },
  },
}));
mock.module("../lib/apiCompatibility.ts", () => ({
  useApiCompatibility: () => (compatibilityProblem ? { problem: compatibilityProblem } : null),
}));
mock.module("../lib/thisDeviceNoun.ts", () => ({ thisDeviceNoun: () => "phone" }));
mock.module("../lib/trackingModule.ts", () => ({ loadTrackingModule: async () => null }));
mock.module("../lib/auth-client.ts", () => ({
  authClient: { useSession: () => ({ data: { user: { id: "alex" } } }) },
}));
mock.module("../lib/locationSharing.ts", () => ({
  onSharingStateLoaded: () => () => {},
  changeLocationSharing: async () => {},
  hasPendingSharingChange: () => pendingAccount !== null,
  getPendingSharingChanges: () => ({ device: null, account: pendingAccount }),
  hasLocallyPausedSharing: () => locallyPaused,
  hasRejectedSharingChange: () => rejectedChange,
  serverNow: () => Date.now(),
  toDeviceClock: (serverTime: Date) => serverTime,
}));
mock.module("./ui/Button.tsx", () => ({
  Button: ({ children, ...props }: { children?: React.ReactNode; [key: string]: unknown }) =>
    React.createElement("mock-button", props, children),
}));
mock.module("./ui/Text.tsx", () => ({ Text: Host }));
mock.module("./ui/Icon.tsx", () => ({ Icon: () => null }));
const { LocationSharingCard } = await import("./LocationSharingCard.tsx");
const { formatResumeTime } = await import("../lib/formatResumeTime.ts");
const render = async (
  device?: SharingPreference & { id: string; name: string; isCurrent: boolean },
) => {
  await act(async () => root?.unmount());
  root = createRoot();
  await act(async () => root?.render(<LocationSharingCard {...(device ? { device } : {})} />));
  return JSON.stringify(root.container.toJSON());
};
const press = async (label: string) => {
  const button = root?.container
    .queryAll((node) => node.type === "mock-button")
    .findLast((node) => JSON.stringify(node.children).includes(label));
  const onPress = button?.props["onPress"];
  if (typeof onPress !== "function") throw new Error(`Missing button ${label}`);
  await act(async () => onPress());
};
const selectedDurations = () =>
  root?.container
    .queryAll((node) => node.props["accessibilityRole"] === "radio")
    .filter((node) => {
      const state = node.props["accessibilityState"];
      return (
        typeof state === "object" && state !== null && "checked" in state && state.checked === true
      );
    })
    .map((node) => JSON.stringify(node.children));
beforeEach(() => {
  sharingData = { account: preference(), device: preference() };
  pendingAccount = null;
  permissionState = null;
  groupsData = [{ id: "family" }];
  hasSharingKeys = true;
  compatibilityProblem = null;
  locallyPaused = false;
  rejectedChange = false;
  mutationError = null;
  mutationStatus = "applied";
  pauseLocallyBeforeFailing = false;
  changes.length = 0;
  appLock.locked = false;
  appLock.away = false;
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
});

test("an account timer does not promise to resume an indefinitely paused tablet", async () => {
  const now = Date.now();
  sharingData.account = preference({
    sharingPaused: true,
    sharingPausedUntil: new Date(now + 60 * 60_000),
    sharingChangedAt: new Date(now),
    sharingRevision: 1,
  });
  sharingData.device = preference({
    sharingPaused: true,
    sharingChangedAt: new Date(now),
    sharingRevision: 1,
  });
  const output = await render();
  expect(output).toContain("Until you turn it back on");
  expect(output).not.toContain("Resumes ");
});

test("shows the later device deadline when the account pause ends sooner", async () => {
  const now = Date.now();
  const deviceDeadline = new Date(now + 8 * 60 * 60_000);
  sharingData.account = preference({
    sharingPaused: true,
    sharingPausedUntil: new Date(now + 60 * 60_000),
    sharingChangedAt: new Date(now),
    sharingRevision: 1,
  });
  sharingData.device = preference({
    sharingPaused: true,
    sharingPausedUntil: deviceDeadline,
    sharingChangedAt: new Date(now),
    sharingRevision: 1,
  });
  expect(await render()).toContain(formatResumeTime(deviceDeadline, new Date(now)));
});

test("only mentions seeing your groups’ locations for this phone", async () => {
  const paused = preference({
    sharingPaused: true,
    sharingChangedAt: new Date(),
    sharingRevision: 1,
  });
  sharingData.device = paused;
  expect(await render()).toContain("You can still see your groups’ locations.");

  const tablet = await render({ ...paused, id: "tablet", name: "Alex’s tablet", isCurrent: false });
  expect(tablet).toContain("Until you turn it back on.");
  expect(tablet).not.toContain("You can still see your groups’ locations.");
});

test("editing a permanent pause preserves its duration selection", async () => {
  sharingData.device = preference({
    sharingPaused: true,
    sharingChangedAt: new Date(),
    sharingRevision: 1,
  });
  await render();
  await press("Change pause");
  expect(selectedDurations()?.some((label) => label.includes("Until I turn it back on"))).toBe(
    true,
  );
  expect(selectedDurations()?.some((label) => label.includes("1 hour"))).toBe(false);
});

test("editing a timed pause selects its original duration", async () => {
  const started = new Date(Date.now() - 60_000);
  sharingData.device = preference({
    sharingPaused: true,
    sharingChangedAt: started,
    sharingPausedUntil: new Date(started.getTime() + 8 * 60 * 60_000),
    sharingRevision: 1,
  });
  await render();
  await press("Change pause");
  expect(selectedDurations()?.some((label) => label.includes("8 hours"))).toBe(true);
});

test("resuming a pending account pause targets the account instead of the device", async () => {
  pendingAccount = pendingPause(60);
  locallyPaused = true;
  await render();
  await press("Share my location");
  expect(changes).toEqual([
    {
      scope: "account",
      paused: false,
      durationMinutes: null,
      expectedRevision: 0,
    },
  ]);
});

test("a change is based on the revision shown when it was tapped", async () => {
  sharingData.device = preference({
    sharingPaused: true,
    sharingChangedAt: new Date(),
    sharingRevision: 4,
  });
  await render();
  await press("Share my location");
  expect(changes).toEqual([
    {
      scope: "device",
      paused: false,
      durationMinutes: null,
      expectedRevision: 4,
    },
  ]);
});

test("explains when another device changed sharing before a resume", async () => {
  mutationStatus = "superseded";
  sharingData.device = preference({
    sharingPaused: true,
    sharingChangedAt: new Date(),
    sharingRevision: 1,
  });
  await render();
  await press("Share my location");
  expect(JSON.stringify(root?.container.toJSON())).toContain(
    "Location sharing was just changed on another device",
  );
});

test("does not claim capture stopped when the local pause failed", async () => {
  mutationError = new Error("Native pause failed");
  await render();
  await press("Share my location");
  await press("Pause sharing");
  const output = JSON.stringify(root?.container.toJSON());
  expect(output).toContain("Couldn’t pause location sharing");
  expect(output).not.toContain("Sharing stopped on this phone");
});

test("an offline pause closes the sheet and explains that only this phone has stopped", async () => {
  mutationError = new Error("Network request failed");
  pauseLocallyBeforeFailing = true;
  await render();
  await press("Share my location");
  await press("Pause sharing");
  const output = JSON.stringify(root?.container.toJSON());
  expect(output).not.toContain("Pause on");
  expect(output).toContain(
    "Sharing stopped on this phone. Your groups and other devices will update when we can reach the server.",
  );
  expect(output).toContain(
    JSON.stringify({
      type: "mock-button",
      props: { accessibilityState: { checked: false } },
      children: ["Share my location"],
    }),
  );
});

test("a change the server won't accept says it couldn't be applied instead of waiting to go online", async () => {
  mutationStatus = "rejected";
  await render();
  await press("Share my location");
  await press("Pause sharing");
  const output = JSON.stringify(root?.container.toJSON());
  expect(output).toContain("Your last change to location sharing couldn’t be applied");
  expect(output).not.toContain("when you’re back online");
  expect(output).not.toContain("Check your connection");
  expect(output).not.toContain("Pause on");
});

test("a dropped change found by a background sync is explained on the card", async () => {
  rejectedChange = true;
  const output = await render();
  expect(output).toContain("Your last change to location sharing couldn’t be applied");
  expect(output).not.toContain("when you’re back online");
});

test("a queued account pause is shown as waiting for another device, not applied to it", async () => {
  pendingAccount = pendingPause(60);
  locallyPaused = true;
  const tablet = await render({
    ...preference(),
    id: "tablet",
    name: "Alex’s tablet",
    isCurrent: false,
  });
  expect(tablet).not.toContain("Paused on all your devices");
  expect(tablet).toContain("Sharing enabled on Alex’s tablet");
  expect(tablet).toContain("Your change to all devices is waiting to reach your other devices.");
});

test("a queued account resume does not hide a server account pause on another device", async () => {
  sharingData.account = preference({
    sharingPaused: true,
    sharingChangedAt: new Date(),
    sharingRevision: 1,
  });
  pendingAccount = { ...pendingPause(null), paused: false };
  const tablet = await render({
    ...preference(),
    id: "tablet",
    name: "Alex’s tablet",
    isCurrent: false,
  });
  expect(tablet).toContain("Paused on all your devices");
  expect(tablet).toContain("Your change to all devices is waiting to reach your other devices.");
});

test("the pause sheet can't be used while the app is locked or away", async () => {
  sharingData.device = preference({
    sharingPaused: true,
    sharingChangedAt: new Date(),
    sharingRevision: 1,
  });
  await render();
  await press("Change pause");
  expect(selectedDurations()?.length).toBeGreaterThan(0);

  for (const state of [
    { locked: true, away: false },
    { locked: false, away: true },
  ]) {
    Object.assign(appLock, state);
    await act(async () => root?.render(<LocationSharingCard />));
    expect(selectedDurations()).toEqual([]);
  }
});

test("doesn't claim this phone is sharing while a location permission it needs is off", async () => {
  permissionState = {
    isReadyForSharing: false,
    locationServicesOn: true,
    shouldShowAccountWarning: true,
    missing: ["background"],
  };
  const output = await render();
  expect(output).toContain("Background location is off");
  expect(output).not.toContain("Sharing enabled");
});

test("another device's card isn't affected by this phone's permissions", async () => {
  permissionState = {
    isReadyForSharing: false,
    locationServicesOn: true,
    shouldShowAccountWarning: true,
    missing: ["precise"],
  };
  const output = await render({ ...preference(), id: "tablet", name: "Tablet", isCurrent: false });
  expect(output).toContain("Sharing enabled on Tablet");
});

test("says this phone isn't sharing when it isn't in any groups", async () => {
  groupsData = [];
  const output = await render();
  expect(output).toContain("Not sharing: you’re not in any groups");
  expect(output).toContain("Create or join a group to start sharing from this phone.");
  expect(output).not.toContain("Sharing enabled");
});

test("says this phone is waiting for keys when it is in groups but holds none", async () => {
  hasSharingKeys = false;
  const output = await render();
  expect(output).toContain("Not sharing: this phone is waiting for its keys");
  expect(output).toContain("doesn’t have the keys it needs to share with your groups yet");
  expect(output).not.toContain("Sharing enabled");
});

test.each([
  ["appTooOld", "Not sharing until you update OpenBeacon"],
  ["outOfSync", "Not sharing until the app and server match"],
] as const)(
  "says this phone isn't sharing while the app is blocked as %s",
  async (problem, text) => {
    compatibilityProblem = problem;
    const output = await render();
    expect(output).toContain(text);
    expect(output).not.toContain("Sharing enabled");
  },
);

test("a server that is too old doesn't stop this phone sharing, so the card says it is sharing", async () => {
  compatibilityProblem = "serverTooOld";
  expect(await render()).toContain("Sharing enabled on this phone");
});

test("still says sharing while the groups or keys aren't known yet", async () => {
  groupsData = undefined;
  hasSharingKeys = false;
  expect(await render()).toContain("Sharing enabled on this phone");
  groupsData = [{ id: "family" }];
  hasSharingKeys = null;
  expect(await render()).toContain("Sharing enabled on this phone");
});

test("a paused or permission-blocked phone shows that reason instead of the key state", async () => {
  hasSharingKeys = false;
  sharingData.device = preference({
    sharingPaused: true,
    sharingChangedAt: new Date(),
    sharingRevision: 1,
  });
  const paused = await render();
  expect(paused).toContain("Paused on this phone");
  expect(paused).not.toContain("waiting for its keys");

  sharingData.device = preference();
  permissionState = {
    isReadyForSharing: false,
    locationServicesOn: true,
    shouldShowAccountWarning: true,
    missing: ["precise"],
  };
  const blocked = await render();
  expect(blocked).toContain("Precise location is off");
  expect(blocked).not.toContain("waiting for its keys");
});

test("another device's card never shows this phone's key state", async () => {
  groupsData = [];
  hasSharingKeys = false;
  const tablet = await render({
    ...preference(),
    id: "tablet",
    name: "Alex’s tablet",
    isCurrent: false,
  });
  expect(tablet).toContain("Sharing enabled on Alex’s tablet");
});
