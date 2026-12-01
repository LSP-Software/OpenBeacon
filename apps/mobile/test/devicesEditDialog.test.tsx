import { afterEach, expect, mock, test } from "bun:test";
import React, { act, createContext, useContext, useEffect, useSyncExternalStore } from "react";
import { createRoot, type Root } from "test-renderer";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const host =
  (type: string) =>
  ({ children, ...props }: { children?: React.ReactNode }) =>
    React.createElement(type, props, children);
const Passthrough = ({ children }: { children?: React.ReactNode }) => <>{children}</>;

mock.module("react-native", () => ({
  BackHandler: { addEventListener: () => ({ remove: () => {} }) },
  Platform: { OS: "android" },
  Pressable: host("pressable"),
  ScrollView: host("scroll-view"),
  Text: host("text"),
  View: host("view"),
}));
const portals = new Map<string, React.ReactNode>();
const portalListeners = new Set<() => void>();
let portalSnapshot: React.ReactNode[] = [];
const setPortal = (name: string, children: React.ReactNode | undefined) => {
  if (children === undefined) portals.delete(name);
  else portals.set(name, children);
  portalSnapshot = [...portals.values()];
  for (const listener of portalListeners) listener();
};
mock.module("@rn-primitives/portal", () => ({
  PortalHost: () => (
    <>
      {useSyncExternalStore(
        (listener) => {
          portalListeners.add(listener);
          return () => portalListeners.delete(listener);
        },
        () => portalSnapshot,
      )}
    </>
  ),
}));

const DialogOpenContext = createContext(false);
const DialogPortal = ({ children }: { children?: React.ReactNode }) => {
  const open = useContext(DialogOpenContext);
  useEffect(() => {
    setPortal("dialog", open ? children : undefined);
    return () => setPortal("dialog", undefined);
  }, [open, children]);
  return null;
};
mock.module("@react-navigation/native", () => ({ useIsFocused: () => true }));
mock.module("@rn-primitives/dialog", () => ({
  Close: host("dialog-close"),
  Content: host("dialog-content"),
  Description: host("text"),
  Overlay: host("dialog-overlay"),
  Portal: DialogPortal,
  Root: ({ children, open }: { children?: React.ReactNode; open: boolean }) => (
    <DialogOpenContext.Provider value={open}>{children}</DialogOpenContext.Provider>
  ),
  Title: host("text"),
}));
mock.module("react-native-reanimated", () => ({
  FadeIn: { duration: () => ({}) },
  FadeOut: { duration: () => ({}) },
}));
mock.module("react-native-screens", () => ({ FullWindowOverlay: Passthrough }));
mock.module("../components/ui/AnimatedView.tsx", () => ({ AnimatedView: host("view") }));
mock.module("../components/ui/Icon.tsx", () => ({ Icon: () => null }));
mock.module("lucide-react-native", () => ({
  MonitorIcon: () => null,
  PlusIcon: () => null,
  X: () => null,
}));

const DevicesScreenRoute = () => {
  const { default: DevicesScreen } = require("../app/account/devices.tsx") as {
    default: () => React.ReactNode;
  };
  return <DevicesScreen />;
};

mock.module("expo-router", () => ({
  Link: Passthrough,
  Stack: Object.assign(Passthrough, {
    Screen: ({ name }: { name: string }) =>
      name === "account/devices" ? <DevicesScreenRoute /> : null,
    Protected: Passthrough,
  }),
  router: { dismissTo: () => {} },
  useFocusEffect: () => {},
}));
mock.module("../global.css", () => ({}));
mock.module("../components/headers/useHeaderOptions.ts", () => ({ useHeaderOptions: () => ({}) }));
mock.module("../components/ApiCompatibilityGate.tsx", () => ({
  ApiCompatibilityGate: () => null,
  useApiCompatibilityGateShown: () => false,
}));
mock.module("../components/AppLockScreen.tsx", () => ({ AppLockScreen: () => null }));
mock.module("../components/CrashCountdownScreen.tsx", () => ({
  CrashCountdownScreen: () => null,
}));
mock.module("../components/OfflineBanner.tsx", () => ({ OfflineBanner: () => null }));
mock.module("../components/InAppNoticeBanner.tsx", () => ({ InAppNoticeBanner: () => null }));
mock.module("../components/ui/Alert.tsx", () => ({ AlertHost: () => null }));
mock.module("../lib/appLock.ts", () => ({ useAppLock: () => ({ locked: false, away: false }) }));
mock.module("../lib/notifications.ts", () => ({ useDismissNoticesWhenOpened: () => {} }));
mock.module("../lib/deviceActivation.ts", () => ({ useThisDeviceState: () => "active" }));
mock.module("../providers/DeletionCancellationNotice.tsx", () => ({
  DeletionCancellationNotice: () => null,
}));
mock.module("../providers/SessionDataCleanup.tsx", () => ({ SessionDataCleanup: () => null }));
mock.module("../providers/ThemeProvider.tsx", () => ({
  ThemeProvider: Passthrough,
  useAppTheme: () => "light",
}));
mock.module("../providers/TrackingProvider.tsx", () => ({ TrackingProvider: Passthrough }));

