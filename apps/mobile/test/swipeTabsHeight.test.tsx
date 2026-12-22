import { expect, mock, test } from "bun:test";
import React, { act } from "react";
import { createRoot } from "test-renderer";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const host =
  (type: string) =>
  ({ children, ...props }: { children?: React.ReactNode }) =>
    React.createElement(type, props, children);
mock.module("react-native", () => ({
  Platform: { OS: "android" },
  Pressable: host("pressable"),
  useWindowDimensions: () => ({ width: 400 }),
  View: host("view"),
}));
mock.module("react-native-reanimated", () => ({
  default: {
    View: host("animated-view"),
    ScrollView: ({
      children,
      ref,
      ...props
    }: {
      children?: React.ReactNode;
      ref?: React.Ref<{ scrollTo: () => void }>;
    }) => {
      React.useImperativeHandle(ref, () => ({ scrollTo: () => {} }));
      return React.createElement("scroll", props, children);
    },
  },
  Extrapolation: { CLAMP: "clamp" },
  interpolate: () => 0,
  useAnimatedScrollHandler: () => () => {},
  useAnimatedStyle: () => ({}),
  useSharedValue: (value: number) => React.useRef({ value }).current,
}));
mock.module("../components/ui/Icon.tsx", () => ({ Icon: () => null }));
mock.module("../components/ui/Text.tsx", () => ({ Text: host("text") }));

const { SwipeTabs } = await import("../components/ui/SwipeTabs.tsx");

const tabs = [
  { value: "members", label: "Members" },
  { value: "history", label: "History" },
] as const;

const Screen = () => {
  const [value, setValue] = React.useState<"members" | "history">("members");
  return (
    <SwipeTabs
      tabs={tabs}
      value={value}
      onValueChange={setValue}
      renderScene={(tab) => React.createElement("scene", { tab })}
    />
  );
};

test("the page is only as tall as the open tab, and shows both tabs in full while moving between them", async () => {
  const root = createRoot();
  await act(async () => root.render(<Screen />));
  const scroll = () => {
    const [found] = root.container.queryAll((item) => item.type === "scroll");
    if (!found) throw new Error("Missing pager");
    return found.props as {
      style: { height?: number };
      onScrollBeginDrag: () => void;
      onMomentumScrollEnd: (event: unknown) => void;
    };
  };
  const measure = (tab: string, height: number) =>
    act(async () => {
      const [scene] = root.container.queryAll(
        (item) => item.type === "scene" && (item.props as { tab: string }).tab === tab,
      );
      if (!scene?.parent) throw new Error(`Missing ${tab} scene`);
      (scene.parent.props as { onLayout: (event: unknown) => void }).onLayout({
        nativeEvent: { layout: { height } },
      });
    });
  const settleAt = (x: number) =>
    act(async () => scroll().onMomentumScrollEnd({ nativeEvent: { contentOffset: { x } } }));

  await measure("members", 300);
  expect(scroll().style.height).toBe(300);

  await act(async () => scroll().onScrollBeginDrag());
  expect(scroll().style.height).toBeUndefined();
  await settleAt(400);
  await measure("history", 9_000);
  expect(scroll().style.height).toBe(9_000);

  const [members] = root.container.queryAll((item) => item.type === "pressable");
  if (!members) throw new Error("Missing Members tab");
  await act(async () => (members.props as { onPress: () => void }).onPress());
  expect(scroll().style.height).toBeUndefined();
  await settleAt(0);
  expect(scroll().style.height).toBe(300);
  await act(async () => root.unmount());
});
