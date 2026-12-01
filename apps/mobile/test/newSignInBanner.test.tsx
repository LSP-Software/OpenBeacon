import { expect, mock, test } from "bun:test";
import React, { act } from "react";
import { createRoot } from "test-renderer";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const View = ({ children }: { children?: React.ReactNode }) => <>{children}</>;
mock.module("expo-router", () => ({
  Link: ({
    children,
    href,
    onPress,
  }: {
    children?: React.ReactNode;
    href: unknown;
    onPress?: () => void;
  }) => React.createElement("mock-link", { href, onPress }, children),
  router: { dismissTo: () => {} },
}));
mock.module("@tanstack/react-query", () => ({
  useQuery: () => ({
    data: [{ activatedAt: null, id: "device-new", isCurrent: false, name: "New phone" }],
  }),
}));
mock.module("react-native", () => ({ View }));
mock.module("../lib/api.ts", () => ({
  trpc: { account: { listDevices: { queryOptions: () => ({}) } } },
}));
mock.module("../lib/storage.ts", () => ({
  storage: { getBoolean: () => false, set: () => {} },
}));
mock.module("../components/ui/Button.tsx", () => ({ Button: View }));
mock.module("../components/ui/Text.tsx", () => ({ Text: View }));

const { NewSignInBanner } = await import("../components/NewSignInBanner.tsx");
const { takeScannerOpening } = await import("../lib/scannerEntry.ts");

test("Yes, scan its code opens Add a device from the app", async () => {
  const root = createRoot();
  await act(async () => root.render(<NewSignInBanner subscribed />));
  const scanLink = root.container
    .queryAll((item) => item.type === "mock-link")
    .find((item) => (item.props as { href: unknown }).href === "/account/add-device");

  (scanLink?.props as { onPress?: () => void } | undefined)?.onPress?.();

  expect(takeScannerOpening("addDevice")).toBe(true);
  await act(async () => root.unmount());
});
