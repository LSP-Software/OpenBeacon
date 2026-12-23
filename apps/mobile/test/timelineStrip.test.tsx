import { expect, mock, test } from "bun:test";
import React, { act, type ReactNode } from "react";
import type { SharedValue } from "react-native-reanimated";
import { createRoot } from "test-renderer";
import type { LaneChapter } from "../lib/timelineLane.ts";
import type { TestGestureHandlers } from "./gestureHandlerTestModule.ts";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const element =
  (type: string) =>
  ({ children, ...props }: { children?: ReactNode }) =>
    React.createElement(type, props, children);

mock.module("react-native", () => ({ View: element("view") }));
mock.module("react-native-reanimated", () => ({
  default: { View: element("animated-view") },
  cancelAnimation: () => {},
  Easing: { cubic: () => 0, out: () => 0 },
  useAnimatedStyle: (style: () => object) => style(),
  useSharedValue: <T,>(value: T) => React.useRef({ value }).current,
  withDecay: ({ clamp, velocity }: { clamp: [number, number]; velocity: number }) =>
    Math.min(Math.max(velocity, clamp[0]), clamp[1]),
  withTiming: <T,>(value: T) => value,
}));
mock.module("react-native-worklets", () => ({
  scheduleOnRN: <T extends unknown[]>(run: (...values: T) => void, ...values: T) => run(...values),
}));
mock.module("react-native-svg", () => ({
  Defs: element("defs"),
  Line: element("line"),
  Pattern: element("pattern"),
  Rect: element("rect"),
  default: element("svg"),
}));
mock.module("../lib/theme.ts", () => ({
  useColors: () => ({ palette: new Proxy({}, { get: () => "#000000" }) }),
}));
mock.module("../components/ui/Icon.tsx", () => ({ Icon: element("icon") }));
mock.module("../components/ui/Text.tsx", () => ({ Text: element("text") }));
mock.module("../components/timeline/TimelineAvatar.tsx", () => ({
  TimelineAvatar: element("avatar"),
}));

const { TimelineStrip } = await import("../components/timeline/TimelineStrip.tsx");

const HOUR = 60 * 60_000;
const start = new Date(2026, 10, 19).getTime();
const at = (hour: number) => start + hour * HOUR;
const day = { end: at(24), key: "2026-11-19", start };

const chapter = (
  from: number,
  to: number,
  kind: LaneChapter["kind"],
  title: string,
): LaneChapter => ({
  distanceMeters: 0,
  drive: null,
  emoji: null,
  end: at(to),
  kind,
  placeId: null,
  start: at(from),
  title,
  toPlaceId: null,
});

const lane = (name: string) => ({
  chapters: [
    chapter(0, 8, "stay", "Home"),
    chapter(8, 9, "moving", "Moving to Work"),
    chapter(9, 17, "stay", "Work"),
    chapter(17, 24, "stay", "Home"),
  ],
  color: "#ff0000",
  deviceId: name,
  image: null,
  initials: name,
  isSelf: false,
  name,
  userId: name,
});

