import { expect, mock, test } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type React from "react";
import { act, useEffect } from "react";
import { createRoot } from "test-renderer";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window: globalThis });

const mmkv = new Map<string, string>();
const secureStore = new Map<string, string>();
const View = ({ children }: { children?: React.ReactNode }) => <>{children}</>;
const replace = mock((_href: string) => {});
let answer: (response: Response) => void = () => {};

mock.module("expo-router", () => ({
  Link: View,
  router: { replace, push: () => {} },
  useRootNavigationState: () => ({ key: "root" }),
  useFocusEffect: (callback: () => (() => void) | undefined) => useEffect(callback, [callback]),
  useSegments: () => ["onboarding"],
}));
mock.module("react-native", () => ({
  Animated: {
    Value: class {},
    loop: () => ({ start: () => {} }),
    sequence: () => ({}),
    timing: () => ({}),
    View,
  },
  AppState: { currentState: "active", addEventListener: () => ({ remove: () => {} }) },
  Dimensions: { get: () => ({ width: 400 }) },
  Easing: { inOut: () => {}, sin: () => {} },
  Platform: { OS: "android" },
  Pressable: View,
  ScrollView: View,
  View,
}));
mock.module("react-native-safe-area-context", () => ({ SafeAreaView: View }));
mock.module("expo-constants", () => ({ default: { expoConfig: { scheme: "openbeacon" } } }));
mock.module("expo-linking", () => ({ createURL: (path: string) => `openbeacon://${path}` }));
mock.module("expo-secure-store", () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: "when-unlocked-this-device-only",
  getItem: (key: string) => secureStore.get(key) ?? null,
  setItem: (key: string, value: string) => void secureStore.set(key, value),
  getItemAsync: async (key: string) => secureStore.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => void secureStore.set(key, value),
  deleteItemAsync: async (key: string) => void secureStore.delete(key),
}));
mock.module("../lib/storage.ts", () => ({
  storage: {
    getString: (key: string) => mmkv.get(key),
    set: (key: string, value: string) => void mmkv.set(key, value),
    remove: (key: string) => void mmkv.delete(key),
    contains: (key: string) => mmkv.has(key),
    getAllKeys: () => [...mmkv.keys()],
  },
}));
mock.module("../components/AnnouncementBanner.tsx", () => ({ AnnouncementBanner: () => null }));
mock.module("../components/onboarding/MapBackdrop.tsx", () => ({ MapBackdrop: () => null }));
mock.module("../components/ui/Icon.tsx", () => ({ Icon: () => null }));
mock.module("lucide-react-native", () => ({
  BellRingIcon: () => null,
  HandIcon: () => null,
  LockIcon: () => null,
}));
mock.module("../lib/thisDeviceNoun.ts", () => ({ thisDeviceNoun: () => "phone" }));
mock.module("../components/BeaconIcon.tsx", () => ({ BeaconIcon: () => null }));
mock.module("../components/ui/Button.tsx", () => ({ Button: View }));
mock.module("../components/ui/Text.tsx", () => ({ Text: View }));
mock.module("../lib/theme.ts", () => ({ useColors: () => ({ primary: "blue" }) }));
mock.module("../lib/deviceActivation.ts", () => ({
  isThisDeviceActive: async () => true,
  readThisDeviceState: () => "active",
}));
mock.module("../lib/deviceKeys.ts", () => ({
  ensureDeviceKeyRegistration: async () => ({ deviceId: "device-1", userId: "user-1" }),
}));
mock.module("../lib/savedDeviceLink.ts", () => ({ readSavedDeviceLink: async () => null }));
mock.module("../lib/onboarding.ts", () => ({
  readOnboarding: () => null,
  startOnboarding: () => {},
}));
mock.module("../lib/signOut.ts", () => ({ signOutOfThisPhone: async () => {} }));
mock.module("../lib/endSession.ts", () => ({ settleLostSessions: async () => {} }));
mock.module("../lib/imageCache.ts", () => ({ claimImageCache: () => {} }));
mock.module("../lib/mapCache.ts", () => ({ clearSavedMap: async () => {} }));
mock.module("../lib/notifications.ts", () => ({ clearEventNotices: async () => {} }));

globalThis.fetch = (() =>
  new Promise<Response>((resolve) => {
    answer = resolve;
  })) as unknown as typeof fetch;

const { authClient, getServerKey } = await import("../lib/auth-client.ts");
const { getBaseUrl } = await import("../lib/currentServer.ts");
const { default: HomeScreen } = await import("../app/index.tsx");
const { SessionDataCleanup } = await import("../providers/SessionDataCleanup.tsx");

const settle = () => act(async () => Bun.sleep(30));

test("a remembered session opens the app while the server is silent, survives an outage and ends when rejected", async () => {
  secureStore.set(
    `openbeacon_${getServerKey(getBaseUrl())}_session_data`,
    JSON.stringify({
      user: { id: "user-1" },
      session: { id: "session-1", expiresAt: new Date(Date.now() + 86_400_000) },
    }),
  );
  const queryClient = new QueryClient();
  queryClient.setQueryData(["personalNicknames"], "Mum");
  const root = createRoot();
  await act(async () =>
    root.render(
      <QueryClientProvider client={queryClient}>
        <SessionDataCleanup />
        <HomeScreen />
      </QueryClientProvider>,
    ),
  );
  await settle();
  expect(authClient.$store.atoms["session"]?.get().isPending).toBe(true);
  expect(replace.mock.calls).toEqual([["/(tabs)/map"]]);

  replace.mockClear();
  answer(Response.json({ message: "Unavailable" }, { status: 503 }));
  await settle();
  expect(authClient.$store.atoms["session"]?.get().data?.user.id).toBe("user-1");
  expect(replace).not.toHaveBeenCalled();
  expect(queryClient.getQueryData<string>(["personalNicknames"])).toBe("Mum");

  authClient.$store.notify("$sessionSignal");
  await settle();
  answer(Response.json({ message: "Unauthorized" }, { status: 401 }));
  await settle();
  expect(replace.mock.calls).toEqual([["/"]]);
  expect(queryClient.getQueryData<string>(["personalNicknames"])).toBeUndefined();
  await act(async () => root.unmount());
});
