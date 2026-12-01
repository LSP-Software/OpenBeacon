import {
  buildLiveMapMarkers,
  labelDeviceIcons,
} from "@openbeacon/client-core/buildLiveMapMarkers.ts";
import {
  classifyMapPeople,
  flagUnreadableMarkers,
} from "@openbeacon/client-core/classifyMapPeople.ts";
import { GROUP_COLOR_PALETTE, type GroupColor } from "@openbeacon/client-core/groupColor.ts";
import { canShowSharedLocation } from "@openbeacon/client-core/locationSharingVisibility.ts";
import {
  hideMapGroupMarkers,
  listHiddenMapPeople,
  resolveHiddenGroupIds,
  shownMapGroups,
} from "@openbeacon/client-core/mapGroupVisibility.ts";
import {
  createPersonalDataReader,
  openGroupColor,
  openNickname,
} from "@openbeacon/client-core/personalData.ts";
import {
  buildPlacePins,
  decryptPlaceGeometry,
  type GroupPlace,
  metersBetween,
  peopleAtPlace,
} from "@openbeacon/client-core/places.ts";
import { tryCatch } from "@openbeacon/shared";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { keyMaterial } from "./groups.ts";
import { useLiveTracking } from "./liveTracking.ts";
import { useSettings } from "./settings.ts";
import { useViewer } from "./viewer.tsx";

const PLACES_STALE_MS = 5 * 60_000;
const PERSONAL_DATA_STALE_MS = 60_000;

export const useNow = (intervalMs: number) => {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") setNow(Date.now());
    }, intervalMs);
    const catchUp = () => setNow(Date.now());
    document.addEventListener("visibilitychange", catchUp);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", catchUp);
    };
  }, [intervalMs]);
  return now;
};

