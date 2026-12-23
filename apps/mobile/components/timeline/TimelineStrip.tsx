import { CarIcon, PlaneIcon } from "lucide-react-native";
import { memo, useEffect, useMemo, useState } from "react";
import { type AccessibilityActionEvent, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  cancelAnimation,
  Easing,
  type SharedValue,
  useAnimatedStyle,
  useSharedValue,
  withDecay,
  withTiming,
} from "react-native-reanimated";
import Svg, { Defs, Line, Pattern, Rect } from "react-native-svg";
import { scheduleOnRN } from "react-native-worklets";
import { timelineStopJump } from "@openbeacon/client-core/timeline.ts";
import { timelineChapterAt } from "@openbeacon/client-core/timelineChapters.ts";
import {
  formatTimelineTick,
  TIMELINE_SCALES,
  timelineWindowTicks,
} from "@openbeacon/client-core/timelineClock.ts";
import type { useTimelineClock } from "../../hooks/useTimelineClock.ts";
import { useColors } from "../../lib/theme.ts";
import {
  type LaneChapter,
  nearestTimelineScale,
  type TimelineLane,
} from "../../lib/timelineLane.ts";
import { Icon } from "../ui/Icon.tsx";
import { Text } from "../ui/Text.tsx";
import { TimelineAvatar } from "./TimelineAvatar.tsx";

const LANE_GAP = 4;
const TOP = 8;
const TICK_WIDTH = 45;
const STEP_MS = 15 * 60_000;
const DRAWN_SPANS = 2;
const SHORTEST_PINCH_MS = 10 * 60_000;
const LONGEST_PINCH_MS = 14 * 60 * 60_000;

