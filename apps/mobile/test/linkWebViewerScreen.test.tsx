import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import { createViewerLinkRequest } from "@openbeacon/encryption";
import React, { act } from "react";
import { createRoot, type Root } from "test-renderer";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const alerts: unknown[][] = [];
let scan: ((event: { data: string }) => void) | undefined;
const stored = new Map<string, string>();

const View = ({ children }: { children?: React.ReactNode }) => <>{children}</>;
mock.module("expo-router", () => ({ router: { back: () => {}, push: () => {} } }));
mock.module("expo-camera", () => ({
  CameraView: ({ onBarcodeScanned }: { onBarcodeScanned?: (event: { data: string }) => void }) => {
    scan = onBarcodeScanned;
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
mock.module("../components/headers/ScreenHeader.tsx", () => ({ ScreenHeader: () => null }));
mock.module("../components/LoadingIndicator.tsx", () => ({ LoadingIndicator: () => null }));
mock.module("../components/ui/Button.tsx", () => ({
  Button: ({ children, onPress }: { children?: React.ReactNode; onPress?: () => void }) =>
    React.createElement("mock-button", { onPress }, children),
}));
mock.module("../components/ui/Text.tsx", () => ({ Text: View }));
mock.module("../lib/alert.ts", () => ({
  Alert: {
    alert: (...args: unknown[]) => {
      alerts.push(args);
    },
  },
}));
mock.module("../lib/storage.ts", () => ({
  storage: {
    getString: (key: string) => stored.get(key),
    set: (key: string, value: string) => stored.set(key, value),
    remove: (key: string) => stored.delete(key),
  },
}));
mock.module("../lib/api.ts", () => ({
  trpc: { viewerLink: { list: { queryKey: () => [] } } },
  trpcClient: {},
}));
mock.module("../lib/appLock.ts", () => ({ confirmWithPhoneLock: async () => "confirmed" }));
mock.module("../lib/deviceKeys.ts", () => ({ ensureDeviceKeyRegistration: async () => ({}) }));
mock.module("../lib/accountSession.ts", () => ({ startAccountRound: () => ({}) }));
mock.module("../lib/notifications.ts", () => ({ showEventNotice: async () => true }));
mock.module("../lib/historyKeys.ts", () => ({ getStoredHistoryKey: async () => null }));

const { default: LinkWebViewerScreen } = await import("../app/account/link-web-viewer.tsx");

let root: Root | null = null;
const rendered = () => JSON.stringify(root?.container.toJSON());
const server = "https://api.openbeacon.net";

const pressButton = async (label: string) => {
  const button = root?.container
    .queryAll((item) => item.type === "mock-button")
    .find((item) => JSON.stringify(item.children).includes(label));
  if (!button) throw new Error(`Missing button ${label}`);
  await act(async () => (button.props as { onPress: () => void }).onPress());
};

const openScanner = async () => {
  root = createRoot();
  await act(async () => root?.render(<LinkWebViewerScreen />));
};

const withNonCanonicalKey = (code: string) => {
  const parts = code.split(":");
  parts[3] = `${parts[3]?.slice(0, 42)}B`;
  return parts.join(":");
};

beforeEach(() => {
  alerts.length = 0;
});

afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  root = null;
});

test("a crafted code says it isn't a web viewer code, and Scan again then reads a real one", async () => {
  await openScanner();

  await act(async () =>
    scan?.({ data: withNonCanonicalKey(createViewerLinkRequest({ server }).code) }),
  );
  expect(rendered()).toContain("That isn’t a web viewer code.");
  expect(alerts).toEqual([]);

  await pressButton("Scan again");
  await act(async () => scan?.({ data: createViewerLinkRequest({ server }).code }));
  expect(rendered()).toContain("Link this web viewer?");
});

test("a code from a newer web viewer asks for an app update", async () => {
  await openScanner();

  await act(async () =>
    scan?.({
      data: createViewerLinkRequest({ server }).code.replace(
        "openbeacon-viewer:1:",
        "openbeacon-viewer:2:",
      ),
    }),
  );

  expect(rendered()).toContain("Update OpenBeacon on this phone to link this web viewer.");
  expect(rendered()).not.toContain("That isn’t a web viewer code.");
  expect(rendered()).toContain("Scan again");
});

test("the confirm step says to link only a web viewer opened at the shown address", async () => {
  await openScanner();

  await act(async () => scan?.({ data: createViewerLinkRequest({ server }).code }));

  expect(rendered()).toContain("Only link a web viewer you opened yourself at");
  expect(rendered()).toContain("viewer.openbeacon.net");
});
