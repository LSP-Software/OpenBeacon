import {
  ArrowLeftIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  UsersIcon,
} from "lucide-react-native";
import { Platform, Pressable, useWindowDimensions, View } from "react-native";
import { cn } from "../../lib/cn.ts";
import { MapSurface } from "../map/MapSurface.tsx";
import { MapIconButton } from "../map/MapControls.tsx";
import { Icon } from "../ui/Icon.tsx";
import { Text } from "../ui/Text.tsx";
import { TimelineAvatar } from "./TimelineAvatar.tsx";

const RADIUS = Platform.OS === "ios" ? 24 : 16;
const INK = Platform.OS === "ios" ? "text-foreground" : "text-primary-soft-foreground";

export const TimelineTopBar = ({
  dayLabel,
  onBack,
  onNextDay,
  onOpenDays,
  onOpenPeople,
  onPreviousDay,
  person,
}: {
  dayLabel: string | null;
  onBack: () => void;
  onNextDay: (() => void) | null;
  onOpenDays: () => void;
  onOpenPeople: () => void;
  onPreviousDay: (() => void) | null;
  person: { color: string; image: string | null; initials: string; name: string } | null;
}) => {
  const { width } = useWindowDimensions();
  return (
    <>
      <TimelineBackButton onPress={onBack} />
      {dayLabel ? (
        <MapSurface radius={RADIUS}>
          <View className="flex-row items-center">
            <DayStep icon={ChevronLeftIcon} label="Previous day" onPress={onPreviousDay} />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${dayLabel}. Choose a day`}
              onPress={onOpenDays}
              className="h-12 min-w-[92px] items-center justify-center active:opacity-60"
            >
              <Text
                className={cn("font-semibold", INK)}
                maxFontSizeMultiplier={1.3}
                numberOfLines={1}
              >
                {dayLabel}
              </Text>
            </Pressable>
            <DayStep icon={ChevronRightIcon} label="Next day" onPress={onNextDay} />
          </View>
        </MapSurface>
      ) : null}
      <MapSurface radius={RADIUS}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Showing ${person?.name ?? "everyone"}. Change who to show`}
          onPress={onOpenPeople}
          className="h-12 flex-row items-center gap-1.5 px-2.5 active:opacity-60"
        >
          {person ? (
            <TimelineAvatar person={person} size={28} />
          ) : (
            <Icon as={UsersIcon} size={22} className={INK} />
          )}
          {width >= 400 ? (
            <Text
              className={cn("max-w-[96px] font-semibold", INK)}
              maxFontSizeMultiplier={1.3}
              numberOfLines={1}
            >
              {person?.name ?? "Everyone"}
            </Text>
          ) : null}
          <Icon as={ChevronDownIcon} size={16} className={INK} />
        </Pressable>
      </MapSurface>
    </>
  );
};

export const TimelineBackButton = ({ onPress }: { onPress: () => void }) => (
  <MapSurface radius={RADIUS}>
    <MapIconButton
      icon={Platform.OS === "ios" ? ChevronLeftIcon : ArrowLeftIcon}
      accessibilityLabel="Back"
      onPress={onPress}
    />
  </MapSurface>
);

const DayStep = ({
  icon,
  label,
  onPress,
}: {
  icon: typeof ChevronLeftIcon;
  label: string;
  onPress: (() => void) | null;
}) => (
  <Pressable
    accessibilityRole="button"
    accessibilityLabel={label}
    accessibilityState={{ disabled: !onPress }}
    disabled={!onPress}
    hitSlop={{ bottom: 4, top: 4 }}
    onPress={onPress}
    className={cn(
      "h-12 w-10 items-center justify-center active:opacity-60",
      !onPress && "opacity-30",
    )}
  >
    <Icon as={icon} size={20} className={INK} />
  </Pressable>
);