export const TimelineStrip = ({
  clock,
  day,
  laneHeight,
  lanes,
  onScale,
  onSeek,
  onWidth,
  scale,
  shownTime,
  stops,
  uses24HourClock,
  valueLabel,
}: {
  clock: ReturnType<typeof useTimelineClock>["scrubber"];
  day: { end: number; key: string; start: number };
  laneHeight: number;
  lanes: readonly TimelineLane[];
  onScale: (scale: number) => void;
  onSeek: (time: number) => void;
  onWidth: (width: number) => void;
  scale: number;
  shownTime: number;
  stops: readonly { start: number }[];
  uses24HourClock: boolean;
  valueLabel: string;
}) => {
  const { palette } = useColors();
  const [width, setWidth] = useState(0);
  const [pinchedScale, setPinchedScale] = useState<number | null>(null);
  const { bounds, onBegin, onEnd, time } = clock;
  const span = useSharedValue(scale);
  const draggedFrom = useSharedValue(0);
  const pinchedFrom = useSharedValue(scale);
  const pinchedTo = useSharedValue(scale);
  const pinching = useSharedValue(false);
  const dayStart = day.start;
  const drawnScale = Math.max(pinchedScale ?? scale, scale);

  useEffect(() => {
    span.value = withTiming(scale, { duration: 280, easing: Easing.out(Easing.cubic) });
  }, [scale, span]);

  const settlePinch = (reached: number) => {
    const nearest = nearestTimelineScale(reached);
    setPinchedScale(null);
    if (nearest === scale) span.value = withTiming(scale, { duration: 200 });
    else onScale(nearest);
  };
  const followPinch = (reached: number) => setPinchedScale(nearestTimelineScale(reached));
  const jumpTo = (at: number) => {
    const [only, another] = lanes;
    const tapped = only && !another ? timelineChapterAt(only.chapters, at) : null;
    onSeek(tapped?.start ?? at);
  };

  const pan = Gesture.Pan()
    .maxPointers(1)
    .activeOffsetX([-4, 4])
    .onBegin(() => {
      onBegin();
      cancelAnimation(time);
    })
    .onStart((event) => {
      draggedFrom.value = time.value + (event.translationX * span.value) / width;
    })
    .onUpdate((event) => {
      time.value = Math.min(
        Math.max(draggedFrom.value - (event.translationX * span.value) / width, bounds.value.from),
        bounds.value.to,
      );
    })
    .onEnd((event) => {
      time.value = withDecay(
        {
          clamp: [bounds.value.from, bounds.value.to],
          deceleration: 0.996,
          velocity: (-event.velocityX * span.value) / width,
        },
        () => onEnd(time.value),
      );
    });
  const pinch = Gesture.Pinch()
    .onStart(() => {
      pinching.value = true;
      pinchedFrom.value = span.value;
      pinchedTo.value = span.value;
    })
    .onUpdate((event) => {
      span.value = Math.min(
        Math.max(pinchedFrom.value / event.scale, SHORTEST_PINCH_MS),
        LONGEST_PINCH_MS,
      );
      if (Math.abs(Math.log2(span.value / pinchedTo.value)) < 0.5) return;
      pinchedTo.value = span.value;
      scheduleOnRN(followPinch, span.value);
    })
    .onEnd(() => scheduleOnRN(settlePinch, span.value));
  const tap = Gesture.Tap()
    .maxDistance(10)
    .onBegin(() => {
      pinching.value = false;
    })
    .onEnd((event) => {
      if (pinching.value) return;
      scheduleOnRN(jumpTo, time.value + ((event.x - width / 2) * span.value) / width);
    });

  const stripStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: width / 2 - ((time.value - dayStart) / span.value) * width }],
  }));

  const middle = dayStart + Math.round((shownTime - dayStart) / drawnScale) * drawnScale;
  const drawn = useMemo(
    () => ({
      end: middle + drawnScale * DRAWN_SPANS,
      start: middle - drawnScale * DRAWN_SPANS,
    }),
    [drawnScale, middle],
  );
  const ticks = useMemo(
    () =>
      width > 0
        ? timelineWindowTicks({
            day,
            labelWidth: TICK_WIDTH,
            trackWidth: width * DRAWN_SPANS * 2,
            window: drawn,
          })
        : [],
    [day, drawn, width],
  );
  const lanesHeight = lanes.length * (laneHeight + LANE_GAP) - LANE_GAP;
  const alone = lanes.length === 1;
  const scaleIndex = TIMELINE_SCALES.findIndex(({ value }) => value === scale);

  const onAccessibilityAction = (event: AccessibilityActionEvent) => {
    const at = Math.min(Math.max(time.value, bounds.value.from), bounds.value.to);
    const jump = (direction: "next" | "previous") => {
      const target = timelineStopJump({ direction, stops, time: at });
      if (target !== null) onSeek(target);
    };
    switch (event.nativeEvent.actionName) {
      case "increment":
        return onSeek(at + STEP_MS);
      case "decrement":
        return onSeek(at - STEP_MS);
      case "nextStop":
        return jump("next");
      case "previousStop":
        return jump("previous");
      case "zoomIn":
        return onScale(TIMELINE_SCALES[scaleIndex + 1]?.value ?? scale);
      case "zoomOut":
        return onScale(TIMELINE_SCALES[scaleIndex - 1]?.value ?? scale);
    }
  };

  return (
    <GestureDetector gesture={Gesture.Simultaneous(pinch, Gesture.Exclusive(pan, tap))}>
      <View
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel="Time of day"
        accessibilityValue={{ text: valueLabel }}
        accessibilityActions={[
          { name: "increment" },
          { name: "decrement" },
          { label: "Next stop", name: "nextStop" },
          { label: "Previous stop", name: "previousStop" },
          { label: "Zoom in", name: "zoomIn" },
          { label: "Zoom out", name: "zoomOut" },
        ]}
        onAccessibilityAction={onAccessibilityAction}
        className="overflow-hidden"
        style={{ height: lanesHeight + TOP + 28 }}
        onLayout={(event) => {
          setWidth(event.nativeEvent.layout.width);
          onWidth(event.nativeEvent.layout.width);
        }}
      >
        {width > 0 ? (
          <>
            <Animated.View className="absolute left-0" style={[{ top: TOP }, stripStyle]}>
              {lanes.map((lane, index) => (
                <View
                  key={lane.deviceId}
                  className="absolute left-0"
                  style={{ top: index * (laneHeight + LANE_GAP) }}
                >
                  {lane.chapters
                    .filter(({ end, start }) => end > drawn.start && start < drawn.end)
                    .map((chapter) => (
                      <Block
                        key={chapter.start}
                        alone={alone}
                        chapter={chapter}
                        color={lane.color}
                        dayStart={dayStart}
                        height={laneHeight}
                        inset={alone ? 10 : laneHeight + 16}
                        span={span}
                        time={time}
                        width={width}
                      />
                    ))}
                </View>
              ))}
              {ticks.map((at) => (
                <Tick
                  key={at}
                  at={at}
                  dayStart={dayStart}
                  label={formatTimelineTick(at, uses24HourClock)}
                  span={span}
                  top={lanesHeight + 6}
                  width={width}
                />
              ))}
            </Animated.View>
            {alone
              ? null
              : lanes.map((lane, index) => (
                  <View
                    key={lane.deviceId}
                    pointerEvents="none"
                    className="absolute left-1.5"
                    style={{ top: TOP + index * (laneHeight + LANE_GAP) - 1 }}
                  >
                    <TimelineAvatar person={lane} size={laneHeight + 2} />
                  </View>
                ))}
            <View
              pointerEvents="none"
              className="absolute w-[2px] bg-foreground"
              style={{ height: lanesHeight + 12, left: width / 2 - 1, top: 2 }}
            />
            <View
              pointerEvents="none"
              className="absolute top-0 size-2.5 rounded-full"
              style={{ backgroundColor: palette.foreground, left: width / 2 - 5 }}
            />
          </>
        ) : null}
      </View>
    </GestureDetector>
  );
};

