import { afterEach, beforeEach, expect, jest, mock, test } from "bun:test";
import React, { act } from "react";
import { createRoot, type Root } from "test-renderer";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

let focused = true;
let selfLocation: object | null = null;
let sharing: { deviceId: string; paused: boolean; revisionPrefix: string }[] | undefined;
let mapProps: {
  markers: readonly { deviceId: string }[];
  onSelectDeviceId: (deviceId: string | null) => void;
  selectedDeviceId: string | null;
} | null = null;
const passThrough = ({ children }: { children?: React.ReactNode }) =>
  React.createElement("view", null, children);

mock.module("../../lib/crashAlertSync.ts", () => ({ useActiveCrash: () => null }));
mock.module("@tanstack/react-query", () => ({
  keepPreviousData: <T,>(previous: T) => previous,
  queryOptions: <T,>(options: T) => options,
  skipToken: Symbol("skipToken"),
  useQuery: ({ queryKey }: { queryKey?: unknown[] }) => ({
    data:
      queryKey?.[0] === "registeredDevice"
        ? { deviceId: "my-phone", publicKey: "key", userId: "me" }
        : queryKey?.[0] === "trackingQueueEviction"
          ? null
          : [],
  }),
  useQueries: () => [],
  useQueryClient: () => ({ invalidateQueries: async () => {} }),
  useMutation: () => ({ isPending: false, mutate: () => {} }),
}));
mock.module("../AnnouncementBanner.tsx", () => ({ AnnouncementBanner: () => null }));
mock.module("../NewSignInBanner.tsx", () => ({ NewSignInBanner: () => null }));
mock.module("./LocationSharingPausedBanner.tsx", () => ({
  LocationSharingPausedBanner: () => null,
}));
mock.module("../ui/Button.tsx", () => ({ Button: passThrough }));
mock.module("../ui/Text.tsx", () => ({ Text: passThrough }));
mock.module("./MapIntroCards.tsx", () => ({
  SetupChecklistCard: () => null,
  TourOfferCard: () => null,
}));
mock.module("../dialogs/InviteMemberToGroupDialog.tsx", () => ({
  InviteMemberToGroupDialog: () => null,
}));
mock.module("../../lib/mapIntro.ts", () => ({
  finishMapIntro: () => {},
  peopleTrayOpenKey: () => "tray",
  useMapIntro: () => null,
}));
mock.module("./NativeMap.tsx", () => ({
  NativeMap: (props: NonNullable<typeof mapProps>) => {
    mapProps = props;
    return null;
  },
}));
mock.module("../../lib/tracking.ts", () => ({
  dismissTrackingQueueEviction: async () => {},
  getTrackingQueueEviction: async () => null,
}));
mock.module("../../lib/placeSync.ts", () => ({
  confirmDeletePlace: () => {},
  groupPlacesQueryKey: (groupId: string) => ["groupPlaces", groupId],
  groupPlacesQueryOptions: () => ({ queryKey: ["groupPlaces"] }),
}));
mock.module("../../lib/networkStatus.ts", () => ({ useOfflineStatus: () => false }));
mock.module("expo-router", () => ({
  Link: passThrough,
  useLocalSearchParams: () => ({}),
  useRouter: () => ({ setParams: () => {} }),
}));
mock.module("@react-navigation/native", () => ({ useIsFocused: () => focused }));
mock.module("react-native", () => ({
  Platform: { OS: "ios" },
  AppState: { currentState: "active", addEventListener: () => ({ remove: () => {} }) },
  ScrollView: passThrough,
  View: passThrough,
}));
mock.module("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ bottom: 0, top: 0 }),
}));
mock.module("../../hooks/useGroupColorRevision.ts", () => ({ useGroupColorRevision: () => 0 }));
mock.module("../../hooks/useGroupKeyAccess.ts", () => ({ useCurrentGroupKeyAccess: () => [] }));
mock.module("../../hooks/useLiveTrackingPositions.ts", () => ({
  useLiveTrackingPositions: () => ({
    dropRemovedDevices: () => {},
    positions: [],
    status: { connection: "ok", groups: {}, membership: "loaded", sharing, undecryptable: [] },
  }),
}));
mock.module("../../hooks/useTrackingUploadTime.ts", () => ({ useTrackingUploadTime: () => null }));
mock.module("../../hooks/useSelfDeviceLocation.ts", () => ({
  useSelfDeviceLocation: () => selfLocation,
}));
mock.module("../../lib/api.ts", () => ({
  trpc: {
    auth: { providers: { queryOptions: () => ({}) } },
    groupMembership: {
      list: { queryOptions: () => ({}) },
      listMemberDevices: { queryOptions: () => ({}) },
    },
    groupTracking: { requestUpdate: { mutationOptions: () => ({}) } },
  },
}));
mock.module("../../lib/auth-client.ts", () => ({
  authClient: { useSession: () => ({ data: { user: { id: "me", image: null, name: "Alex" } } }) },
}));
mock.module("../../lib/groupColor.ts", () => ({ getGroupColor: () => "#FF1464" }));
mock.module("../../lib/personalNicknames.ts", () => ({ loadPersonalNicknames: async () => ({}) }));
mock.module("../../lib/storage.ts", () => ({
  storage: {
    getBoolean: () => undefined,
    getString: () => undefined,
    remove: () => {},
    set: () => {},
  },
}));
const { default: MapScreen } = await import("../../app/(tabs)/map/index.tsx");

let root: Root | null = null;
const render = async () => {
  root ??= createRoot();
  await act(async () => root?.render(<MapScreen />));
};
const here = { latitude: 51.5, longitude: -0.12, timestamp: "2026-11-19T10:00:00.000Z" };

beforeEach(async () => {
  jest.useFakeTimers();
  focused = true;
  selfLocation = here;
  sharing = undefined;
  await render();
  act(() => mapProps?.onSelectDeviceId("my-phone"));
  expect(mapProps?.selectedDeviceId).toBe("my-phone");
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  jest.useRealTimers();
});

test("your own card is still open after a long visit to another screen", async () => {
  focused = false;
  selfLocation = null;
  await render();
  act(() => jest.advanceTimersByTime(600_000));
  expect(mapProps?.selectedDeviceId).toBe("my-phone");

  focused = true;
  await render();
  act(() => jest.advanceTimersByTime(5_000));
  selfLocation = here;
  await render();
  act(() => jest.advanceTimersByTime(60_000));
  expect(mapProps?.selectedDeviceId).toBe("my-phone");
});

test("your own card closes when no location turns up", async () => {
  selfLocation = null;
  await render();
  act(() => jest.advanceTimersByTime(15_000));
  expect(mapProps?.selectedDeviceId).toBeNull();
});

test("your own card closes at once when you pause sharing", async () => {
  sharing = [{ deviceId: "my-phone", paused: true, revisionPrefix: "s0.1:" }];
  await render();
  expect(mapProps?.markers).toEqual([]);
  expect(mapProps?.selectedDeviceId).toBeNull();
});