const LocationPermissionContext = createContext<{ permissionState: null } | null>(null);
const useLocationPermissions = () => {
  const context = useContext(LocationPermissionContext);
  if (!context)
    throw new Error("useLocationPermissions must be used within a LocationPermissionProvider");
  return context;
};
mock.module("../providers/LocationPermissionProvider.tsx", () => ({
  LocationPermissionProvider: ({ children }: { children?: React.ReactNode }) => (
    <LocationPermissionContext.Provider value={{ permissionState: null }}>
      {children}
    </LocationPermissionContext.Provider>
  ),
  useLocationPermissions,
}));
mock.module("../components/LocationSharingCard.tsx", () => ({
  LocationSharingCard: () => {
    useLocationPermissions();
    return React.createElement("location-sharing-card");
  },
}));

const device = {
  id: "device-1",
  name: "Pixel 8",
  icon: "phone",
  platform: "android",
  model: "Pixel 8",
  isCurrent: true,
  activatedAt: new Date("2026-11-01T09:00:00Z"),
  createdAt: new Date("2026-11-01T09:00:00Z"),
  lastSeenAt: new Date(),
  lastLocationAt: null,
  sharingPausedUntil: null,
};

mock.module("react-hook-form", () => ({
  useForm: () => ({
    control: {},
    handleSubmit: () => () => {},
    reset: () => {},
    setValue: () => {},
    watch: () => "phone",
  }),
}));
mock.module("@hookform/resolvers/zod", () => ({ zodResolver: () => {} }));
mock.module("@tanstack/react-query", () => ({
  QueryClientProvider: Passthrough,
  useMutation: () => ({ isPending: false, mutateAsync: async () => {} }),
  useMutationState: () => [],
  useQuery: (options: { key?: string }) => ({
    data: options.key === "devices" ? [device] : options.key === "viewers" ? [] : undefined,
    isError: false,
    isPending: false,
    refetch: async () => {},
  }),
  useQueryClient: () => ({ invalidateQueries: async () => {} }),
}));
mock.module("../components/headers/ScreenHeader.tsx", () => ({ ScreenHeader: () => null }));
mock.module("../components/LoadingIndicator.tsx", () => ({ LoadingIndicator: () => null }));
mock.module("../components/ui/Button.tsx", () => ({ Button: host("mock-button") }));
mock.module("../components/ui/Input.tsx", () => ({ Input: () => null }));
mock.module("../components/ui/Text.tsx", () => ({ Text: host("text") }));
mock.module("../components/ui/List.tsx", () => ({
  ListSection: Passthrough,
  ListRow: ({ onPress, title }: { onPress?: () => void; title: string }) =>
    React.createElement("mock-row", { onPress, title }),
}));
mock.module("../hooks/useLiveTrackingPositions.ts", () => ({
  useLiveTrackingPositions: () => ({ positions: [] }),
}));
mock.module("../lib/alert.ts", () => ({ Alert: { alert: () => {} } }));
mock.module("../lib/api.ts", () => ({
  queryClient: {},
  trpc: {
    account: {
      listDevices: { queryKey: () => [], queryOptions: () => ({ key: "devices" }) },
      locationSharing: { queryOptions: () => ({ key: "sharing" }) },
      updateDevice: { mutationOptions: () => ({}) },
    },
    groupMembership: {
      list: { queryOptions: () => ({ key: "groups" }) },
      listMemberDevices: { pathKey: () => [] },
    },
    viewerLink: {
      list: { queryKey: () => [], queryOptions: () => ({ key: "viewers" }) },
      signOut: { mutationKey: () => ["viewerLink.signOut"], mutationOptions: () => ({}) },
    },
  },
}));
mock.module("../lib/auth-client.ts", () => ({
  authClient: {
    useSession: () => ({ data: { user: { id: "user-1" } }, isPending: false }),
  },
}));
mock.module("../lib/deviceIcons.ts", () => ({
  deviceIconFor: () => ({ icon: () => null, label: "Phone" }),
  selectableDeviceIcons: [],
}));
mock.module("../lib/locationSharing.ts", () => ({ serverNow: () => Date.now() }));
mock.module("../lib/thisDeviceNoun.ts", () => ({ thisDeviceNoun: () => "phone" }));

const { default: RootLayout } = await import("../app/_layout.tsx");

let root: Root | null = null;

afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  root = null;
});

test("tapping a phone in Devices opens its edit dialog with location sharing", async () => {
  root = createRoot();
  await act(async () => root?.render(<RootLayout />));
  const [phone] = root.container.queryAll(
    (item) => item.type === "mock-row" && (item.props as { title: string }).title === "Pixel 8",
  );
  if (!phone) throw new Error("Missing the phone row");

  await act(async () => (phone.props as { onPress: () => void }).onPress());

  expect(JSON.stringify(root.container.children)).toContain("Edit device");
  expect(root.container.queryAll((item) => item.type === "location-sharing-card")).toHaveLength(1);
});
