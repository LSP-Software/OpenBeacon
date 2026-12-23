import { memo, useMemo, useState } from "react";
import { View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, { cancelAnimation, useAnimatedStyle } from "react-native-reanimated";
import Svg, { Path } from "react-native-svg";
import type { useTimelineClock } from "../../hooks/useTimelineClock.ts";
import { useColors } from "../../lib/theme.ts";
import type { TimelineLane } from "../../lib/timelineLane.ts";

const LANE_GAP = 2;

export const TimelineOverview = ({
  clock,
  day,
  lanes,
  scale,
}: {
  clock: ReturnType<typeof useTimelineClock>["scrubber"];
  day: { end: number; start: number };
  lanes: readonly TimelineLane[];
  scale: number;
}) => {
  const [width, setWidth] = useState(0);
  const { bounds, onBegin, onEnd, time } = clock;
  const dayStart = day.start;
  const length = day.end - dayStart;
  const laneHeight = lanes.length === 1 ? 6 : 3;
  const height = lanes.length * (laneHeight + LANE_GAP) - LANE_GAP;
  const frameWidth = Math.max((scale / length) * width, 14);
  const frameStyle = useAnimatedStyle(() => ({
    transform: [
      {
        translateX: Math.min(
          Math.max(((time.value - dayStart) / length) * width - frameWidth / 2, 0),
          width - frameWidth,
        ),
      },
    ],
  }));
  const moveTo = (x: number) => {
    "worklet";
    time.value = Math.min(
      Math.max(dayStart + (x / width) * length, bounds.value.from),
      bounds.value.to,
    );
  };
  const gesture = Gesture.Pan()
    .minDistance(0)
    .maxPointers(1)
    .onBegin((event) => {
      onBegin();
      cancelAnimation(time);
      moveTo(event.x);
    })
    .onUpdate((event) => moveTo(event.x))
    .onFinalize(() => onEnd(time.value));

  return (
    <GestureDetector gesture={gesture}>
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        className="h-11 justify-center"
        onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      >
        {width > 0 ? (
          <View pointerEvents="none" className="justify-center">
            <View className="overflow-hidden rounded-md">
              <Lanes
                height={height}
                laneHeight={laneHeight}
                lanes={lanes}
                length={length}
                start={dayStart}
                width={width}
              />
            </View>
            <Animated.View
              className="absolute left-0 rounded-md border-2 border-foreground"
              style={[{ height: height + 12, width: frameWidth }, frameStyle]}
            />
          </View>
        ) : null}
      </View>
    </GestureDetector>
  );
};

const Lanes = memo(
  ({
    height,
    laneHeight,
    lanes,
    length,
    start,
    width,
  }: {
    height: number;
    laneHeight: number;
    lanes: readonly TimelineLane[];
    length: number;
    start: number;
    width: number;
  }) => {
    const { palette } = useColors();
    const paths = useMemo(() => {
      const bar = (from: number, to: number, top: number) => {
        const x = ((from - start) / length) * width;
        const size = Math.max(((to - from) / length) * width, 1.5);
        return `M${x} ${top}h${size}v${laneHeight}h${-size}z`;
      };
      return lanes.map((lane, index) => {
        const top = index * (laneHeight + LANE_GAP);
        const barsOf = (...kinds: string[]) =>
          lane.chapters
            .filter(({ kind }) => kinds.includes(kind))
            .map((chapter) => bar(chapter.start, chapter.end, top))
            .join("");
        return {
          all: bar(start, start + length, top),
          color: lane.color,
          id: lane.deviceId,
          stays: barsOf("stay"),
          trips: barsOf("moving", "flight"),
        };
      });
    }, [laneHeight, lanes, length, start, width]);
    return (
      <Svg width={width} height={height}>
        {paths.map(({ all, color, id, stays, trips }) => [
          <Path key={`${id}:all`} d={all} fill={palette.container} />,
          ...(stays ? [<Path key={`${id}:stays`} d={stays} fill={color} opacity={0.3} />] : []),
          ...(trips ? [<Path key={`${id}:trips`} d={trips} fill={color} />] : []),
        ])}
      </Svg>
    );
  },
);