const renderStrip = async ({
  hour = 12,
  lanes = [lane("Maya")],
  scale = 3 * HOUR,
}: { hour?: number; lanes?: ReturnType<typeof lane>[]; scale?: number } = {}) => {
  const time = { value: at(hour) } as unknown as SharedValue<number>;
  const bounds = { value: { from: at(0), to: at(20) } } as unknown as SharedValue<{
    from: number;
    to: number;
  }>;
  const events: string[] = [];
  const seeks: number[] = [];
  const scales: number[] = [];
  const root = createRoot();
  await act(async () =>
    root.render(
      <TimelineStrip
        clock={{
          bounds,
          onBegin: () => {
            events.push("begin");
          },
          onEnd: () => {
            events.push("end");
          },
          time,
        }}
        day={day}
        laneHeight={40}
        lanes={lanes}
        onScale={(value) => scales.push(value / HOUR)}
        onSeek={(value) => seeks.push((value - start) / HOUR)}
        onWidth={() => {}}
        scale={scale}
        shownTime={time.value}
        stops={[{ start: at(0) }, { start: at(9) }, { start: at(17) }]}
        uses24HourClock
        valueLabel="12:00, At Work"
      />,
    ),
  );
  const strip = () =>
    root.container.queryAll((node) => node.props["accessibilityRole"] === "adjustable")[0];
  const onLayout = strip()?.props["onLayout"] as
    ((event: { nativeEvent: { layout: { width: number } } }) => void) | undefined;
  await act(async () => onLayout?.({ nativeEvent: { layout: { width: 300 } } }));
  const detector = root.container.queryAll((node) => node.type === "gesture-detector")[0];
  const pinch = detector?.props["gesture"] as {
    handlers: TestGestureHandlers;
    others: [{ gestures: [{ handlers: TestGestureHandlers }, { handlers: TestGestureHandlers }] }];
  };
  const [pan, tap] = pinch.others[0].gestures;
  return {
    action: (actionName: string) => {
      const onAction = strip()?.props["onAccessibilityAction"] as
        ((event: { nativeEvent: { actionName: string } }) => void) | undefined;
      onAction?.({ nativeEvent: { actionName } });
    },
    events,
    hour: () => (time.value - start) / HOUR,
    pan: pan.handlers,
    pinch: pinch.handlers,
    scales,
    seeks,
    tap: tap.handlers,
    texts: () =>
      root.container.queryAll((node) => node.type === "text").map((node) => node.children.join("")),
    unmount: () => act(async () => root.unmount()),
  };
};

test("dragging moves the day under the needle and stops at the ends of the day's data", async () => {
  const strip = await renderStrip();
  strip.pan["onBegin"]?.({});
  strip.pan["onStart"]?.({ translationX: 0 });
  strip.pan["onUpdate"]?.({ translationX: 100 });
  expect(strip.hour()).toBe(11);
  strip.pan["onUpdate"]?.({ translationX: -200 });
  expect(strip.hour()).toBe(14);
  strip.pan["onUpdate"]?.({ translationX: -5_000 });
  expect(strip.hour()).toBe(20);
  strip.pan["onUpdate"]?.({ translationX: 5_000 });
  expect(strip.hour()).toBe(0);
  expect(strip.events).toEqual(["begin"]);
  await strip.unmount();
});

test("tapping a block goes to its start, and with several people to the tapped time", async () => {
  const one = await renderStrip({ hour: 9 });
  one.tap["onBegin"]?.({});
  one.tap["onEnd"]?.({ x: 100 });
  one.tap["onEnd"]?.({ x: 250 });
  expect(one.seeks).toEqual([8, 9]);
  await one.unmount();
  const several = await renderStrip({ hour: 9, lanes: [lane("Maya"), lane("Theo")] });
  several.tap["onEnd"]?.({ x: 250 });
  expect(several.seeks).toEqual([10]);
  await several.unmount();
});

test("pinching settles on the closest scale without moving the time", async () => {
  const strip = await renderStrip();
  strip.tap["onBegin"]?.({});
  strip.pinch["onStart"]?.({});
  await act(async () => strip.pinch["onUpdate"]?.({ scale: 2.7 }));
  await act(async () => strip.pinch["onEnd"]?.({}));
  strip.tap["onEnd"]?.({ x: 10 });
  expect(strip.scales).toEqual([1]);
  expect(strip.seeks).toEqual([]);
  expect(strip.hour()).toBe(12);
  await strip.unmount();
});

test("only the blocks near the shown time are drawn", async () => {
  const near = await renderStrip({ hour: 12, scale: HOUR });
  expect(near.texts().filter((text) => /[a-z]/i.test(text))).toEqual(["Work"]);
  await near.unmount();
  const wide = await renderStrip({ hour: 12, scale: 12 * HOUR });
  expect(wide.texts()).toContain("Moving to Work");
  await wide.unmount();
});

test("a screen reader can step the time, jump between stops and zoom", async () => {
  const strip = await renderStrip();
  for (const name of ["increment", "decrement", "nextStop", "previousStop"]) strip.action(name);
  expect(strip.seeks).toEqual([12.25, 11.75, 17, 9]);
  strip.action("zoomIn");
  strip.action("zoomOut");
  expect(strip.scales).toEqual([1, 6]);
  await strip.unmount();
  const closest = await renderStrip({ scale: HOUR / 4 });
  closest.action("zoomIn");
  expect(closest.scales).toEqual([0.25]);
  await closest.unmount();
});
