import { expect, mock, test } from "bun:test";
import React, { act } from "react";
import { createRoot } from "test-renderer";
import { createReactNativeTestModule } from "../test/reactNativeTestModule.ts";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const styles: unknown[] = [];
const stored = new Map<string, string>();
mock.module("react-native", () => ({
  ...createReactNativeTestModule({ platformOS: "android" }),
  useColorScheme: () => "light",
  View: ({ children, style }: { children?: React.ReactNode; style?: unknown }) => {
    styles.push(style);
    return React.createElement("view", null, children);
  },
}));
mock.module("nativewind", () => ({ vars: (values: Record<string, string>) => ({ ...values }) }));
mock.module("expo-status-bar", () => ({ StatusBar: () => null }));
mock.module("../lib/storage.ts", () => ({
  storage: {
    getString: (key: string) => stored.get(key),
    set: (key: string, value: string) => void stored.set(key, value),
  },
}));

const { ThemeProvider, useTheme } = await import("./ThemeProvider.tsx");

let theme: ReturnType<typeof useTheme> | null = null;
let consumerRenders = 0;
const Consumer = React.memo(() => {
  theme = useTheme();
  consumerRenders += 1;
  return null;
});

test("the palette and theme only change when the theme does, so navigation doesn't restyle every screen", async () => {
  const root = createRoot();
  const render = () =>
    act(async () =>
      root.render(
        <ThemeProvider>
          <Consumer />
        </ThemeProvider>,
      ),
    );
  await render();
  await render();
  expect(styles).toHaveLength(2);
  expect(styles[1]).toBe(styles[0]);
  expect(consumerRenders).toBe(1);

  await act(async () => theme?.setAppThemePreference("dark"));
  expect(styles.at(-1)).not.toEqual(styles[0]);
  expect(theme?.appTheme).toBe("dark");
  await act(async () => root.unmount());
});
