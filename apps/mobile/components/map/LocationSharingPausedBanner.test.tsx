import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import type { SharingPreference } from "@openbeacon/shared";
import React, { act } from "react";
import { createRoot, type Root } from "test-renderer";
import type { changeLocationSharing } from "../../lib/locationSharing.ts";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
let locallyPaused = false;
let sharingData: {
  account: SharingPreference;
  device: SharingPreference;
  paused: boolean;
};
const changes: Parameters<typeof changeLocationSharing>[0][] = [];
let syncs = 0;
let resumedElsewhere = false;
let fetched: typeof sharingData | null = null;
let synced: typeof sharingData | null = null;
const loadedListeners = new Set<(state: typeof sharingData) => void>();
const preference = (paused: boolean): SharingPreference => ({
  sharingPaused: paused,
  sharingPausedUntil: null,
  sharingChangedAt: paused ? new Date() : null,
  sharingRevision: paused ? 1 : 0,
});
const Host = ({ children, ...props }: { children?: React.ReactNode; [key: string]: unknown }) =>
  React.createElement("host", props, children);
mock.module("react-native", () => ({ Linking: {}, Platform: { OS: "android" }, View: Host }));
mock.module("lucide-react-native", () => ({ MapPinOffIcon: () => null, PauseIcon: () => null }));
let permissionState: {
  locationServicesOn: boolean;
  shouldShowAccountWarning: boolean;
  missing: ("foreground" | "precise" | "background")[];
} | null = null;
let permissionSettingsOpened = 0;
mock.module("expo-location", () => ({
  enableNetworkProviderAsync: async () => undefined,
  getBackgroundPermissionsAsync: async () => ({}),
  getForegroundPermissionsAsync: async () => ({}),
  hasServicesEnabledAsync: async () => true,
  requestBackgroundPermissionsAsync: async () => ({}),
  requestForegroundPermissionsAsync: async () => ({}),
}));
mock.module("../../providers/LocationPermissionProvider.tsx", () => ({
  useLocationPermissions: () => ({
    permissionState,
    openLocationPermissionSettings: async () => {
      permissionSettingsOpened += 1;
    },
  }),
}));
mock.module("@tanstack/react-query", () => ({
  useQuery: () => ({ data: sharingData }),
  useQueryClient: () => ({
    invalidateQueries: async () => {},
    setQueryData: (
      _key: unknown,
      update: typeof sharingData | ((current: typeof sharingData) => typeof sharingData),
    ) => {
      sharingData = typeof update === "function" ? update(sharingData) : update;
    },
    fetchQuery: async () => fetched ?? sharingData,
  }),
  useMutation: ({ mutationFn }: { mutationFn: () => Promise<boolean> }) => ({
    isPending: false,
    mutateAsync: mutationFn,
  }),
}));
mock.module("../../lib/api.ts", () => ({
  trpc: {
    account: {
      locationSharing: { queryOptions: () => ({}), queryKey: () => [] },
      listDevices: { queryKey: () => [] },
    },
  },
}));
mock.module("../../lib/networkStatus.ts", () => ({ isDeviceOffline: async () => false }));
mock.module("../../lib/locationSharing.ts", () => ({
  onSharingStateLoaded: (listener: (state: typeof sharingData) => void) => {
    loadedListeners.add(listener);
    return () => loadedListeners.delete(listener);
  },
  changeLocationSharing: async (input: Parameters<typeof changeLocationSharing>[0]) => {
    changes.push(input);
    return "applied";
  },
  getPendingSharingChanges: () => ({ device: null, account: null }),
  hasLocallyPausedSharing: () => locallyPaused,
  serverNow: () => Date.now(),
  syncLocationSharing: async () => {
    syncs += 1;
    const state = synced ?? sharingData;
    for (const listener of loadedListeners) listener(state);
    await Promise.resolve();
    if (resumedElsewhere) locallyPaused = false;
    return state;
  },
}));
mock.module("../ui/Button.tsx", () => ({
  Button: ({ children, ...props }: { children?: React.ReactNode; [key: string]: unknown }) =>
    React.createElement("mock-button", props, children),
}));
mock.module("../ui/Text.tsx", () => ({ Text: Host }));
mock.module("../ui/Icon.tsx", () => ({ Icon: () => null }));
const { LocationSharingPausedBanner } = await import("./LocationSharingPausedBanner.tsx");

const render = async (polled: { paused: boolean; revisionPrefix: string } | null = null) => {
  root ??= createRoot();
  await act(async () =>
    root?.render(<LocationSharingPausedBanner polled={polled} subscribed userId="alex" />),
  );
  return JSON.stringify(root.container.toJSON());
};
const pressResume = async () => {
  const onPress = root?.container.queryAll((node) => node.type === "mock-button")[0]?.props[
    "onPress"
  ];
  if (typeof onPress !== "function") throw new Error("Missing Resume button");
  await act(async () => onPress());
};

