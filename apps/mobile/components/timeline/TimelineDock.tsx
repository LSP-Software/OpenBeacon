import { ChevronUpIcon, LocateFixedIcon, PauseIcon, PlayIcon } from "lucide-react-native";
import { type ReactNode, useState } from "react";
import { Platform, Pressable, useWindowDimensions, View } from "react-native";
import Animated, { type SharedValue, useAnimatedStyle } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { cn } from "../../lib/cn.ts";
import { MapIconButton } from "../map/MapControls.tsx";
import { MapSurface } from "../map/MapSurface.tsx";
import { Icon } from "../ui/Icon.tsx";
import { Text } from "../ui/Text.tsx";

const WIDE = 720;

export const TimelineDock = ({
  canPlay,
  clock,
  clockLabel,
  follow,
  loading,
  message,
  notice,
  onHeight,
  onOpenDetails,
  onPlay,
  onShow,
  overview,
  playing,
  progress,
  scale,
  shown,
  status,
  strip,
}: {
  canPlay: boolean;
  clock: ReactNode;
  clockLabel: string;
  follow: { label: string; onPress: () => void } | null;
  loading: boolean;
  message: ReactNode;
  notice: ReactNode;
  onHeight: (height: number) => void;
  onOpenDetails: () => void;
  onPlay: () => void;
  onShow: () => void;
  overview: ReactNode;
  playing: boolean;
  progress: SharedValue<number>;
  scale: ReactNode;
  shown: boolean;
  status: { detail: string; title: string };
  strip: ReactNode;
}) => {
  const insets = useSafeAreaInsets();
  const wide = useWindowDimensions().width >= WIDE;
  const [height, setHeight] = useState(0);
  const [readyHeight, setReadyHeight] = useState(0);
  const below = wide ? insets.bottom + 16 : 0;
  const dockStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: (1 - progress.value) * (height + 80) }],
  }));
  const pillStyle = useAnimatedStyle(() => ({
    opacity: 1 - progress.value,
    transform: [{ translateY: progress.value * 60 }],
  }));
  const play = <PlayButton disabled={!canPlay} playing={playing} size={52} onPress={onPlay} />;
  const statusButton = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${status.title}, ${status.detail}`}
      accessibilityHint="Shows the whole day, Drives and the weekly report"
      onPress={onOpenDetails}
      className={cn("min-h-11 min-w-0 justify-center active:opacity-60", !wide && "flex-1")}
    >
      <View className="flex-row items-center gap-1">
        <Text className="shrink font-semibold text-foreground" numberOfLines={1}>
          {status.title}
        </Text>
        <Icon as={ChevronUpIcon} size={16} className="text-secondary" />
      </View>
      <Text
        adjustsFontSizeToFit
        className="text-sm text-secondary"
        minimumFontScale={0.7}
        numberOfLines={1}
      >
        {status.detail}
      </Text>
    </Pressable>
  );

  return (
    <>
      <Animated.View
        accessibilityElementsHidden={!shown}
        importantForAccessibility={shown ? "auto" : "no-hide-descendants"}
        pointerEvents={shown ? "box-none" : "none"}
        className="absolute inset-x-0 bottom-0"
        style={dockStyle}
      >
        {follow ? (
          <View className="mb-3 mr-3 self-end">
            <MapSurface radius={Platform.OS === "ios" ? 24 : 16}>
              <MapIconButton
                icon={LocateFixedIcon}
                accessibilityLabel={follow.label}
                onPress={follow.onPress}
              />
            </MapSurface>
          </View>
        ) : null}
        <View
          key={loading ? "loading" : "ready"}
          className="bg-card shadow-lg shadow-black/20"
          style={[
            { minHeight: loading ? readyHeight : 0 },
            wide
              ? { borderRadius: 28, marginBottom: below, marginHorizontal: 16 }
              : {
                  borderTopLeftRadius: 28,
                  borderTopRightRadius: 28,
                  paddingBottom: insets.bottom + 6,
                },
          ]}
          onLayout={(event) => {
            const measured = event.nativeEvent.layout.height;
            setHeight(measured + below);
            if (!loading) setReadyHeight(measured);
            onHeight(measured + below);
          }}
        >
          {message ? (
            <View className="flex-1 justify-center px-5 py-3">{message}</View>
          ) : wide ? (
            <>
              <View className="flex-row items-center gap-4 py-3 pl-5 pr-4">
                <View style={{ width: 168 }}>
                  {clock}
                  {statusButton}
                </View>
                <View className="min-w-0 flex-1 overflow-hidden rounded-2xl">
                  {overview}
                  {strip}
                </View>
                {scale}
                {play}
              </View>
              {notice}
            </>
          ) : (
            <>
              <View className="flex-row items-center gap-3 px-5 pt-3">
                {clock}
                {statusButton}
                {play}
              </View>
              <View className="flex-row items-center gap-3 pl-5 pr-4">
                <View className="min-w-0 flex-1">{overview}</View>
                {scale}
              </View>
              {strip}
              {notice}
            </>
          )}
        </View>
      </Animated.View>

      <Animated.View
        accessibilityElementsHidden={shown}
        importantForAccessibility={shown ? "no-hide-descendants" : "auto"}
        pointerEvents={shown ? "none" : "box-none"}
        className="absolute inset-x-0 items-center"
        style={[{ bottom: insets.bottom + 12 }, pillStyle]}
      >
        <View className="flex-row items-center gap-3 rounded-full bg-card p-1.5 shadow-md shadow-black/20">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${clockLabel}, ${status.title}. Show the controls`}
            onPress={onShow}
            className="min-h-11 flex-row items-center gap-3 pl-3.5 active:opacity-60"
          >
            <Text
              className="text-lg font-semibold text-foreground"
              maxFontSizeMultiplier={1.3}
              style={{ fontVariant: ["tabular-nums"] }}
            >
              {clockLabel}
            </Text>
            <Text className="max-w-[180px] text-foreground" numberOfLines={1}>
              {status.title}
            </Text>
          </Pressable>
          <PlayButton disabled={!canPlay} playing={playing} size={44} onPress={onPlay} />
        </View>
      </Animated.View>
    </>
  );
};

const PlayButton = ({
  disabled,
  onPress,
  playing,
  size,
}: {
  disabled: boolean;
  onPress: () => void;
  playing: boolean;
  size: number;
}) => (
  <Pressable
    accessibilityRole="button"
    accessibilityLabel={playing ? "Pause" : "Play"}
    accessibilityState={{ disabled }}
    disabled={disabled}
    onPress={onPress}
    className={cn(
      "items-center justify-center rounded-full bg-action active:opacity-80",
      disabled && "opacity-50",
    )}
    style={{ height: size, width: size }}
  >
    <Icon
      as={playing ? PauseIcon : PlayIcon}
      size={size * 0.42}
      fill="#FFFFFF"
      className="text-white"
    />
  </Pressable>
);
