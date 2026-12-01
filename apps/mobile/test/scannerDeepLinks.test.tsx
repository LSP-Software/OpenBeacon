import { expect, mock, test } from "bun:test";
import { act, type ReactNode } from "react";
import { createRoot } from "test-renderer";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const dismissedTo: string[] = [];
let cameras = 0;

const View = ({ children }: { children?: ReactNode }) => <>{children}</>;
mock.module("expo-router", () => ({
  router: {
    back: () => {},
    dismissTo: (route: string) => {
      dismissedTo.push(route);
    },
    push: () => {},
  },
}));
mock.module("expo-camera", () => ({
  CameraView: () => {
    cameras += 1;
    return null;
  },
  useCameraPermissions: () => [
    { canAskAgain: true, granted: true },
    async () => ({}),
    async () => ({}),
  ],
}));
mock.module("@tanstack/react-query", () => ({
  useQuery: () => ({ data: "viewer.openbeacon.net", isPending: false, isError: false }),
  useQueryClient: () => ({ invalidateQueries: async () => {} }),
}));
mock.module("react-native", () => ({
  AccessibilityInfo: { announceForAccessibility: () => {} },
  AppState: { currentState: "active", addEventListener: () => ({ remove: () => {} }) },
  Linking: { openSettings: async () => {} },
  ScrollView: View,
  View,
}));
mock.module("../lib/pendingJoinCode.ts", () => ({ saveJoinLinkForAfterSetup: () => false }));
mock.module("../components/headers/ScreenHeader.tsx", () => ({ ScreenHeader: () => null }));
mock.module("../components/LoadingIndicator.tsx", () => ({ LoadingIndicator: () => null }));
mock.module("../components/ui/Button.tsx", () => ({ Button: View }));
mock.module("../components/ui/Text.tsx", () => ({ Text: View }));
mock.module("../lib/alert.ts", () => ({ Alert: { alert: () => {} } }));
mock.module("../lib/storage.ts", () => ({
  storage: { getString: () => undefined, set: () => {}, remove: () => {} },
}));
mock.module("../lib/api.ts", () => ({
  trpc: {
    account: { listDevices: { queryKey: () => [] } },
    viewerLink: { list: { queryKey: () => [] } },
  },
  trpcClient: {},
}));
mock.module("../lib/appLock.ts", () => ({ confirmWithPhoneLock: async () => "confirmed" }));
mock.module("../lib/deviceKeys.ts", () => ({ ensureDeviceKeyRegistration: async () => ({}) }));
mock.module("../lib/heldHistoryKeys.ts", () => ({ readHeldHistoryKeys: async () => ({}) }));
mock.module("../lib/accountSession.ts", () => ({ startAccountRound: () => ({}) }));
mock.module("../lib/notifications.ts", () => ({ showEventNotice: async () => true }));
mock.module("../lib/deviceLink.ts", () => ({
  approveDeviceLink: async () => {},
  lookUpDeviceLink: async () => ({}),
}));

const { screenForLink } = await import("./routeScreen.testUtil.ts");
const { redirectSystemPath } = await import("../app/+native-intent.tsx");
const { default: LinkWebViewerScreen } = await import("../app/account/link-web-viewer.tsx");
const { default: AddDeviceScreen } = await import("../app/account/add-device.tsx");

const scanners: Record<string, () => ReactNode> = {
  "account/link-web-viewer": LinkWebViewerScreen,
  "account/add-device": AddDeviceScreen,
};

const linksTo = (name: string) => {
  const withTab = name.replace("-", "\t-");
  return [
    `openbeacon:///account/${name}`,
    `openbeacon://account/${name}`,
    `/account/${name}`,
    `openbeacon:///account//${name}`,
    `openbeacon://account//${name}`,
    `openbeacon:///account/./${name}`,
    `openbeacon:///account/x/../${name}`,
    `openbeacon://expo-development-client/?url=${encodeURIComponent(`openbeacon:///account/${name}`)}`,
    `openbeacon://expo-development-client/?url=${encodeURIComponent(`/account/${name}`)}`,
    `openbeacon://expo-development-client/?url=${encodeURIComponent(
      `openbeacon://expo-development-client/?url=${encodeURIComponent(`openbeacon:///account/${name}`)}`,
    )}`,
    `openbeacon://user@account/${name}`,
    `openbeacon://user:pw@account/${name}`,
    `openbeacon://@account/${name}`,
    `openbeacon:account/${name}`,
    `openbeacon:///account\\${name}`,
    `openbeacon:///account/${withTab}`,
    `openbeacon:///acc\nount/${name}`,
    `openbeacon:///account/${name} `,
    `openbeacon:///account/${name}\u0000`,
    ` openbeacon:///account/${name}`,
  ];
};

test("every outside link that reaches a scanner ends on Devices without the camera", async () => {
  const links = [...linksTo("link-web-viewer"), ...linksTo("add-device")];
  const reached: string[] = [];
  for (const link of links) {
    const routed = await redirectSystemPath({ path: link, initial: true });
    const Scanner = routed === null ? undefined : scanners[screenForLink(routed)];
    if (!Scanner) continue;
    reached.push(link);
    dismissedTo.length = 0;
    cameras = 0;
    const root = createRoot();
    await act(async () => root.render(<Scanner />));
    await act(async () => root.unmount());

    expect({ link, dismissedTo, cameras }).toEqual({
      link,
      dismissedTo: ["/account/devices"],
      cameras: 0,
    });
  }
  expect(reached).toEqual(links);
});