beforeEach(() => {
  sharingData = {
    account: preference(false),
    device: preference(false),
    paused: false,
  };
  locallyPaused = false;
  permissionState = null;
  permissionSettingsOpened = 0;
  changes.length = 0;
  syncs = 0;
  resumedElsewhere = false;
  fetched = null;
  synced = null;
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
});

test("stays hidden while this device is sharing", async () => {
  expect(await render()).not.toContain("paused");
});

test("says this device isn't sharing when a location permission is missing", async () => {
  permissionState = {
    locationServicesOn: true,
    shouldShowAccountWarning: true,
    missing: ["background"],
  };
  const banner = await render();
  expect(banner).toContain("You’re not sharing your location");
  expect(banner).toContain("Background location is off");
  await pressResume();
  expect(permissionSettingsOpened).toBe(1);
});

test("says so when the phone's location is switched off, unless sharing is paused", async () => {
  permissionState = { locationServicesOn: false, shouldShowAccountWarning: true, missing: [] };
  const banner = await render();
  expect(banner).toContain("You’re not sharing your location");
  expect(banner).toContain("Location is switched off");
  await pressResume();
  expect(permissionSettingsOpened).toBe(1);

  locallyPaused = true;
  expect(await render()).not.toContain("Location is switched off");
});

test("the paused banner takes the place of the not-sharing banner", async () => {
  permissionState = {
    locationServicesOn: true,
    shouldShowAccountWarning: true,
    missing: ["precise"],
  };
  locallyPaused = true;
  const banner = await render();
  expect(banner).toContain("Your location sharing is paused");
  expect(banner).not.toContain("not sharing");
});

test("no not-sharing banner once every permission is granted, or before they're known", async () => {
  expect(await render()).not.toContain("not sharing");
  permissionState = { locationServicesOn: true, shouldShowAccountWarning: false, missing: [] };
  expect(await render()).not.toContain("not sharing");
});

test("shows when capture stopped locally before the server knows", async () => {
  locallyPaused = true;
  expect(await render()).toContain("Your location sharing is paused");
});

test("resuming clears both the account pause and this device's own pause", async () => {
  sharingData = {
    account: preference(true),
    device: preference(true),
    paused: true,
  };
  await render();
  await pressResume();
  expect(changes).toEqual([
    {
      scope: "account",
      paused: false,
      durationMinutes: null,
      expectedRevision: 1,
    },
    {
      scope: "device",
      paused: false,
      durationMinutes: null,
      expectedRevision: 1,
    },
  ]);
});

test("resuming an account pause leaves other devices' own pauses alone", async () => {
  sharingData = {
    account: preference(true),
    device: preference(false),
    paused: true,
  };
  await render();
  await pressResume();
  expect(changes).toEqual([
    {
      scope: "account",
      paused: false,
      durationMinutes: null,
      expectedRevision: 1,
    },
  ]);
});

test("re-syncs the sharing state when the map poll shows it changed", async () => {
  sharingData = { account: preference(false), device: preference(true), paused: true };
  expect(await render({ paused: true, revisionPrefix: "s0.1:" })).toContain(
    "Your location sharing is paused",
  );
  expect(syncs).toBe(0);
  sharingData = { account: preference(false), device: preference(false), paused: false };
  await render({ paused: false, revisionPrefix: "s0.2:" });
  expect(syncs).toBe(1);
  expect(await render({ paused: false, revisionPrefix: "s0.2:" })).not.toContain("paused");
  expect(syncs).toBe(1);
  await render({ paused: true, revisionPrefix: "s0.2:" });
  expect(syncs).toBe(2);
});

test("syncs when the first poll disagrees with the loaded sharing state", async () => {
  expect(await render(null)).not.toContain("paused");
  synced = { account: preference(true), device: preference(false), paused: true };
  await render({ paused: true, revisionPrefix: "s1.0:" });
  expect(syncs).toBe(1);
  expect(await render({ paused: true, revisionPrefix: "s1.0:" })).toContain(
    "Your location sharing is paused",
  );
  expect(syncs).toBe(1);
});

test("clears once a resume from another device has lifted this device's own pause", async () => {
  locallyPaused = true;
  sharingData = { account: preference(false), device: preference(true), paused: true };
  expect(await render({ paused: true, revisionPrefix: "s0.1:" })).toContain("sharing is paused");
  resumedElsewhere = true;
  synced = { account: preference(false), device: preference(false), paused: false };
  sharingData = synced;
  await render({ paused: false, revisionPrefix: "s0.2:" });
  expect(JSON.stringify(root?.container.toJSON())).not.toContain("paused");
});

test("doesn't sync when the first poll agrees with the loaded sharing state", async () => {
  await render(null);
  await render({ paused: false, revisionPrefix: "" });
  expect(syncs).toBe(0);
});

test("resuming reads the latest sharing state first", async () => {
  sharingData = { account: preference(false), device: preference(true), paused: true };
  fetched = { account: preference(true), device: preference(false), paused: true };
  await render();
  await pressResume();
  expect(changes.map(({ scope }) => scope)).toEqual(["account"]);
});