export const useMapData = () => {
  const {
    api,
    epochUnreadable,
    groups: loadedGroups,
    keys,
    reportError,
    resolveEpochKey,
    trpc,
  } = useViewer();
  const queryClient = useQueryClient();
  const settings = useSettings();
  const now = useNow(15_000);
  const selfUserId = keys.userId;
  const { data: polledGroups } = useQuery({
    ...trpc.groupMembership.list.queryOptions(),
    enabled: false,
  });
  const groups = polledGroups ?? loadedGroups;
  const tracking = useLiveTracking({
    api,
    onGroups: (next) => queryClient.setQueryData(trpc.groupMembership.list.queryKey(), next),
    reportError,
    resolveEpochKey,
  });

  const read = useMemo(() => {
    const { device, getHistoryKey } = keyMaterial(keys);
    return createPersonalDataReader({
      readDeviceKey: async () => device.privateKey,
      readHistoryKey: getHistoryKey,
    });
  }, [keys]);

  const nicknames = useQueries({
    queries: groups.map((group) => ({
      queryKey: ["viewerNicknames", group.id],
      refetchInterval: PERSONAL_DATA_STALE_MS,
      staleTime: PERSONAL_DATA_STALE_MS,
      queryFn: async () => {
        const records = await api.groupMembership.nicknames.query({ groupId: group.id });
        const opened = await Promise.all(
          records.map(async (record) => {
            const name = await tryCatch(
              openNickname({
                read,
                userId: selfUserId,
                groupId: group.id,
                memberId: record.targetId,
                sealed: record.ciphertext,
              }),
            );
            return [record.targetId, name.data ?? null] as const;
          }),
        );
        return new Map(opened);
      },
    })),
    combine: (results) => results.map((result) => result.data),
  });

  const { data: colors } = useQuery({
    queryKey: ["viewerGroupColors"],
    refetchInterval: PERSONAL_DATA_STALE_MS,
    staleTime: PERSONAL_DATA_STALE_MS,
    queryFn: async () => {
      const records = await api.groupMembership.colors.query();
      const opened = await Promise.all(
        records.map(async (record) => {
          const color = await tryCatch(
            openGroupColor({
              read,
              userId: selfUserId,
              groupId: record.groupId,
              sealed: record.ciphertext,
            }),
          );
          return [record.groupId, color.data ?? null] as const;
        }),
      );
      return new Map(opened);
    },
  });

  const placeResults = useQueries({
    queries: groups.map((group) => ({
      queryKey: ["viewerPlaces", group.id],
      refetchInterval: (query: { state: { data: GroupPlace[] | undefined } }) =>
        query.state.data?.some((place) => !place.geometry)
          ? PERSONAL_DATA_STALE_MS
          : PLACES_STALE_MS,
      staleTime: PLACES_STALE_MS,
      queryFn: async (): Promise<GroupPlace[]> => {
        const list = await api.groupPlaces.list.query({ groupId: group.id });
        return Promise.all(
          list.places.map(async (place) => {
            const epochKey = await resolveEpochKey({ epochId: place.epochId, groupId: group.id });
            return {
              ...place,
              geometry: epochKey
                ? decryptPlaceGeometry({ epochKey, groupId: group.id, place })
                : null,
            };
          }),
        );
      },
    })),
    combine: (results) => ({
      data: results.map((result) => result.data),
      failed: results.map((result) => result.isError && result.data === undefined),
      fetching: results.some((result) => result.isFetching),
      retry: () => {
        for (const result of results) if (result.isError) void result.refetch();
      },
    }),
  });
  const places = placeResults.data;

  const memberDeviceLists = useQueries({
    queries: groups.map((group) => ({
      ...trpc.groupMembership.listMemberDevices.queryOptions({ groupId: group.id }),
      refetchInterval: PERSONAL_DATA_STALE_MS,
    })),
    combine: (results) => results.map((result) => result.data),
  });
  const memberDevices = useMemo(
    () => [
      ...new Map(
        memberDeviceLists
          .flatMap((devices) => devices ?? [])
          .map((device) => [device.deviceId, device]),
      ).values(),
    ],
    [memberDeviceLists],
  );
  const appliedMemberDeviceLists = useRef(new WeakSet<object>());
  const { dropRemovedDevices } = tracking;
  useEffect(() => {
    groups.forEach((group, index) => {
      const devices = memberDeviceLists[index];
      if (!devices || appliedMemberDeviceLists.current.has(devices)) return;
      appliedMemberDeviceLists.current.add(devices);
      dropRemovedDevices({
        activeDeviceIds: new Set(devices.map(({ deviceId }) => deviceId)),
        groupId: group.id,
      });
    });
  }, [dropRemovedDevices, groups, memberDeviceLists]);

  const getGroupColor = useMemo(
    () =>
      (groupId: string): GroupColor =>
        colors?.get(groupId) ?? GROUP_COLOR_PALETTE[0],
    [colors],
  );

  const groupsWithNicknames = useMemo(
    () =>
      groups.map((group, index) => ({
        ...group,
        members: group.members.map((member) => {
          const nickname = nicknames[index]?.get(member.id);
          return {
            ...member,
            name: nickname ?? member.name,
            names: nickname ? [nickname, member.name] : [member.name],
          };
        }),
      })),
    [groups, nicknames],
  );

  const unreadableGroupIds = useMemo(
    () =>
      new Set(
        groups.flatMap((group) =>
          group.latestEpochId &&
          epochUnreadable({ epochId: group.latestEpochId, groupId: group.id })
            ? [group.id]
            : [],
        ),
      ),
    [epochUnreadable, groups],
  );

  const hiddenGroupIds = useMemo(
    () => resolveHiddenGroupIds(groups, settings.hiddenGroups),
    [groups, settings.hiddenGroups],
  );

  const shownGroups = useMemo(
    () => shownMapGroups({ groups: groupsWithNicknames, hiddenGroupIds, selfUserId }),
    [groupsWithNicknames, hiddenGroupIds, selfUserId],
  );

  const markers = useMemo(
    () =>
      labelDeviceIcons({
        markers: flagUnreadableMarkers({
          groups: shownGroups,
          markers: hideMapGroupMarkers({
            getGroupColor,
            groups: groupsWithNicknames,
            hiddenGroupIds,
            markers: buildLiveMapMarkers({
              getGroupColor,
              groups: groupsWithNicknames,
              positions: tracking.positions,
              selfDeviceId: keys.deviceId,
            }),
            selfUserId,
          }),
          status: tracking.status,
        }),
        memberDevices,
      }).filter((marker) => canShowSharedLocation(marker, tracking.status.sharing)),
    [
      getGroupColor,
      groupsWithNicknames,
      hiddenGroupIds,
      keys.deviceId,
      memberDevices,
      selfUserId,
      shownGroups,
      tracking.positions,
      tracking.status,
    ],
  );

  const people = useMemo(
    () => ({
      ...classifyMapPeople({
        groups: shownGroups,
        keyAccess: new Map(
          groups.map((group) => [
            group.id,
            unreadableGroupIds.has(group.id) ? ("missing" as const) : ("available" as const),
          ]),
        ),
        markers,
        now,
        selfUserId,
        status: tracking.status,
      }),
      hidden: listHiddenMapPeople({ groups: groupsWithNicknames, hiddenGroupIds, selfUserId }),
    }),
    [
      groups,
      groupsWithNicknames,
      hiddenGroupIds,
      markers,
      now,
      selfUserId,
      shownGroups,
      tracking.status,
      unreadableGroupIds,
    ],
  );

  const placePins = useMemo(
    () =>
      buildPlacePins({
        groups: groups.map((group, index) => ({
          canManage: false,
          id: group.id,
          memberUserIds: group.members.map((member) => member.userId),
          name: group.name,
          places: places[index],
        })),
        hiddenGroupIds,
      }),
    [groups, hiddenGroupIds, places],
  );

  const rows = useMemo(() => {
    const seen = new Set<string>();
    return shownGroups.flatMap((group) =>
      group.members.flatMap((member, memberIndex) => {
        if (seen.has(member.userId)) return [];
        seen.add(member.userId);
        const groupColors = [
          ...new Set(
            shownGroups
              .filter((item) => item.members.some((other) => other.userId === member.userId))
              .map((item) => getGroupColor(item.id)),
          ),
        ];
        return [
          {
            color:
              GROUP_COLOR_PALETTE[memberIndex % GROUP_COLOR_PALETTE.length] ??
              GROUP_COLOR_PALETTE[0],
            groupId: group.id,
            image: member.image,
            isSelf: member.userId === selfUserId,
            memberName: member.name,
            name: member.userId === selfUserId ? "You" : member.name,
            ringColors: groupColors,
            userId: member.userId,
          },
        ];
      }),
    );
  }, [getGroupColor, selfUserId, shownGroups]);

  const pins = useMemo(
    () => [...people.upToDate, ...people.outOfDate],
    [people.outOfDate, people.upToDate],
  );

  const placeOf = useMemo(
    () =>
      (person: {
        latitude: number;
        longitude: number;
        timestamp: string | null;
        userId: string;
      }) => {
        const { timestamp } = person;
        if (timestamp === null) return null;
        let nearest: { distance: number; place: (typeof placePins)[number] } | null = null;
        for (const place of placePins) {
          if (!place.memberUserIds.includes(person.userId)) continue;
          const geometry = {
            latitude: place.latitude,
            longitude: place.longitude,
            radiusMeters: place.radiusMeters,
            v: 1 as const,
          };
          if (peopleAtPlace({ geometry, now, people: [{ ...person, timestamp }] }).length === 0)
            continue;
          const distance = metersBetween(place, person);
          if (!nearest || distance < nearest.distance) nearest = { distance, place };
        }
        return nearest?.place ?? null;
      },
    [now, placePins],
  );

  return {
    getGroupColor,
    groups: groupsWithNicknames,
    hiddenGroupIds,
    now,
    people,
    pins,
    placeOf,
    placePins,
    places,
    placesFailed: placeResults.failed,
    placesFetching: placeResults.fetching,
    retryPlaces: placeResults.retry,
    rows,
    shownGroups,
    status: tracking.status,
    unreadableGroupIds,
  };
};

export type MapData = ReturnType<typeof useMapData>;
