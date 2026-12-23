import {
  CarIcon,
  CircleDotIcon,
  CloudOffIcon,
  type LucideIcon,
  MinusIcon,
  PauseIcon,
  PlaneIcon,
  RouteIcon,
} from "lucide-react-native";
import { type ReactNode, useRef } from "react";
import { Pressable, ScrollView, useWindowDimensions, View } from "react-native";
import { cn } from "../../lib/cn.ts";
import { drivingScore } from "../../lib/drivingScore.ts";
import { formatChapterLength, type LaneChapter } from "../../lib/timelineLane.ts";
import { Icon } from "../ui/Icon.tsx";
import { Text } from "../ui/Text.tsx";
import { DriveScoreBadge } from "./DriveBadges.tsx";

const KIND_ICON: Record<LaneChapter["kind"], LucideIcon> = {
  flight: PlaneIcon,
  moving: RouteIcon,
  noLocation: CloudOffIcon,
  notAvailable: MinusIcon,
  pause: PauseIcon,
  stay: CircleDotIcon,
};

export const TimelineDayLog = ({
  chapters,
  color,
  current,
  figures,
  footer,
  formatClock,
  formatLength,
  header,
  onPick,
  uses24HourClock,
}: {
  chapters: readonly LaneChapter[];
  color: string;
  current: LaneChapter | null;
  figures: ReadonlyArray<{ label: string; value: string }>;
  footer: ReactNode;
  formatClock: (time: number) => string;
  formatLength: (meters: number) => string;
  header: ReactNode;
  onPick: (chapter: LaneChapter) => void;
  uses24HourClock: boolean;
}) => {
  const { fontScale } = useWindowDimensions();
  const scroll = useRef<ScrollView>(null);
  return (
    <View className="flex-1 gap-3 px-5">
      <View className="flex-row flex-wrap gap-x-7 gap-y-1">
        {figures.map((figure) => (
          <View key={figure.label}>
            <Text className="text-lg font-semibold text-foreground">{figure.value}</Text>
            <Text className="text-sm text-secondary">{figure.label}</Text>
          </View>
        ))}
      </View>
      <ScrollView
        ref={scroll}
        nestedScrollEnabled
        className="flex-1"
        contentContainerClassName="pb-4"
      >
        <View className="gap-2">{header}</View>
        {chapters.map((chapter) => (
          <ChapterRow
            key={chapter.start}
            chapter={chapter}
            color={color}
            current={chapter === current}
            detail={[
              formatChapterLength(chapter.end - chapter.start),
              ...(chapter.distanceMeters > 0 ? [formatLength(chapter.distanceMeters)] : []),
              ...(chapter.drive?.record.passenger ? ["passenger"] : []),
            ].join(", ")}
            start={formatClock(chapter.start)}
            startWidth={(uses24HourClock ? 42 : 66) * Math.min(fontScale, 1.3)}
            onShown={(top) => scroll.current?.scrollTo({ animated: false, y: top - 72 })}
            onPress={() => onPick(chapter)}
          />
        ))}
        {footer}
      </ScrollView>
    </View>
  );
};

const ChapterRow = ({
  chapter,
  color,
  current,
  detail,
  onPress,
  onShown,
  start,
  startWidth,
}: {
  chapter: LaneChapter;
  color: string;
  current: boolean;
  detail: string;
  onPress: () => void;
  onShown: (top: number) => void;
  start: string;
  startWidth: number;
}) => {
  const travelling = chapter.kind === "moving" || chapter.kind === "flight";
  const score = chapter.drive ? (drivingScore(chapter.drive.record)?.score ?? null) : null;
  const shown = useRef(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${start}, ${chapter.title}, ${detail}${score === null ? "" : `, Driving score ${score}`}`}
      accessibilityHint={chapter.drive ? "Opens the drive" : "Shows this time on the map"}
      accessibilityState={{ selected: current }}
      disabled={chapter.kind === "notAvailable"}
      onLayout={(event) => {
        if (!current || shown.current) return;
        shown.current = true;
        onShown(event.nativeEvent.layout.y);
      }}
      onPress={onPress}
      className={cn(
        "min-h-14 flex-row items-center gap-3 rounded-2xl pl-2 pr-3 active:opacity-70",
        current && "bg-secondary",
      )}
    >
      <Text
        className="text-right text-sm text-secondary"
        maxFontSizeMultiplier={1.3}
        numberOfLines={1}
        style={{ width: startWidth }}
      >
        {start}
      </Text>
      <View className="w-8 items-center justify-center self-stretch">
        <View
          className="absolute bottom-0 top-0"
          style={
            travelling
              ? { backgroundColor: color, width: 6 }
              : {
                  borderColor: color,
                  borderLeftWidth: 2,
                  borderStyle: chapter.kind === "stay" ? "solid" : "dotted",
                  opacity: 0.35,
                  width: 2,
                }
          }
        />
        {travelling && !chapter.drive && chapter.kind !== "flight" ? null : (
          <View
            className={cn(
              "size-8 items-center justify-center rounded-full",
              !travelling && "bg-container",
            )}
            style={travelling ? { backgroundColor: color } : undefined}
          >
            {chapter.emoji ? (
              <Text style={{ fontSize: 16 }}>{chapter.emoji}</Text>
            ) : (
              <Icon
                as={chapter.drive ? CarIcon : KIND_ICON[chapter.kind]}
                size={18}
                className={travelling ? "text-white" : "text-foreground"}
              />
            )}
          </View>
        )}
      </View>
      <View className="min-w-0 flex-1 py-2">
        <Text className={cn("text-foreground", !travelling && "font-semibold")} numberOfLines={2}>
          {chapter.title}
        </Text>
        <Text className="text-sm text-secondary">{detail}</Text>
      </View>
      {score === null ? null : <DriveScoreBadge score={score} />}
    </Pressable>
  );
};