const Block = memo(
  ({
    alone,
    chapter,
    color,
    dayStart,
    height,
    inset,
    span,
    time,
    width,
  }: {
    alone: boolean;
    chapter: LaneChapter;
    color: string;
    dayStart: number;
    height: number;
    inset: number;
    span: SharedValue<number>;
    time: SharedValue<number>;
    width: number;
  }) => {
    const { palette } = useColors();
    const [labelWidth, setLabelWidth] = useState(0);
    const { drive, emoji, end, kind, start, title } = chapter;
    const travelling = kind === "moving" || kind === "flight";
    const tall = height >= 32;
    const readable = height >= 18;
    const icon = drive ? CarIcon : kind === "flight" ? PlaneIcon : null;
    const style = useAnimatedStyle(() => ({
      left: ((start - dayStart) / span.value) * width,
      width: Math.max(((end - start) / span.value) * width - 2, 2),
    }));
    const labelStyle = useAnimatedStyle(() => {
      const left = ((start - time.value) / span.value) * width + width / 2;
      const size = ((end - start) / span.value) * width - 2;
      const offset = Math.min(Math.max(inset - left, 8), Math.max(size - labelWidth - 8, 8));
      return {
        opacity:
          labelWidth > 0 && size >= labelWidth + 12 && (alone || left + offset >= inset) ? 1 : 0,
        transform: [{ translateX: offset }],
      };
    });
    const badgeStyle = useAnimatedStyle(() => {
      const size = ((end - start) / span.value) * width - 2;
      return { opacity: size >= 22 && size < labelWidth + 12 ? 1 : 0 };
    });
    return (
      <Animated.View
        className="absolute overflow-hidden"
        style={[
          {
            backgroundColor: travelling
              ? color
              : kind === "stay"
                ? `${color}2E`
                : kind === "notAvailable"
                  ? palette.container
                  : "transparent",
            borderColor: palette["border-strong"],
            borderRadius: tall ? 10 : 6,
            borderStyle: kind === "pause" ? "dashed" : "solid",
            borderWidth: kind === "pause" || kind === "noLocation" ? 1.5 : 0,
            height,
          },
          style,
        ]}
      >
        {kind === "noLocation" ? <Hatch id={`hatch-${start}`} /> : null}
        {tall && (icon || emoji) ? (
          <Animated.View
            className="absolute inset-0 items-center justify-center"
            style={badgeStyle}
          >
            {icon ? (
              <Icon as={icon} size={18} className="text-white" />
            ) : (
              <Text style={{ fontSize: 14 }}>{emoji}</Text>
            )}
          </Animated.View>
        ) : null}
        {readable ? (
          <Animated.View
            className="absolute bottom-0 left-0 top-0 w-[320px] flex-row"
            style={labelStyle}
          >
            <View
              className="flex-row items-center gap-1.5"
              onLayout={(event) => setLabelWidth(event.nativeEvent.layout.width)}
            >
              {icon ? (
                <Icon as={icon} size={tall ? 18 : 14} className="text-white" />
              ) : emoji && tall ? (
                <Text style={{ fontSize: 15 }}>{emoji}</Text>
              ) : null}
              <Text
                className={
                  travelling ? "text-white" : kind === "stay" ? "text-foreground" : "text-secondary"
                }
                maxFontSizeMultiplier={1.2}
                numberOfLines={1}
                style={{
                  backgroundColor: kind === "noLocation" ? palette.card : undefined,
                  fontSize: tall ? 14 : 11,
                  fontWeight: "500",
                  lineHeight: tall ? 20 : 15,
                  paddingHorizontal: kind === "noLocation" ? 4 : 0,
                }}
              >
                {kind === "pause" ? "Paused" : title}
              </Text>
            </View>
          </Animated.View>
        ) : null}
      </Animated.View>
    );
  },
);

const Hatch = ({ id }: { id: string }) => {
  const { palette } = useColors();
  return (
    <Svg width="100%" height="100%" style={{ position: "absolute" }}>
      <Defs>
        <Pattern
          id={id}
          width={7}
          height={7}
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(45)"
        >
          <Line x1={0} y1={0} x2={0} y2={7} stroke={palette["border-strong"]} strokeWidth={2} />
        </Pattern>
      </Defs>
      <Rect width="100%" height="100%" fill={`url(#${id})`} />
    </Svg>
  );
};

const Tick = memo(
  ({
    at,
    dayStart,
    label,
    span,
    top,
    width,
  }: {
    at: number;
    dayStart: number;
    label: string;
    span: SharedValue<number>;
    top: number;
    width: number;
  }) => {
    const style = useAnimatedStyle(() => ({
      left: ((at - dayStart) / span.value) * width - 30,
    }));
    return (
      <Animated.View className="absolute w-[60px] items-center" style={[{ top }, style]}>
        <Text className="text-xs text-secondary" maxFontSizeMultiplier={1.2} numberOfLines={1}>
          {label}
        </Text>
      </Animated.View>
    );
  },
);
