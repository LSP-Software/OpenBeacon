import { memo, useRef } from "react";
import { ActivityIndicator, Platform, Pressable, ScrollView, View } from "react-native";
import { GestureDetector } from "react-native-gesture-handler";
import Animated from "react-native-reanimated";
import type { LiveMapMarker } from "@openbeacon/client-core/buildLiveMapMarkers.ts";
import { cn } from "../../lib/cn.ts";
import type {
  MapPeople,
  MapPerson,
  MapPersonStatus,
} from "@openbeacon/client-core/mapPeopleTypes.ts";
import { shortTimeSince, timeSince } from "@openbeacon/client-core/timeSince.ts";
import { Text } from "../ui/Text.tsx";
import { LiveMapMarkerPin } from "./LiveMapMarkerPin.tsx";
import { MapSurface, useMapBottomInset } from "./MapSurface.tsx";
import { useSwipeDownToDismiss } from "./useSwipeDownToDismiss.ts";
import { Button } from "../ui/Button.tsx";

const ios = Platform.OS === "ios";

const countPeople = (count: number) => `${count} ${count === 1 ? "person" : "people"}`;

export const LiveMapPeopleTray = ({
  emptyGroup = null,
  now,
  onDismiss,
  onHeightChange,
  onSelectPerson,
  people,
}: {
  emptyGroup?: { name: string; onInvite: () => void } | null;
  now: number;
  onDismiss: () => void;
  onHeightChange: (height: number) => void;
  onSelectPerson: (userId: string) => void;
  people: MapPeople;
}) => {
  const bottomInset = useMapBottomInset();
  const { animatedStyle, dismiss, gesture } = useSwipeDownToDismiss(onDismiss);
  const scrollRef = useRef<ScrollView>(null);
  const sectionXRef = useRef<Record<string, number>>({});
  const sections = [
    { key: "upToDate", label: "Up to date", people: people.upToDate, status: null },
    { key: "outOfDate", label: "Out of date", people: people.outOfDate, status: null },
    { key: "paused", label: "Paused", people: people.paused, status: "paused" as const },
    {
      key: "waitingForLocation",
      label: "Waiting for location",
      people: people.waitingForLocation,
      status: "waitingForLocation" as const,
    },
    {
      key: "cantLocate",
      label: "Can’t locate",
      people: people.cantLocate,
      status: "cantLocate" as const,
    },
    {
      key: "cantRead",
      label: "Needs attention",
      people: people.cantRead,
      status: "cantRead" as const,
    },
    { key: "hidden", label: "Hidden", people: people.hidden, status: "hidden" as const },
  ].filter((section) => section.people.length > 0);
  const pendingSections = [
    { key: "finding", label: "Finding", chip: "Finding", count: people.finding.length },
    {
      key: "waiting",
      label: "Waiting for connection",
      chip: "Waiting for",
      count: people.waiting.length,
    },
  ].filter((section) => section.count > 0);
  const allUpToDate =
    pendingSections.length === 0 && sections.length === 1 && sections[0]?.key === "upToDate";

  const content = (
    <>
      <View className={ios ? "-mt-1 items-center pb-2" : "items-center pb-3"}>
        <View
          className="rounded-full bg-border-strong"
          style={ios ? { height: 5, width: 36, opacity: 0.5 } : { height: 4, width: 32 }}
        />
      </View>
      <View className="flex-row items-center justify-between px-5 pb-3">
        <Text
          accessibilityRole="header"
          accessibilityActions={[{ name: "dismiss", label: "Hide people" }]}
          onAccessibilityAction={(event) => {
            if (event.nativeEvent.actionName === "dismiss") dismiss();
          }}
          className={ios ? "text-foreground text-xl font-bold" : "text-foreground text-[22px]"}
        >
          People
        </Text>
        {allUpToDate ? (
          ios ? (
            <Text className="text-secondary text-[15px]">All up to date</Text>
          ) : (
            <View className="rounded-lg bg-secondary px-2.5 py-1">
              <Text className="text-secondary-foreground text-sm font-medium">All up to date</Text>
            </View>
          )
        ) : null}
      </View>
      {allUpToDate ? null : (
        <View className="flex-row flex-wrap gap-1.5 px-5 pb-3">
          {sections.map((section) => {
            const isProblem = section.status === "cantRead";
            const chipLabel =
              isProblem && section.people.length > 1
                ? "need attention"
                : section.label.toLowerCase();
            return (
              <Pressable
                key={section.key}
                accessibilityRole="button"
                accessibilityLabel={`Show ${section.people.length} ${chipLabel}`}
                className={cn(
                  "flex-row items-center gap-1 rounded-full px-2.5 py-1 active:opacity-70",
                  isProblem ? "bg-destructive-soft" : "bg-secondary",
                )}
                hitSlop={{ top: 9, bottom: 9 }}
                onPress={() => {
                  scrollRef.current?.scrollTo({
                    x: sectionXRef.current[section.key] ?? 0,
                    animated: true,
                  });
                }}
              >
                <Text
                  className={cn(
                    "text-xs font-semibold",
                    isProblem ? "text-destructive-text" : "text-foreground",
                  )}
                >
                  {section.people.length} {chipLabel}
                </Text>
              </Pressable>
            );
          })}
          {pendingSections.map((section) => (
            <View
              key={section.key}
              className="flex-row items-center gap-1 rounded-full bg-secondary px-2.5 py-1"
            >
              <ActivityIndicator size="small" />
              <Text className="text-xs font-semibold text-foreground">
                {section.chip} {countPeople(section.count)}
              </Text>
            </View>
          ))}
        </View>
      )}
      <ScrollView
        ref={scrollRef}
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerClassName="px-5"
      >
        {sections.map((section, index) => (
          <View
            key={section.key}
            className={cn(index > 0 && "ml-3 border-l border-border pl-3")}
            onLayout={(event) => {
              sectionXRef.current[section.key] = Math.max(0, event.nativeEvent.layout.x - 16);
            }}
          >
            {allUpToDate ? null : (
              <Text
                className={cn(
                  "mb-1.5 text-xs font-semibold",
                  section.status === "cantRead" ? "text-destructive-text" : "text-secondary",
                )}
              >
                {section.label}
              </Text>
            )}
            <View className="flex-row gap-2">
              {section.people.map((person) => {
                const timestamp = "timestamp" in person ? person.timestamp : null;
                const hasUnreadableUpdate =
                  "unreadableGroup" in person && person.unreadableGroup !== undefined;
                const name = person.isSelf ? "You" : person.name;
                return (
                  <TrayPerson
                    key={person.userId}
                    accessibilityLabel={[
                      name,
                      section.label.toLowerCase(),
                      ...(timestamp === null ? [] : [`updated ${timeSince(timestamp, now)}`]),
                      ...(hasUnreadableUpdate ? ["newer location can’t be read"] : []),
                    ].join(", ")}
                    hasUnreadableUpdate={hasUnreadableUpdate}
                    age={timestamp === null ? null : shortTimeSince(timestamp, now)}
                    person={person}
                    ringColor={"ringColor" in person ? person.ringColor : "transparent"}
                    ringColors={"ringColors" in person ? person.ringColors : undefined}
                    status={section.status}
                    timestamp={timestamp}
                    onSelectPerson={onSelectPerson}
                  />
                );
              })}
            </View>
          </View>
        ))}
        {pendingSections.map((section, index) => (
          <View
            key={section.key}
            className={cn((sections.length > 0 || index > 0) && "ml-3 border-l border-border pl-3")}
          >
            <Text className="text-secondary mb-1.5 text-xs font-semibold">{section.label}</Text>
            <View className="h-16 flex-row items-center gap-2 px-1">
              <ActivityIndicator size="small" />
              <Text className="text-secondary text-xs">{countPeople(section.count)}</Text>
            </View>
          </View>
        ))}
      </ScrollView>
      {emptyGroup ? (
        <View className="mx-5 mt-3 flex-row items-center gap-3 rounded-2xl bg-card p-3">
          <View className="min-w-0 flex-1">
            <Text className="text-foreground text-sm font-semibold">
              Nobody else in {emptyGroup.name} yet
            </Text>
            <Text className="text-secondary text-xs">They’ll show here once they join</Text>
          </View>
          <Button size="sm" variant="secondary" onPress={emptyGroup.onInvite}>
            <Text>Invite</Text>
          </Button>
        </View>
      ) : null}
    </>
  );

  return (
    <GestureDetector gesture={gesture}>
      <Animated.View
        className={
          ios
            ? "absolute left-3 right-3"
            : "absolute bottom-0 left-0 right-0 bg-container pb-4 pt-3"
        }
        style={[
          ios
            ? { bottom: bottomInset + 12 }
            : { borderTopLeftRadius: 28, borderTopRightRadius: 28 },
          animatedStyle,
        ]}
        onLayout={(event) =>
          onHeightChange(event.nativeEvent.layout.height + bottomInset + (ios ? 12 : 0))
        }
      >
        {ios ? (
          <MapSurface radius={30}>
            <View className="pb-4 pt-4">{content}</View>
          </MapSurface>
        ) : (
          content
        )}
      </Animated.View>
    </GestureDetector>
  );
};

const TrayPerson = memo(
  ({
    accessibilityLabel,
    age,
    hasUnreadableUpdate,
    onSelectPerson,
    person,
    ringColor,
    ringColors,
    status,
    timestamp,
  }: {
    accessibilityLabel: string;
    age: string | null;
    hasUnreadableUpdate: boolean;
    onSelectPerson: (userId: string) => void;
    person: MapPerson | LiveMapMarker;
    ringColor: string;
    ringColors: string[] | undefined;
    status: MapPersonStatus | null;
    timestamp: string | null;
  }) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      className="w-16 items-center active:opacity-70"
      onPress={() => onSelectPerson(person.userId)}
    >
      <LiveMapMarkerPin
        hasUnreadableUpdate={hasUnreadableUpdate}
        image={person.image}
        initials={person.initials}
        name={person.name}
        ringColor={ringColor}
        ringColors={ringColors}
        status={status}
        timestamp={timestamp}
      />
      <Text className="text-foreground mt-1 text-xs font-semibold" numberOfLines={1}>
        {person.isSelf ? "You" : person.name.trim().split(/\s+/)[0] || person.name}
      </Text>
      {age !== null ? <Text className="text-tertiary text-xs leading-4">{age}</Text> : null}
    </Pressable>
  ),
);
