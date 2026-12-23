import {
  Camera,
  type CameraRef,
  Map as MapLibreMap,
  type MapRef,
} from "@maplibre/maplibre-react-native";
import type { DriveRecord } from "@openbeacon/encryption";
import { useQuery } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { BellOffIcon, SirenIcon } from "lucide-react-native";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  BackHandler,
  ScrollView,
  useWindowDimensions,
  View,
} from "react-native";
import Animated, { useAnimatedStyle } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { MapStyleLayers } from "../components/map/MapStyleLayers.tsx";
import { DriveSheet } from "../components/timeline/DriveSheet.tsx";
import { DeviceSwitch } from "../components/timeline/DeviceSwitch.tsx";
import { DriveInfoBox } from "../components/timeline/DrivesList.tsx";
import { ProblemNote } from "../components/timeline/ProblemNote.tsx";
import { TimelineDrivesView } from "../components/timeline/TimelineDrivesView.tsx";
import { TimelineWeekView } from "../components/timeline/TimelineWeekView.tsx";
import { TimelineDriveLayers } from "../components/timeline/TimelineDriveLayers.tsx";
import { useNativeMapStyle } from "../components/map/useNativeMapStyle.ts";
import { TimelineClockText } from "../components/timeline/TimelineClockText.tsx";
import { TimelineDayLog } from "../components/timeline/TimelineDayLog.tsx";
import { TimelineDayPicker } from "../components/timeline/TimelineDayPicker.tsx";
import { TimelineDecryptCard } from "../components/timeline/TimelineDecryptCard.tsx";
import {
  TimelineDetailsSheet,
  type TimelineDetailsTab,
} from "../components/timeline/TimelineDetailsSheet.tsx";
import { TimelineDock } from "../components/timeline/TimelineDock.tsx";
import { TimelineMapLayers } from "../components/timeline/TimelineMapLayers.tsx";
import { TimelineOverview } from "../components/timeline/TimelineOverview.tsx";
import { TimelinePeopleChooser } from "../components/timeline/TimelinePeopleChooser.tsx";
import { TimelinePeopleList } from "../components/timeline/TimelinePeopleList.tsx";
import { TimelinePeopleSheet } from "../components/timeline/TimelinePeopleSheet.tsx";
import { TimelinePin } from "../components/timeline/TimelinePin.tsx";
import { TimelinePlaceLabel } from "../components/timeline/TimelinePlaceLabel.tsx";
import { TimelineStrip } from "../components/timeline/TimelineStrip.tsx";
import { TimelineBackButton, TimelineTopBar } from "../components/timeline/TimelineTopBar.tsx";
import { Button } from "../components/ui/Button.tsx";
import { ChoiceMenu } from "../components/ui/ChoiceMenu.tsx";
import { Text } from "../components/ui/Text.tsx";
import { useCachedGroup } from "../hooks/useCachedGroup.ts";
import { useDriveLink } from "../hooks/useDriveLink.ts";
import { useGroupDrives } from "../hooks/useGroupDrives.ts";
import { useReducedMotion } from "../hooks/useReducedMotion.ts";
import { useTimelineChrome } from "../hooks/useTimelineChrome.ts";
import { useTimelineClock } from "../hooks/useTimelineClock.ts";
import { useUnits } from "../hooks/useUnits.ts";
import { useUses24HourClock } from "../hooks/useUses24HourClock.ts";
import { useTimelineDay, useTimelineDays } from "../hooks/useTimeline.ts";
import { trpc } from "../lib/api.ts";
import { authClient } from "../lib/auth-client.ts";
import { initialsFromName } from "@openbeacon/client-core/buildLiveMapMarkers.ts";
import { mapFitBounds } from "../lib/fitLiveMapMarkers.ts";
import { driveFigures, driveTitle, unscoredDriveNote } from "../lib/driveFormat.ts";
import { driveListDays, drivePlaceId } from "../lib/driveList.ts";
import { driveKey, type LoadedDrive } from "@openbeacon/client-core/driveLoad.ts";
import { drivingScore } from "../lib/drivingScore.ts";
import { localDayOf } from "@openbeacon/client-core/timelineDays.ts";
import { historyShareNote, timelineEmptyLines } from "@openbeacon/client-core/historyShare.ts";
import { GROUP_COLOR_PALETTE } from "@openbeacon/client-core/groupColor.ts";
import { loadPersonalNicknames } from "../lib/personalNicknames.ts";
import type { GroupPlace } from "@openbeacon/client-core/places.ts";
import { groupPlacesQueryOptions } from "../lib/placeSync.ts";
import { formatDistance, timelineSpeedLabel } from "@openbeacon/client-core/units.ts";
import { flightRouteLabel } from "@openbeacon/client-core/airports.ts";
import {
  pickPersonDevices,
  timelineDayStats,
  timelineFlightAround,
  timelinePlayStart,
  timelinePositionAt,
  timelineSegmentAt,
} from "@openbeacon/client-core/timeline.ts";
import { timelineChapterAt, timelineStillSpans } from "@openbeacon/client-core/timelineChapters.ts";
import {
  createTimelineClockFormat,
  formatTimelineClock,
  formatTimelineDate,
  formatTimelineDayEnd,
} from "@openbeacon/client-core/timelineClock.ts";
import { pickTimelinePeople } from "@openbeacon/client-core/timelineBudget.ts";
import { rememberTimelineGroup } from "../lib/timelineGroup.ts";
import {
  chapterStatus,
  everyoneStatus,
  formatChapterLength,
  laneChapters,
  personStatus,
  TIMELINE_SCALES,
} from "../lib/timelineLane.ts";
import {
  timelineArrowViewport,
  timelineFitKeys,
  timelineRoute,
} from "@openbeacon/client-core/timelineMap.ts";
import { packTimelineTrack, timelineMinuteLabels } from "@openbeacon/client-core/timelineTrack.ts";
import type { Coordinate, TimelineSender } from "@openbeacon/client-core/timelineTypes.ts";
import { thisDeviceNoun } from "../lib/thisDeviceNoun.ts";

const PLAYS_DP_PER_MS = 0.034;
const NO_SENDERS: readonly TimelineSender[] = [];
const NO_DRIVES: readonly LoadedDrive[] = [];
const NO_PLACES: readonly GroupPlace[] = [];
const NO_ROUTES: [] = [];

const TimelineScreen = () => {
  const {
    driveId: linkDriveId,
    driveUserId: linkDriveUserId,
    groupId,
    passenger: linkPassenger,
    userId,
  } = useLocalSearchParams<{
    driveId?: string;
    driveUserId?: string;
    groupId: string;
    passenger?: string;
    userId?: string;
  }>();
  const router = useRouter();
  const { data: session } = authClient.useSession();
  const selfUserId = session?.user.id;
  const { group, isError, isPending, refetch } = useCachedGroup(groupId);
  const close = useCallback(() => {
    if (router.canGoBack()) {
      router.back();
      return;
    }
    router.replace("/(tabs)/map");
  }, [router]);
  const switchGroup = useCallback(
    (id: string) =>
      router.setParams({
        driveId: undefined,
        driveUserId: undefined,
        groupId: id,
        passenger: undefined,
        userId: undefined,
      }),
    [router],
  );
  const forgetLink = useCallback(
    () => router.setParams({ driveId: undefined, driveUserId: undefined, passenger: undefined }),
    [router],
  );

  if (isPending || !selfUserId) {
    return (
      <View className="flex-1 items-center justify-center bg-background">
        <ActivityIndicator className="text-primary" />
      </View>
    );
  }

  if (isError) {
    return (
      <View className="flex-1 items-center justify-center gap-4 bg-background px-8">
        <Text className="text-center text-foreground">
          Couldn’t load your groups. Check your connection and try again.
        </Text>
        <Button variant="secondary" onPress={() => void refetch()}>
          <Text>Try again</Text>
        </Button>
      </View>
    );
  }

  if (!group) {
    return (
      <View className="flex-1 items-center justify-center gap-4 bg-background px-8">
        <Text className="text-center text-foreground">
          This group isn’t available on this {thisDeviceNoun()}.
        </Text>
        <Button variant="secondary" onPress={close}>
          <Text>Go back</Text>
        </Button>
      </View>
    );
  }

  return (
    <TimelineView
      key={group.id}
      group={group}
      initialPersonId={userId ?? null}
      link={{
        driveId: linkDriveId ?? null,
        passenger: linkPassenger === "1",
        senderUserId: linkDriveUserId ?? selfUserId,
      }}
      onClose={close}
      onLinkHandled={forgetLink}
      onSwitchGroup={switchGroup}
      selfUserId={selfUserId}
    />
  );
};

const TimelineView = ({
  group,
  initialPersonId,
  link,
  onClose,
  onLinkHandled,
  onSwitchGroup,
  selfUserId,
}: {
  group: {
    id: string;
    members: ReadonlyArray<{
      id: string;
      image: string | null;
      name: string;
      userId: string;
    }>;
    name: string;
  };
  initialPersonId: string | null;
  link: { driveId: string | null; passenger: boolean; senderUserId: string };
  onClose: () => void;
  onLinkHandled: () => void;
  onSwitchGroup: (groupId: string) => void;
  selfUserId: string;
}) => {
  const insets = useSafeAreaInsets();
  const window = useWindowDimensions();
  const uses24HourClock = useUses24HourClock();
  const formatClock = (time: number) => formatTimelineClock(time, uses24HourClock);
  const map = useNativeMapStyle();
  const cameraRef = useRef<CameraRef>(null);
  const mapRef = useRef<MapRef>(null);
  const [viewport, setViewport] = useState<{
    bounds: [number, number, number, number];
    zoom: number;
  } | null>(null);
  const [styleLoaded, setStyleLoaded] = useState(false);
  const [topHeight, setTopHeight] = useState(0);
  const [personId, setPersonId] = useState(initialPersonId);
  const [deviceChoice, setDeviceChoice] = useState<Record<string, string>>({});
  const [pickedDayKey, setPickedDayKey] = useState<string | null>(null);
  const [following, setFollowing] = useState(false);
  const fittedView = useRef({ moved: false, view: "" });
  const [chosenPeople, setChosenPeople] = useState<string[] | null>(null);
  const [chooserOpen, setChooserOpen] = useState(false);
  const [open, setOpen] = useState<"days" | "details" | "people" | null>(null);
  const [tab, setTab] = useState<TimelineDetailsTab>("day");
  const [scale, setScale] = useState<number>(TIMELINE_SCALES[2].value);
  const [stripWidth, setStripWidth] = useState(window.width);
  const [dock, setDock] = useState({ height: 0, loading: true });
  const [driveFromDetails, setDriveFromDetails] = useState(false);
  const [weekStep, setWeekStep] = useState(0);
  const [weekPersonId, setWeekPersonId] = useState(initialPersonId);
  if (weekPersonId !== personId) {
    setWeekPersonId(personId);
    setWeekStep(0);
  }
  const [openDriveKey, setOpenDriveKey] = useState<string | null>(null);
  const [sheetHeight, setSheetHeight] = useState(0);
  const reduceMotion = useReducedMotion();
  const units = useUnits();

  const { data: groups } = useQuery({
    ...trpc.groupMembership.list.queryOptions(),
    staleTime: Number.POSITIVE_INFINITY,
    select: (items) => items.map((item) => ({ id: item.id, name: item.name })),
  });
  const nicknames = useQuery({
    queryKey: ["personalNicknames", group.id, selfUserId],
    queryFn: () => loadPersonalNicknames(group.id, selfUserId),
  });
  const places = useQuery(groupPlacesQueryOptions(group.id, selfUserId));
  const memberDevices = useQuery(
    trpc.groupMembership.listMemberDevices.queryOptions({ groupId: group.id }),
  );
  const { days, query: daysQuery, windowStart } = useTimelineDays(group.id, personId ?? undefined);
  const groupDrives = useGroupDrives(group.id, windowStart);
  const drives = groupDrives.query.data?.drives ?? NO_DRIVES;
  const openDrive = drives.find((drive) => driveKey(drive) === openDriveKey);
  const openRecord = openDrive?.record ?? null;
  if (openDriveKey && !openRecord && groupDrives.query.data) {
    fittedView.current = { moved: false, view: "" };
    setOpenDriveKey(null);
    setSheetHeight(0);
    if (driveFromDetails) setOpen("details");
  }
  const day =
    days?.find((item) => item.key === pickedDayKey && item.selectable) ??
    days?.findLast((item) => item.selectable) ??
    null;
  const members = useMemo(
    () =>
      group.members
        .map((member, memberIndex) => {
          const isSelf = member.userId === selfUserId;
          const name = isSelf ? "You" : (nicknames.data?.[member.id]?.name ?? member.name);
          return {
            color:
              GROUP_COLOR_PALETTE[memberIndex % GROUP_COLOR_PALETTE.length] ??
              GROUP_COLOR_PALETTE[0],
            image: member.image,
            initials: initialsFromName(name),
            isSelf,
            name,
            userId: member.userId,
          };
        })
        .sort((first, second) => Number(first.isSelf) - Number(second.isSelf)),
    [group.members, nicknames.data, selfUserId],
  );
  const budget = useMemo(
    () =>
      day && daysQuery.data
        ? pickTimelinePeople({
            chosen: chosenPeople,
            day,
            devices: daysQuery.data.devices,
            memberIds: members.map((member) => member.userId),
            selectedUserId: personId,
          })
        : null,
    [chosenPeople, day, daysQuery.data, members, personId],
  );
  const {
    progress,
    query: dayQuery,
    timeline,
  } = useTimelineDay({
    day,
    groupId: group.id,
    senders: daysQuery.data?.senders ?? NO_SENDERS,
    userIds: budget?.shown ?? [],
    windowStart,
  });
  const shareNotes = (daysQuery.data?.senders ?? []).flatMap((sender) => {
    if (personId !== null && sender.userId !== personId) return [];
    const member = members.find((item) => item.userId === sender.userId);
    const note = member
      ? historyShareNote(member.isSelf ? null : member.name, sender.historyShare)
      : null;
    return note ? [note] : [];
  });
  const peopleWithLocations = budget?.people.filter((person) => person.points > 0) ?? [];
  const hiddenCount = peopleWithLocations.filter(
    (person) => !budget?.shown.includes(person.userId),
  ).length;
  const memberLook = useCallback(
    (userId: string) =>
      members.find((member) => member.userId === userId) ?? {
        color: GROUP_COLOR_PALETTE[0],
        image: null,
        initials: initialsFromName("Former member"),
        isSelf: false,
        name: "Former member",
        userId,
      },
    [members],
  );

  useEffect(() => {
    if (pickedDayKey === null && day) setPickedDayKey(day.key);
  }, [day, pickedDayKey]);

  useEffect(() => {
    rememberTimelineGroup(selfUserId, group.id);
  }, [group.id, selfUserId]);

  const people = useMemo(() => {
    if (!timeline) return [];
    const userIds = [...new Set(timeline.devices.map((device) => device.userId))];
    return userIds
      .flatMap((userId) => {
        const picked = pickPersonDevices(timeline.devices, userId);
        if (!picked) return [];
        const devices = [picked.selected, ...picked.others];
        return [
          {
            ...memberLook(userId),
            device:
              devices.find((device) => device.deviceId === deviceChoice[userId]) ?? picked.selected,
            devices,
          },
        ];
      })
      .sort((first, second) => {
        const firstIndex = members.findIndex((member) => member.userId === first.userId);
        const secondIndex = members.findIndex((member) => member.userId === second.userId);
        return (
          (firstIndex === -1 ? members.length : firstIndex) -
          (secondIndex === -1 ? members.length : secondIndex)
        );
      });
  }, [deviceChoice, memberLook, members, timeline]);
  const placeList = places.data ?? NO_PLACES;
  const peopleDays = useMemo(
    () =>
      timeline
        ? people.map((person) => {
            const { deviceId, historyStart, segments } = person.device;
            const stats = timelineDayStats({ places: placeList, segments });
            return {
              ...person,
              chapters: laneChapters({
                day: timeline.day,
                drives: drives.filter((drive) => drive.senderDeviceId === deviceId),
                historyStart,
                places: placeList,
                segments,
                stops: stats.stops,
              }),
              deviceId,
              stats,
            };
          })
        : [],
    [drives, people, placeList, timeline],
  );
  const shownPeople = useMemo(
    () => (personId ? peopleDays.filter((person) => person.userId === personId) : peopleDays),
    [peopleDays, personId],
  );
  const selectedPerson = personId ? (shownPeople[0] ?? null) : null;
  const selectedMember = members.find((member) => member.userId === personId) ?? selectedPerson;
  const selectedName = selectedMember?.name;

  const routes = useMemo(
    () =>
      shownPeople.map((person) => ({
        ...timelineRoute(person.device.segments),
        color: person.color,
        deviceId: person.deviceId,
        person,
        stops: person.stats.stops.map((stop) => stop.position),
      })),
    [shownPeople],
  );
  const tracks = useMemo(
    () => shownPeople.map((person) => packTimelineTrack(person.device.segments)),
    [shownPeople],
  );
  const selectedTrack = selectedPerson ? (tracks[0] ?? null) : null;
  const visitedPlaces = useMemo(
    () =>
      placeList.filter(
        (place) =>
          place.geometry !== null &&
          shownPeople.some((person) =>
            person.stats.stops.some((stop) => stop.placeId === place.id),
          ),
      ),
    [placeList, shownPeople],
  );

  const showingToday = timeline !== null && timeline.to < timeline.day.end;
  const located = shownPeople.flatMap((person) =>
    person.device.segments.filter((segment) => segment.kind !== "noLocation"),
  );
  const trips = shownPeople.flatMap((person) =>
    person.chapters.filter((chapter) => chapter.kind === "moving" || chapter.kind === "flight"),
  );
  const startTime = !timeline
    ? 0
    : showingToday
      ? located.length > 0
        ? Math.max(...located.map((segment) => segment.end))
        : timeline.to
      : trips.length > 0
        ? Math.min(...trips.map((trip) => trip.start)) - 60_000
        : Math.min(timeline.to, ...located.map((segment) => segment.start));
  const from = timeline?.from ?? 0;
  const to = timeline?.to ?? 0;
  const stillSpans = useMemo(
    () =>
      timelineStillSpans({
        chapters: shownPeople.flatMap((person) => person.chapters),
        from,
        to,
      }),
    [from, shownPeople, to],
  );
  const clock = useTimelineClock({
    dayKey: timeline?.day.key,
    from,
    rate: (PLAYS_DP_PER_MS * scale) / stripWidth,
    selectedTrack,
    startTime,
    stillSpans,
    to,
    tracks,
  });
  const time = timeline ? clock.shownTime : 0;

  const pins = routes.flatMap((route, index) => {
    const at = timelinePositionAt(route.person.device.segments, time);
    const track = tracks[index];
    return at.position && track ? [{ ...at, position: at.position, route, track }] : [];
  });
  const selectedPin = selectedPerson ? (pins[0] ?? null) : null;
  const loading = days
    ? day !== null && (timeline === null || dayQuery.isPending) && !dayQuery.isError
    : !daysQuery.isError;
  const chrome = useTimelineChrome({
    canHide: timeline !== null && routes.length > 0 && !openRecord,
    finished: timeline !== null && time >= timeline.to,
    playing: clock.playing,
  });
  const panelHeight = openRecord ? sheetHeight : dock.loading === loading ? dock.height : 0;
  const cameraPadding = {
    top: topHeight + 52,
    bottom: panelHeight + 28,
    left: 72,
    right: 72,
  };

  const closeDrive = () => {
    fittedView.current = { moved: false, view: "" };
    setOpenDriveKey(null);
    setSheetHeight(0);
    if (driveFromDetails) setOpen("details");
  };
  const closeDriveRef = useRef(closeDrive);
  closeDriveRef.current = closeDrive;
  const driveOpen = openRecord !== null;
  useEffect(() => {
    if (!driveOpen) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      closeDriveRef.current();
      return true;
    });
    return () => subscription.remove();
  }, [driveOpen]);

  const fit = timelineFitKeys({
    dayKey: timeline?.day.key ?? "",
    loaded: dayQuery.data !== undefined,
    personId,
    ready: styleLoaded && topHeight > 0 && panelHeight > 0,
    routeIds: routes.map((route) => route.deviceId),
    shownUserIds: budget?.shown ?? [],
  });

  const followView = useRef({ padding: cameraPadding, view: fit.view });
  followView.current = { padding: cameraPadding, view: fit.view };
  const followTo = useCallback((longitude: number, latitude: number) => {
    if (fittedView.current.view !== followView.current.view) return;
    cameraRef.current?.jumpTo({
      center: [longitude, latitude],
      padding: followView.current.padding,
    });
  }, []);

  const lastFitKey = useRef<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the camera moves only when the day, people or layout change, or after a drive closes, not on every frame
  useEffect(() => {
    if (!styleLoaded || topHeight === 0 || panelHeight === 0 || openDriveKey) return;
    const keyChanged = lastFitKey.current !== fit.key;
    lastFitKey.current = fit.key;
    if (!keyChanged && fittedView.current.view !== "") return;
    const sameView = fittedView.current.view === fit.view;
    if (sameView && (fittedView.current.moved || (following && selectedPerson))) return;
    fittedView.current = { moved: false, view: fit.view };
    setFollowing(false);
    const coordinates = routes.flatMap((route) => [
      ...[...route.line, ...route.pauses.flat(), ...route.flights.flat()].map(
        ([longitude, latitude]) => ({
          latitude,
          longitude,
        }),
      ),
      ...route.stops,
    ]);
    const framed = coordinates.length > 0 ? coordinates : pins.map((pin) => pin.position);
    if (framed.length === 0) return;
    const { ne, sw } = mapFitBounds(framed);
    cameraRef.current?.fitBounds([sw[0], sw[1], ne[0], ne[1]], {
      duration: 600,
      padding: cameraPadding,
    });
  }, [fit.key, openDriveKey, topHeight]);

  const selectedSegment = selectedPerson
    ? timelineSegmentAt(selectedPerson.device.segments, time)
    : null;
  const selectedChapter = selectedPerson ? timelineChapterAt(selectedPerson.chapters, time) : null;
  const placeName = (placeId: string | null) =>
    places.data?.find((place) => place.id === placeId)?.name ?? null;
  const placeStopLabel = (placeId: string) => {
    if (!selectedPerson || !timeline) return null;
    const distance = (stop: { end: number; start: number }) =>
      time < stop.start ? stop.start - time : time > stop.end ? time - stop.end : 0;
    const stop = selectedPerson.stats.stops
      .filter((item) => item.placeId === placeId)
      .reduce<{ end: number; start: number } | null>(
        (closest, item) => (!closest || distance(item) < distance(closest) ? item : closest),
        null,
      );
    if (!stop) return null;
    const fromBefore = stop.start <= timeline.from;
    const toAfter = stop.end >= timeline.to;
    if (fromBefore && toAfter) return null;
    if (fromBefore) return `until ${formatClock(stop.end)}`;
    if (toAfter) return `from ${formatClock(stop.start)}`;
    return `${formatClock(stop.start)}–${formatClock(stop.end)}`;
  };
  const drivePlaceName = (position: { latitude: number; longitude: number }) =>
    placeName(drivePlaceId(places.data ?? [], position));
  const driveLabel = (record: DriveRecord) =>
    driveTitle(drivePlaceName(record.start), drivePlaceName(record.end));
  const deviceName = (deviceId: string) =>
    memberDevices.data?.find((device) => device.deviceId === deviceId)?.name ?? "Another device";
  const latestPoint = dayQuery.data?.devices
    .find((device) => device.deviceId === selectedPerson?.device.deviceId)
    ?.points.at(-1);
  const driveDetectionOff = latestPoint?.driveDetectionOff === true;
  const statusBoxes = selectedPerson ? (
    <>
      {!driveDetectionOff && latestPoint?.crashAlertsOff ? (
        <DriveInfoBox
          icon={SirenIcon}
          title="Crash alerts are off."
          text={
            selectedPerson.isSelf
              ? `${deviceName(selectedPerson.device.deviceId)} won’t send a Crash alert after a possible crash. You can turn them on in Account › Drive detection on that device.`
              : `${selectedPerson.name}’s ${deviceName(selectedPerson.device.deviceId)} won’t send a Crash alert after a possible crash. Only ${selectedPerson.name} can change this.`
          }
        />
      ) : null}
      {!driveDetectionOff && latestPoint?.driveAlertsOff ? (
        <DriveInfoBox
          icon={BellOffIcon}
          title="Drive alerts are off."
          text={
            selectedPerson.isSelf
              ? `You don’t send ${group.name} a Drive alert when you finish a drive. Your drives still show here.`
              : `${selectedPerson.name} doesn’t send ${group.name} a Drive alert when they finish a drive. Their drives still show here. Only ${selectedPerson.name} can change this.`
          }
        />
      ) : null}
    </>
  ) : null;
  const driveDetectionOffText = (person: {
    device: { deviceId: string };
    isSelf: boolean;
    name: string;
  }) =>
    `Drive detection is off on ${deviceName(person.device.deviceId)}, so ${person.isSelf ? "your" : `${person.name}’s`} drives aren’t recorded there.`;
  const drivePath = useMemo((): Coordinate[] => {
    if (!openRecord || !openDrive) return [];
    const segments =
      people
        .flatMap((person) => person.devices)
        .find((device) => device.deviceId === openDrive.senderDeviceId)?.segments ?? [];
    const { end, start } = openRecord;
    const path: Coordinate[] = [[start.longitude, start.latitude]];
    for (const segment of segments) {
      if (segment.kind !== "moving" || segment.end < start.time || segment.start > end.time) {
        continue;
      }
      if (segment.start >= start.time) path.push([segment.from.longitude, segment.from.latitude]);
      if (segment.end <= end.time) path.push([segment.to.longitude, segment.to.latitude]);
    }
    path.push([end.longitude, end.latitude]);
    return path;
  }, [openDrive, openRecord, people]);

  const fittedDrive = useRef("");
  // biome-ignore lint/correctness/useExhaustiveDependencies: the camera fits a drive when it opens, its path arrives or the space around it changes, not on every frame
  useEffect(() => {
    if (!openDriveKey || !styleLoaded || sheetHeight === 0 || drivePath.length === 0) return;
    const key = `${openDriveKey}:${drivePath.length}:${topHeight}:${sheetHeight}`;
    if (fittedDrive.current === key) return;
    fittedDrive.current = key;
    setFollowing(false);
    const { ne, sw } = mapFitBounds(
      drivePath.map(([longitude, latitude]) => ({ latitude, longitude })),
    );
    cameraRef.current?.fitBounds([sw[0], sw[1], ne[0], ne[1]], {
      duration: 600,
      padding: cameraPadding,
    });
  }, [drivePath, openDriveKey, sheetHeight, styleLoaded, topHeight]);

  const seekedDrive = useRef<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the scrubber jumps to a drive's start once, when its day has loaded
  useEffect(() => {
    if (!openRecord || !openDriveKey || !timeline || seekedDrive.current === openDriveKey) return;
    if (openRecord.start.time < timeline.day.start || openRecord.start.time >= timeline.day.end) {
      return;
    }
    seekedDrive.current = openDriveKey;
    clock.seek(Math.min(Math.max(openRecord.start.time, timeline.from), timeline.to));
  }, [openDriveKey, openRecord, timeline]);

  const openDriveFrom = (drive: LoadedDrive & { record: DriveRecord }) => {
    clock.setPlaying(false);
    setDriveFromDetails(open === "details");
    setOpen(null);
    setPickedDayKey(localDayOf(drive.record.start.time).key);
    setPersonId(drive.senderUserId);
    setDeviceChoice((current) => ({
      ...current,
      [drive.senderUserId]: drive.senderDeviceId,
    }));
    seekedDrive.current = null;
    fittedDrive.current = "";
    setOpenDriveKey(driveKey(drive));
  };
  const askPassengerFor = useDriveLink({
    drives,
    isFetching: groupDrives.query.isFetching,
    link,
    onHandled: onLinkHandled,
    open: openDriveFrom,
    refetch: groupDrives.query.refetch,
  });

  const personGroupDrives = useMemo(
    () => drives.filter((drive) => drive.senderUserId === personId),
    [drives, personId],
  );
  const listDeviceIds = [
    ...new Set([
      ...(selectedPerson?.devices.map((device) => device.deviceId) ?? []),
      ...personGroupDrives.map((drive) => drive.senderDeviceId),
    ]),
  ];
  const listDeviceId =
    (personId ? deviceChoice[personId] : undefined) ??
    selectedPerson?.device.deviceId ??
    personGroupDrives.find((drive) => drive.record)?.senderDeviceId ??
    null;
  const drivesListDays = useMemo(
    () =>
      tab === "drives" && personId && listDeviceId
        ? driveListDays({
            deviceId: listDeviceId,
            drives: personGroupDrives,
            places: places.data ?? [],
          })
        : [],
    [listDeviceId, personGroupDrives, personId, places.data, tab],
  );

  const driveRow = (drive: { record: DriveRecord }) => ({
    figures: driveFigures(drive.record, units),
    note: unscoredDriveNote(drive.record),
    score: drivingScore(drive.record)?.score ?? null,
    title: driveLabel(drive.record),
  });

  const deviceSwitch =
    personId && listDeviceId && listDeviceIds.length > 1 ? (
      <DeviceSwitch
        current={listDeviceId}
        deviceIds={listDeviceIds}
        names={memberDevices.data ?? []}
        onSwitch={(deviceId) =>
          setDeviceChoice((current) => ({
            ...current,
            [personId]: deviceId,
          }))
        }
      />
    ) : null;

  const undecryptable = shownPeople.reduce(
    (total, person) => total + person.device.undecryptable,
    0,
  );
  const formatLength = (meters: number) => formatDistance(meters, units.distance);
  const dayLabel = !day ? null : day === days?.at(-1) ? "Today" : formatTimelineDate(day.start);
  const status = (() => {
    if (!selectedPerson) {
      return everyoneStatus(
        shownPeople.map(({ chapters, isSelf, name }) => ({
          chapter: timelineChapterAt(chapters, time),
          isSelf,
          name,
        })),
      );
    }
    if (!selectedChapter) return { detail: dayLabel ?? "", title: "No location" };
    const flight = timelineFlightAround(selectedPerson.device.segments, time);
    return personStatus({
      chapter: selectedChapter,
      flightRoute: flight ? flightRouteLabel(flight.from, flight.to) : null,
      formatClock,
      formatLength,
      from: Math.max(from, selectedPerson.device.historyStart),
      name: selectedPerson.name,
      pauseOngoing: selectedSegment?.kind === "pause" && selectedSegment.ongoing === true,
      speed: timelineSpeedLabel(selectedPin, units.speed),
      to,
    });
  })();

  const mapStyleJson = useMemo(
    () => (map.mapStyle ? JSON.stringify(map.mapStyle) : null),
    [map.mapStyle],
  );
  const firstCoordinate = routes[0]?.line[0];

  const topStyle = useAnimatedStyle(() => ({
    opacity: chrome.progress.value,
    transform: [{ translateY: (chrome.progress.value - 1) * 90 }],
  }));
  const timelineDay = timeline?.day;
  const dayEndLabel = timeline ? formatTimelineDayEnd(timeline.day.end, uses24HourClock) : "";
  const clockLabel = timeline && time >= timeline.day.end ? dayEndLabel : formatClock(time);
  const minuteLabels = useMemo(
    () =>
      timelineDay
        ? timelineMinuteLabels(timelineDay, createTimelineClockFormat(uses24HourClock))
        : [],
    [timelineDay, uses24HourClock],
  );
  const selectableDays = days?.filter((item) => item.selectable) ?? [];
  const dayIndex = selectableDays.findIndex((item) => item.key === day?.key);
  const pickDay = (key: string) => {
    clock.setPlaying(false);
    setDeviceChoice({});
    setPickedDayKey(key);
  };
  const stepDay = (change: -1 | 1) => {
    const next = selectableDays[dayIndex + change];
    return next ? () => pickDay(next.key) : null;
  };
  const showDetails = (next: TimelineDetailsTab) => {
    clock.setPlaying(false);
    setTab(next);
    setOpen("details");
  };
  const playOrPause = () => {
    if (!timeline || clock.playing) {
      clock.setPlaying(false);
      return;
    }
    clock.play(
      timelinePlayStart({
        from: timeline.from,
        located,
        scrubbed: clock.scrubbed,
        time: clock.time.value,
        to: timeline.to,
        today: showingToday,
      }),
    );
  };
  const drivesButton = (
    <Button
      size="sm"
      variant="secondary"
      className="self-center"
      onPress={() => showDetails("drives")}
    >
      <Text>Drives and weekly report</Text>
    </Button>
  );
  const dockMessage = (() => {
    if (daysQuery.isError && !days) {
      return (
        <ProblemNote
          message={`Couldn’t load the Timeline for ${group.name}. Check your connection and try again.`}
          loading={daysQuery.isFetching}
          onRetry={() => void daysQuery.refetch()}
        />
      );
    }
    if (days && !day) {
      return (
        <View className="gap-3 py-2">
          {timelineEmptyLines({
            groupName: group.name,
            notes: shareNotes,
            personSelected: personId !== null,
          }).map((line) => (
            <Text key={line} className="text-center text-secondary">
              {line}
            </Text>
          ))}
          {drivesButton}
        </View>
      );
    }
    if (dayQuery.isError && !timeline) {
      return (
        <ProblemNote
          message="Couldn’t load this day. Check your connection and try again."
          loading={dayQuery.isFetching}
          onRetry={() => void dayQuery.refetch()}
        />
      );
    }
    if (!timeline) return <ActivityIndicator className="py-6 text-primary" />;
    if (routes.length > 0) return null;
    return (
      <View className="gap-3 py-2">
        <Text className="text-center text-secondary">
          {personId
            ? `No locations from ${selectedName ?? "this person"} on this day.`
            : "No locations on this day."}
        </Text>
        {drivesButton}
      </View>
    );
  })();
  const laneHeight =
    shownPeople.length === 1
      ? 40
      : Math.min(Math.max((window.height * 0.22) / shownPeople.length - 4, 12), 22);

  return (
    <View className="flex-1 bg-background">
      {mapStyleJson ? (
        <MapLibreMap
          key={map.mapRevision}
          ref={mapRef}
          style={{ flex: 1 }}
          mapStyle={mapStyleJson}
          attribution={false}
          logo={false}
          touchPitch={false}
          touchRotate={false}
          androidView="surface"
          onPress={chrome.toggle}
          onRegionWillChange={(event) => {
            if (!event.nativeEvent.userInteraction) return;
            setFollowing(false);
            fittedView.current.moved = true;
          }}
          onRegionDidChange={(event) => {
            const { bounds, zoom } = event.nativeEvent;
            setViewport((current) => timelineArrowViewport(current, { bounds, zoom }));
          }}
          onDidFailLoadingMap={map.onMapLoadFailure}
          onDidFinishLoadingStyle={() => {
            map.onStyleLoaded();
            setStyleLoaded(true);
            void mapRef.current
              ?.getViewState()
              .then(({ bounds, zoom }) => setViewport({ bounds, zoom }));
          }}
        >
          <Camera
            ref={cameraRef}
            initialViewState={{
              center: firstCoordinate ?? [0, 20],
              zoom: firstCoordinate ? 13 : 2,
            }}
          />
          <MapStyleLayers layers={map.styleLayers} />
          <TimelineMapLayers
            dayKey={timeline?.day.key}
            reduceMotion={reduceMotion}
            routes={openRecord ? NO_ROUTES : routes}
            viewport={viewport}
          />
          {openRecord && openDrive ? (
            <TimelineDriveLayers
              dotted={drivingScore(openRecord) !== null && !openRecord.speedLimitsChecked}
              driveId={openDrive.driveId}
              events={openRecord.events}
              path={drivePath}
            />
          ) : null}
          {openRecord
            ? null
            : visitedPlaces.map((place) =>
                place.geometry ? (
                  <TimelinePlaceLabel
                    key={place.id}
                    emoji={place.emoji}
                    id={place.id}
                    latitude={place.geometry.latitude}
                    longitude={place.geometry.longitude}
                    name={place.name}
                    stopLabel={placeStopLabel(place.id)}
                  />
                ) : null,
              )}
          {openRecord
            ? null
            : pins.map((pin) => (
                <TimelinePin
                  key={pin.route.deviceId}
                  color={pin.route.color}
                  id={pin.route.deviceId}
                  image={pin.route.person.image}
                  initials={pin.route.person.initials}
                  latitude={pin.position.latitude}
                  longitude={pin.position.longitude}
                  name={pin.route.person.name}
                  onFollow={following && pin === selectedPin ? followTo : undefined}
                  status={
                    pin.state === "pause"
                      ? "paused"
                      : pin.state === "noLocation"
                        ? "cantLocate"
                        : null
                  }
                  time={clock.time}
                  track={pin.track}
                />
              ))}
        </MapLibreMap>
      ) : (
        <View className="flex-1 items-center justify-center gap-4 px-8">
          {map.isError || map.isMapNotReady ? (
            <>
              <Text className="text-center text-tertiary">
                {map.isMapNotReady
                  ? "The server is still preparing the map."
                  : "We couldn’t load the map. Check your connection and try again."}
              </Text>
              <Button variant="secondary" loading={map.isFetching} onPress={map.retryUrl}>
                <Text>Try again</Text>
              </Button>
            </>
          ) : (
            <ActivityIndicator className="text-primary" />
          )}
        </View>
      )}

      <Animated.View
        accessibilityElementsHidden={!chrome.shown}
        importantForAccessibility={chrome.shown ? "auto" : "no-hide-descendants"}
        pointerEvents={chrome.shown ? "box-none" : "none"}
        className="absolute left-3 right-3 flex-row items-center justify-between gap-2"
        style={[{ top: insets.top + 8 }, topStyle]}
        onLayout={(event) => setTopHeight(event.nativeEvent.layout.height + insets.top + 8)}
      >
        {openRecord ? (
          <TimelineBackButton onPress={closeDrive} />
        ) : (
          <TimelineTopBar
            dayLabel={dayLabel}
            onBack={onClose}
            onNextDay={stepDay(1)}
            onOpenDays={() => setOpen("days")}
            onOpenPeople={() => setOpen("people")}
            onPreviousDay={stepDay(-1)}
            person={selectedMember}
          />
        )}
      </Animated.View>

      <TimelineDecryptCard
        loading={day !== null && dayQuery.isPending}
        people={
          progress?.map((person) => {
            const look = memberLook(person.userId);
            return { ...person, color: look.color, name: look.name };
          }) ?? null
        }
        top={topHeight + 40}
      />

      {openRecord && openDrive ? (
        <DriveSheet
          key={openDriveKey}
          askPassenger={askPassengerFor === openDriveKey}
          date={formatTimelineDate(openRecord.start.time)}
          deviceName={deviceName(openDrive.senderDeviceId)}
          driverName={memberLook(openDrive.senderUserId).name}
          formatClock={formatClock}
          groupName={group.name}
          groupNames={groups?.map((item) => item.name) ?? [group.name]}
          isOwn={openDrive.senderUserId === selfUserId}
          onClose={closeDrive}
          onDelete={async () => {
            await groupDrives.remove(openDrive);
            closeDrive();
          }}
          onDriving={() => groupDrives.rewrite(openDrive, "driving")}
          onHeight={setSheetHeight}
          onPassenger={() => groupDrives.rewrite(openDrive, "passenger")}
          placeNameAt={drivePlaceName}
          record={openRecord}
          recordedHere={openDrive.senderDeviceId === groupDrives.query.data?.thisDeviceId}
          title={driveLabel(openRecord)}
          units={units}
        />
      ) : (
        <TimelineDock
          canPlay={styleLoaded}
          clock={
            timeline ? (
              <TimelineClockText
                key={timeline.day.key}
                accessibilityLabel={clockLabel}
                day={timeline.day}
                endLabel={dayEndLabel}
                labels={minuteLabels}
                time={clock.time}
              />
            ) : null
          }
          clockLabel={clockLabel}
          follow={
            selectedPerson && selectedPin && !following
              ? {
                  label: `Follow ${selectedPerson.name}`,
                  onPress: () => {
                    setFollowing(true);
                    cameraRef.current?.easeTo({
                      center: [selectedPin.position.longitude, selectedPin.position.latitude],
                      duration: 400,
                      padding: cameraPadding,
                    });
                  },
                }
              : null
          }
          loading={loading}
          message={dockMessage}
          notice={
            <>
              {daysQuery.isError || dayQuery.isError ? (
                <Text className="px-5 pb-2 text-sm text-secondary">
                  Couldn’t reach the server, so this may be out of date.
                </Text>
              ) : null}
              {personId === null && hiddenCount > 0 ? (
                <View className="flex-row items-center justify-between gap-3 pl-5 pr-3">
                  <Text className="shrink text-sm text-secondary">
                    Showing {peopleWithLocations.length - hiddenCount} of{" "}
                    {peopleWithLocations.length} people
                  </Text>
                  <Button size="sm" variant="ghost" onPress={() => setChooserOpen(true)}>
                    <Text>Choose people</Text>
                  </Button>
                </View>
              ) : null}
            </>
          }
          onHeight={(height) => setDock({ height, loading })}
          onOpenDetails={() => showDetails("day")}
          onPlay={playOrPause}
          onShow={chrome.show}
          overview={
            timeline ? (
              <TimelineOverview
                clock={clock.scrubber}
                day={timeline.day}
                lanes={shownPeople}
                scale={scale}
              />
            ) : null
          }
          playing={clock.playing}
          progress={chrome.progress}
          scale={
            <ChoiceMenu
              accessibilityLabel="Time shown"
              options={TIMELINE_SCALES}
              selected={scale}
              onChange={setScale}
            />
          }
          shown={chrome.shown}
          status={status}
          strip={
            timeline ? (
              <TimelineStrip
                clock={clock.scrubber}
                day={timeline.day}
                laneHeight={laneHeight}
                lanes={shownPeople}
                scale={scale}
                shownTime={time}
                stops={shownPeople.flatMap((person) => person.stats.stops)}
                uses24HourClock={uses24HourClock}
                valueLabel={`${clockLabel}, ${status.title}`}
                onScale={setScale}
                onSeek={clock.seek}
                onWidth={setStripWidth}
              />
            ) : null
          }
        />
      )}

      <TimelinePeopleSheet
        groupId={group.id}
        groups={groups ?? []}
        onClose={() => setOpen(null)}
        onPick={setPersonId}
        onSwitchGroup={onSwitchGroup}
        people={members.map((member) => {
          const loaded = peopleDays.find((person) => person.userId === member.userId);
          const chapter = loaded ? timelineChapterAt(loaded.chapters, time) : null;
          return {
            ...member,
            detail: !timeline
              ? undefined
              : budget && !budget.shown.includes(member.userId)
                ? "Not shown on this day"
                : chapter
                  ? chapterStatus(chapter)
                  : "No location",
          };
        })}
        selectedId={personId}
        timeLabel={timeline ? clockLabel : null}
        visible={open === "people"}
      />

      {day && selectableDays.length > 0 ? (
        <TimelineDayPicker
          first={selectableDays[0]?.start ?? day.start}
          last={selectableDays.at(-1)?.start ?? day.start}
          onClose={() => setOpen(null)}
          onPick={(key) => {
            if (selectableDays.some((item) => item.key === key)) pickDay(key);
          }}
          selected={day.start}
          visible={open === "days"}
        />
      ) : null}

      <TimelineDetailsSheet
        onClose={() => setOpen(null)}
        onTab={setTab}
        tab={tab}
        title={
          tab === "week" && selectedName
            ? personId === selfUserId
              ? "Your week"
              : `${selectedName}’s week`
            : tab === "day" && dayLabel
              ? `${selectedName ?? "Everyone"}${dayLabel === "Today" ? ", today" : ` on ${dayLabel}`}`
              : (selectedName ?? "Everyone")
        }
        visible={open === "details"}
      >
        {!personId || !selectedMember ? (
          <ScrollView nestedScrollEnabled contentContainerClassName="gap-3 px-5 pb-4">
            <Text className="text-secondary">
              {
                {
                  day: "Choose someone to see their day.",
                  drives: "Choose someone to see their drives.",
                  week: "Choose someone to see their week of driving.",
                }[tab]
              }
            </Text>
            <TimelinePeopleList
              people={members.map((member) => {
                const loaded = shownPeople.find((person) => person.userId === member.userId);
                const count = loaded?.stats.stops.length ?? 0;
                return {
                  ...member,
                  detail:
                    tab === "day" && loaded
                      ? `${formatLength(loaded.stats.distanceMeters)}, ${count} ${count === 1 ? "stop" : "stops"}`
                      : undefined,
                };
              })}
              selectedId={null}
              onPick={setPersonId}
            />
          </ScrollView>
        ) : tab === "drives" ? (
          <TimelineDrivesView
            days={drivesListDays}
            deviceName={deviceName}
            formatClock={formatClock}
            groupName={group.name}
            header={
              <>
                {deviceSwitch}
                {selectedPerson && driveDetectionOff ? (
                  <DriveInfoBox text={driveDetectionOffText(selectedPerson)} />
                ) : null}
                {statusBoxes}
              </>
            }
            historyQuery={daysQuery}
            name={selectedMember.name}
            onOpen={openDriveFrom}
            onSwitchDevice={(deviceId) =>
              setDeviceChoice((current) => ({ ...current, [personId]: deviceId }))
            }
            placeName={placeName}
            query={groupDrives.query}
            rowOf={driveRow}
          />
        ) : tab === "week" ? (
          <TimelineWeekView
            detectionOffText={
              selectedPerson && driveDetectionOff
                ? selectedPerson.isSelf
                  ? `${deviceName(selectedPerson.device.deviceId)} isn’t recording drives. You can turn it on in Account on that device.`
                  : `${selectedPerson.name}’s ${deviceName(selectedPerson.device.deviceId)} isn’t recording drives. Only ${selectedPerson.name} can turn it on.`
                : null
            }
            deviceId={listDeviceId}
            groupName={group.name}
            header={
              <>
                {deviceSwitch}
                {statusBoxes}
              </>
            }
            isOwn={personId === selfUserId}
            name={selectedMember.name}
            onOpen={openDriveFrom}
            onSeeAll={() => setTab("drives")}
            onStep={(weeks) => setWeekStep((current) => Math.min(0, current + weeks))}
            personId={personId}
            query={groupDrives.query}
            rowOf={driveRow}
            units={units}
            visibleFrom={
              daysQuery.data
                ? Math.max(
                    daysQuery.data.windowStart.getTime(),
                    (daysQuery.data.senders.find((sender) => sender.userId === personId)
                      ?.firstHour ?? 0) * 3_600_000,
                  )
                : null
            }
            weekStep={weekStep}
          />
        ) : selectedPerson ? (
          <TimelineDayLog
            chapters={selectedPerson.chapters}
            color={selectedPerson.color}
            current={selectedChapter}
            figures={[
              { label: "travelled", value: formatLength(selectedPerson.stats.distanceMeters) },
              {
                label: selectedPerson.stats.stops.length === 1 ? "stop" : "stops",
                value: String(selectedPerson.stats.stops.length),
              },
              { label: "moving", value: formatChapterLength(selectedPerson.stats.movingMs) },
            ]}
            footer={
              undecryptable > 0 ? (
                <Text className="pt-3 text-sm text-secondary">
                  {undecryptable === 1
                    ? `1 location couldn’t be decrypted on this ${thisDeviceNoun()}, so it’s left out.`
                    : `${undecryptable.toLocaleString()} locations couldn’t be decrypted on this ${thisDeviceNoun()}, so they’re left out.`}
                </Text>
              ) : null
            }
            formatClock={formatClock}
            formatLength={formatLength}
            header={
              <>
                {selectedPerson.devices.length > 1 ? deviceSwitch : null}
                {driveDetectionOff ? (
                  <DriveInfoBox text={driveDetectionOffText(selectedPerson)} />
                ) : null}
                {statusBoxes}
              </>
            }
            onPick={(chapter) => {
              if (chapter.drive) {
                openDriveFrom(chapter.drive);
                return;
              }
              setOpen(null);
              clock.seek(chapter.start);
            }}
            uses24HourClock={uses24HourClock}
          />
        ) : (
          <Text className="px-5 text-secondary">
            No locations from {selectedMember.name} on this day.
          </Text>
        )}
      </TimelineDetailsSheet>

      {budget ? (
        <TimelinePeopleChooser
          open={chooserOpen}
          people={peopleWithLocations.map((person) => ({
            ...person,
            color: memberLook(person.userId).color,
            name: memberLook(person.userId).name,
          }))}
          shown={budget.shown}
          onApply={(userIds) => {
            setChooserOpen(false);
            setChosenPeople(userIds);
          }}
          onClose={() => setChooserOpen(false)}
        />
      ) : null}
    </View>
  );
};

export default TimelineScreen;
