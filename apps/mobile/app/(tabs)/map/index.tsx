import { useIsFocused } from "@react-navigation/native";
import {
  keepPreviousData,
  skipToken,
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Link, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState, Platform, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { LocationSharingPausedBanner } from "../../../components/map/LocationSharingPausedBanner.tsx";
import { NativeMap } from "../../../components/map/NativeMap.tsx";
import { AnnouncementBanner } from "../../../components/AnnouncementBanner.tsx";
import { NewSignInBanner } from "../../../components/NewSignInBanner.tsx";
import { Button } from "../../../components/ui/Button.tsx";
import { Text } from "../../../components/ui/Text.tsx";
import { useGroupColorRevision } from "../../../hooks/useGroupColorRevision.ts";
import { useCurrentGroupKeyAccess } from "../../../hooks/useGroupKeyAccess.ts";
import { useHiddenMapGroupIds } from "../../../hooks/useHiddenMapGroupIds.ts";
import { useLiveTrackingPositions } from "../../../hooks/useLiveTrackingPositions.ts";
import { useTrackingUploadTime } from "../../../hooks/useTrackingUploadTime.ts";
import { useSelfDeviceLocation } from "../../../hooks/useSelfDeviceLocation.ts";
import { trpc } from "../../../lib/api.ts";
import { applySelfDeviceLocation } from "../../../lib/applySelfDeviceLocation.ts";
import { authClient } from "../../../lib/auth-client.ts";
import {
  buildLiveMapMarkers,
  labelDeviceIcons,
} from "@openbeacon/client-core/buildLiveMapMarkers.ts";
import {
  classifyMapPeople,
  flagUnreadableMarkers,
} from "@openbeacon/client-core/classifyMapPeople.ts";
import { loadPersonalNicknames } from "../../../lib/personalNicknames.ts";
import { Alert } from "../../../lib/alert.ts";
import { useOfflineStatus } from "../../../lib/networkStatus.ts";
import { buildPlacePins, hiddenGroupWithPlace } from "@openbeacon/client-core/places.ts";
import {
  confirmDeletePlace,
  groupPlacesQueryKey,
  groupPlacesQueryOptions,
} from "../../../lib/placeSync.ts";
import { canShowSharedLocation } from "@openbeacon/client-core/locationSharingVisibility.ts";
import { getGroupColor } from "../../../lib/groupColor.ts";
import { setMapGroupHidden } from "../../../lib/hiddenMapGroups.ts";
import { pickTimelineGroupId } from "../../../lib/timelineGroup.ts";
import {
  hideMapGroupMarkers,
  listHiddenMapPeople,
  resolveHiddenGroupIds,
  shownMapGroups,
} from "@openbeacon/client-core/mapGroupVisibility.ts";
import { nextMapMarkerSelection } from "../../../lib/mapMarkerSelection.ts";
import type { MapMemberDevice } from "@openbeacon/client-core/mapTrackingTypes.ts";
import { registeredDeviceQueryOptions } from "../../../lib/registeredDevice.ts";
import { resolveSelfDeviceLocationFallback } from "../../../lib/resolveSelfDeviceLocationFallback.ts";
import { storage } from "../../../lib/storage.ts";
import { dismissTrackingQueueEviction, getTrackingQueueEviction } from "../../../lib/tracking.ts";
import { thisDeviceNoun } from "../../../lib/thisDeviceNoun.ts";
import { useActiveCrash } from "../../../lib/crashAlertSync.ts";
import { InviteMemberToGroupDialog } from "../../../components/dialogs/InviteMemberToGroupDialog.tsx";
import { SetupChecklistCard, TourOfferCard } from "../../../components/map/MapIntroCards.tsx";
import { finishMapIntro, peopleTrayOpenKey, useMapIntro } from "../../../lib/mapIntro.ts";

const keyBannerDismissedKey = (userId: string, groupId: string) =>
  `map.keyBannerDismissed.${userId}.${groupId}`;

const MapScreen = () => {
  const insets = useSafeAreaInsets();
  const {
    dropRemovedDevices,
    positions: livePositions,
    refreshingAfterForeground,
    status: trackingStatus,
  } = useLiveTrackingPositions();
  const { data: session } = authClient.useSession();
  const userId = session?.user.id;
  const isFocused = useIsFocused();
  const offline = useOfflineStatus();
  const { data: groups } = useQuery({
    ...trpc.groupMembership.list.queryOptions(),
    enabled: false,
    placeholderData: keepPreviousData,
  });
  const nicknames = useQueries({
    queries: (groups ?? []).map((group) => ({
      queryKey: ["personalNicknames", group.id, userId],
      queryFn: userId ? () => loadPersonalNicknames(group.id, userId) : skipToken,
    })),
    combine: (results) => results.map((result) => result.data),
    subscribed: isFocused,
  });
  const {
    placeId: focusPlaceId,
    crashUserId,
    tour,
  } = useLocalSearchParams<{
    placeId?: string;
    crashUserId?: string;
    tour?: string;
  }>();
  const router = useRouter();
  const groupPlaces = useQueries({
    queries: (groups ?? []).map((group) => groupPlacesQueryOptions(group.id, userId)),
    combine: (results) => results.map((result) => result.data),
    subscribed: isFocused,
  });
  const groupsWithNicknames = useMemo(
    () =>
      groups?.map((group, index) => ({
        ...group,
        members: group.members.map((member) => ({
          ...member,
          name: nicknames[index]?.[member.id]?.name ?? member.name,
        })),
      })),
    [groups, nicknames],
  );
  const keyAccess = useCurrentGroupKeyAccess(
    groups?.map((group) => group.id) ?? [],
    session?.user.id,
  );
  const keyAccessSignature = keyAccess
    .map((access) => access.data?.current ?? (access.isError ? "failed" : ""))
    .join(",");
  const keyAccessByGroupId = useMemo(() => {
    const statuses = keyAccessSignature.split(",");
    const byGroupId = new Map<string, "available" | "failed" | "missing" | "unavailable">();
    groups?.forEach((group, index) => {
      const status = (["available", "failed", "missing", "unavailable"] as const).find(
        (item) => item === statuses[index],
      );
      if (status) byGroupId.set(group.id, status);
    });
    return byGroupId;
  }, [groups, keyAccessSignature]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string | null>(null);
  const selfUserId = session?.user.id ?? "";
  const { data: registeredDevice } = useQuery(registeredDeviceQueryOptions(selfUserId));
  const selfDeviceId = registeredDevice?.userId === selfUserId ? registeredDevice.deviceId : "";
  const { data: providers } = useQuery(trpc.auth.providers.queryOptions());
  const { mutateAsync: requestUpdate } = useMutation({
    ...trpc.groupTracking.requestUpdate.mutationOptions(),
    networkMode: "always",
  });
  const memberDeviceLists = useQueries({
    queries: (groups ?? []).map((group) => ({
      ...trpc.groupMembership.listMemberDevices.queryOptions({ groupId: group.id }),
      subscribed: isFocused,
    })),
    combine: listMemberDeviceResults,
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
  const appliedMemberDeviceLists = useRef(new WeakSet<readonly MapMemberDevice[]>());
  useEffect(() => {
    groups?.forEach((group, index) => {
      const devices = memberDeviceLists[index];
      if (!devices || appliedMemberDeviceLists.current.has(devices)) return;
      appliedMemberDeviceLists.current.add(devices);
      dropRemovedDevices({
        activeDeviceIds: new Set(devices.map(({ deviceId }) => deviceId)),
        groupId: group.id,
      });
    });
  }, [dropRemovedDevices, groups, memberDeviceLists]);
  const peopleTrayKey = peopleTrayOpenKey(selfUserId);
  const storedPeopleTrayOpen = useMemo(
    () => storage.getBoolean(peopleTrayKey) ?? false,
    [peopleTrayKey],
  );
  const [peopleTrayOverride, setPeopleTrayOverride] = useState<{
    open: boolean;
    userId: string;
  } | null>(null);
  const peopleTrayOpen =
    peopleTrayOverride?.userId === selfUserId ? peopleTrayOverride.open : storedPeopleTrayOpen;
  const intro = useMapIntro(selfUserId);
  const [touring, setTouring] = useState(false);
  const [inviteGroupId, setInviteGroupId] = useState<string | null>(null);
  const inviteGroupRole = groups
    ?.find((group) => group.id === inviteGroupId)
    ?.members.find((member) => member.userId === selfUserId)?.role;
  const startTour = useCallback(() => {
    finishMapIntro(selfUserId, "tourOffered");
    setSelectedDeviceId(null);
    setPeopleTrayOverride({ open: true, userId: selfUserId });
    setTouring(true);
  }, [selfUserId]);
  useEffect(() => {
    if (!tour || !selfUserId) return;
    router.setParams({ tour: undefined });
    startTour();
  }, [router, selfUserId, startTour, tour]);
  const [onlyGroup] = groups ?? [];
  const emptyGroup =
    groups?.length === 1 &&
    onlyGroup?.members.length === 1 &&
    onlyGroup.members[0]?.role !== "MEMBER"
      ? { name: onlyGroup.name, onInvite: () => setInviteGroupId(onlyGroup.id) }
      : null;
  const [appActive, setAppActive] = useState(() => AppState.currentState === "active");
  const [now, setNow] = useState(() => Date.now());
  const selfDeviceLocation = useSelfDeviceLocation(selfUserId.length > 0);
  const lastSentAt = useTrackingUploadTime(selfUserId, groups?.map((group) => group.id) ?? []);
  const queryClient = useQueryClient();
  const evictionQueryKey = ["trackingQueueEviction", selfUserId];
  const { data: queueEviction } = useQuery({
    queryKey: evictionQueryKey,
    networkMode: "always",
    enabled: selfUserId.length > 0,
    subscribed: isFocused,
    refetchInterval: 60_000,
    queryFn: () => getTrackingQueueEviction(selfUserId),
  });
  const dismissQueueEviction = useMutation({
    mutationFn: dismissTrackingQueueEviction,
    networkMode: "always",
    onSettled: () => queryClient.invalidateQueries({ queryKey: evictionQueryKey }),
  });
  const groupColorRevision = useGroupColorRevision();
  const storedHiddenGroupIds = useHiddenMapGroupIds(session?.user.id);
  const hiddenGroupIds = useMemo(
    () => resolveHiddenGroupIds(groups ?? [], storedHiddenGroupIds),
    [groups, storedHiddenGroupIds],
  );
  const groupOptions = useMemo(() => {
    void groupColorRevision;
    return (groups ?? []).map((group) => ({
      color: getGroupColor(group.id),
      hidden: hiddenGroupIds.has(group.id),
      id: group.id,
      memberCount: group.members.filter((member) => member.userId !== selfUserId).length,
      name: group.name,
    }));
  }, [groupColorRevision, groups, hiddenGroupIds, selfUserId]);
  const placePins = useMemo(
    () =>
      buildPlacePins({
        groups: (groups ?? []).map((group, index) => ({
          canManage: group.members.some(
            (member) =>
              member.userId === userId && (member.role === "OWNER" || member.role === "ADMIN"),
          ),
          id: group.id,
          memberUserIds: group.members.map((member) => member.userId),
          name: group.name,
          places: groupPlaces[index],
        })),
        hiddenGroupIds,
      }),
    [groupPlaces, groups, hiddenGroupIds, userId],
  );
  const shownGroups = useMemo(
    () =>
      groupsWithNicknames &&
      shownMapGroups({ groups: groupsWithNicknames, hiddenGroupIds, selfUserId }),
    [groupsWithNicknames, hiddenGroupIds, selfUserId],
  );
  const [, setKeyBannerRevision] = useState(0);
  const groupsMissingKeys =
    groups?.filter(
      (group, index) =>
        !hiddenGroupIds.has(group.id) &&
        keyAccess[index]?.data?.current === "missing" &&
        !storage.getBoolean(keyBannerDismissedKey(selfUserId, group.id)),
    ) ?? [];
  const dismissKeyBanners = (groupIds: readonly string[]) => {
    for (const groupId of groupIds) storage.set(keyBannerDismissedKey(selfUserId, groupId), true);
    setKeyBannerRevision((revision) => revision + 1);
  };

  const selfFallback = useMemo(() => {
    void groupColorRevision;
    return resolveSelfDeviceLocationFallback({
      getGroupColor,
      groups: groupsWithNicknames ?? [],
      selfUserId,
      selfUser: session?.user
        ? { name: session.user.name, image: session.user.image ?? null }
        : null,
    });
  }, [groupColorRevision, groupsWithNicknames, selfUserId, session?.user]);

  const markers = useMemo(() => {
    void groupColorRevision;
    if (!selfUserId) {
      return [];
    }

    return labelDeviceIcons({
      markers: flagUnreadableMarkers({
        groups: shownGroups ?? [],
        markers: hideMapGroupMarkers({
          getGroupColor,
          groups: groupsWithNicknames ?? [],
          hiddenGroupIds,
          markers: applySelfDeviceLocation({
            markers: buildLiveMapMarkers({
              getGroupColor,
              groups: groupsWithNicknames ?? [],
              positions: livePositions,
              selfDeviceId,
            }),
            selfDeviceId,
            selfDeviceLocation,
            selfFallback,
            selfUserId,
            lastSentAt,
          }),
          selfUserId,
        }),
        status: trackingStatus,
      }),
      memberDevices,
    }).filter((marker) => canShowSharedLocation(marker, trackingStatus.sharing));
  }, [
    groupColorRevision,
    groupsWithNicknames,
    hiddenGroupIds,
    livePositions,
    memberDevices,
    shownGroups,
    selfDeviceId,
    selfDeviceLocation,
    selfFallback,
    selfUserId,
    lastSentAt,
    trackingStatus,
  ]);

  const people = useMemo(() => {
    if (!selfUserId || !groupsWithNicknames || !shownGroups) {
      return null;
    }

    return {
      ...classifyMapPeople({
        groups: shownGroups,
        keyAccess: keyAccessByGroupId,
        markers,
        now,
        selfUserId,
        status: trackingStatus,
      }),
      hidden: listHiddenMapPeople({ groups: groupsWithNicknames, hiddenGroupIds, selfUserId }),
    };
  }, [
    groupsWithNicknames,
    hiddenGroupIds,
    keyAccessByGroupId,
    markers,
    now,
    selfUserId,
    shownGroups,
    trackingStatus,
  ]);

  const clearFocusPlace = useCallback(() => router.setParams({ placeId: undefined }), [router]);

  const hiddenPlaceAlertedRef = useRef<string | null>(null);

  useEffect(() => {
    if (!focusPlaceId) {
      hiddenPlaceAlertedRef.current = null;
      return;
    }
    if (!selfUserId || hiddenPlaceAlertedRef.current === focusPlaceId) return;
    const group = hiddenGroupWithPlace({
      groups: (groups ?? []).map((item, index) => ({ ...item, places: groupPlaces[index] })),
      hiddenGroupIds,
      placeId: focusPlaceId,
    });
    if (!group) return;
    hiddenPlaceAlertedRef.current = focusPlaceId;
    clearFocusPlace();
    Alert.alert(`${group.name} is hidden on the map`, undefined, [
      { text: "Cancel", style: "cancel" },
      {
        text: `Show ${group.name}`,
        onPress: () => {
          setMapGroupHidden({ groupId: group.id, hidden: false, userId: selfUserId });
          router.setParams({ placeId: focusPlaceId });
        },
      },
    ]);
  }, [clearFocusPlace, focusPlaceId, groupPlaces, groups, hiddenGroupIds, router, selfUserId]);

  useEffect(() => {
    for (const [groupId, access] of keyAccessByGroupId) {
      if (access === "available") storage.remove(keyBannerDismissedKey(selfUserId, groupId));
    }
  }, [keyAccessByGroupId, selfUserId]);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      setAppActive(state === "active");
    });
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    if (!isFocused || !appActive || !peopleTrayOpen) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, [appActive, isFocused, peopleTrayOpen]);

  const selectedUserId =
    markers.find((marker) => marker.deviceId === selectedDeviceId)?.userId ?? null;
  const crash = useActiveCrash(selfUserId || undefined, crashUserId ?? selectedUserId);
  const clearFocusCrash = useCallback(() => router.setParams({ crashUserId: undefined }), [router]);

  const selectionMissing = selectedDeviceId !== null && selectedUserId === null;
  const findingSelectedSelf = selectedDeviceId === selfDeviceId && selfDeviceLocation === null;
  useEffect(() => {
    if (!selectionMissing) return;
    if (!findingSelectedSelf) {
      setSelectedDeviceId(null);
      return;
    }
    if (!isFocused || !appActive) return;
    const timer = setTimeout(() => setSelectedDeviceId(null), 15_000);
    return () => clearTimeout(timer);
  }, [appActive, findingSelectedSelf, isFocused, selectionMissing]);

  return (
    <View
      className="flex-1 bg-background"
      importantForAccessibility={touring && isFocused ? "no-hide-descendants" : "auto"}
    >
      <NativeMap
        bottomInset={Platform.OS === "ios" ? insets.bottom + 56 : 0}
        awaitingLiveSelfFix={selfDeviceLocation?.cached !== false}
        crash={crash}
        devices={memberDevices.map((device) => ({
          ...device,
          paused:
            trackingStatus.sharing?.find((state) => state.deviceId === device.deviceId)?.paused ??
            false,
          unreadable: trackingStatus.undecryptable.some(
            (item) => item.deviceId === device.deviceId && item.userId === device.userId,
          ),
        }))}
        emptyGroup={emptyGroup}
        onEndTour={touring && isFocused ? () => setTouring(false) : undefined}
        onUpdateNowTipSeen={
          intro?.updateNowTip ? () => finishMapIntro(selfUserId, "updateNowTip") : undefined
        }
        focusCrashUserId={crashUserId ?? null}
        onFocusCrashHandled={clearFocusCrash}
        focusPlaceId={focusPlaceId ?? null}
        onFocusPlaceHandled={clearFocusPlace}
        places={placePins}
        onDeletePlace={(place, onDeleted) =>
          confirmDeletePlace({
            groupId: place.groupId,
            name: place.name,
            placeId: place.id,
            onDeleted: () => {
              onDeleted();
              void queryClient.invalidateQueries({ queryKey: groupPlacesQueryKey(place.groupId) });
              void queryClient.invalidateQueries({ queryKey: ["groupHistory", place.groupId] });
            },
          })
        }
        groupOptions={groupOptions}
        onRequestUpdate={providers?.push ? (userId) => requestUpdate({ userId }) : undefined}
        onSetGroupHidden={(groupId, hidden) => {
          if (!selfUserId) return;
          setMapGroupHidden({ groupId, hidden, userId: selfUserId });
        }}
        locationsLoading={
          refreshingAfterForeground ||
          trackingStatus.membership === "loading" ||
          (trackingStatus.membership === "loaded" &&
            (groups ?? []).some((group) => trackingStatus.groups[group.id] === undefined))
        }
        markers={markers}
        now={now}
        people={people}
        peopleTrayOpen={peopleTrayOpen}
        onPeopleTrayOpenChange={(open) => {
          storage.set(peopleTrayKey, open);
          setPeopleTrayOverride({ open, userId: selfUserId });
        }}
        selectedDeviceId={selectedDeviceId}
        timelineGroupId={
          selfUserId && isFocused
            ? pickTimelineGroupId({
                groupIds: groups?.map((group) => group.id) ?? [],
                hiddenGroupIds,
                userId: selfUserId,
              })
            : null
        }
        onSelectDeviceId={(deviceId) => {
          setSelectedDeviceId((current) => nextMapMarkerSelection(current, deviceId));
        }}
      />
      <ScrollView
        pointerEvents="box-none"
        className="absolute left-3 right-20"
        style={{ top: insets.top + 56, maxHeight: "65%" }}
      >
        <AnnouncementBanner className="mb-2" />
        <NewSignInBanner subscribed={isFocused} />
        <LocationSharingPausedBanner
          polled={trackingStatus.sharing?.find((state) => state.deviceId === selfDeviceId) ?? null}
          subscribed={isFocused}
          userId={selfUserId}
        />
        {!offline &&
          (trackingStatus.connection === "failing" || trackingStatus.membership === "failed") && (
            <View
              accessibilityRole="alert"
              className="mb-2 rounded-3xl border border-warning-accent bg-card p-4"
            >
              <Text className="text-warning-text">
                Can’t reach the server. Locations shown may be out of date.
              </Text>
            </View>
          )}
        {queueEviction && (
          <View className="mb-2 gap-2 rounded-3xl border border-warning-accent bg-card p-4">
            <Text className="font-semibold text-warning-text">
              Some location history was removed
            </Text>
            <Text>
              This {thisDeviceNoun()} was offline long enough to fill its 10 MB upload queue. To
              keep sharing your latest location, history queued between{" "}
              {new Date(queueEviction.oldestQueuedAt).toLocaleString(undefined, {
                dateStyle: "medium",
                timeStyle: "short",
              })}{" "}
              and{" "}
              {new Date(queueEviction.newestQueuedAt).toLocaleString(undefined, {
                dateStyle: "medium",
                timeStyle: "short",
              })}{" "}
              was deleted before it could be uploaded.
            </Text>
            <Button
              size="sm"
              variant="secondary"
              className="self-start"
              loading={dismissQueueEviction.isPending}
              onPress={() => dismissQueueEviction.mutate(queueEviction)}
            >
              <Text>Dismiss</Text>
            </Button>
          </View>
        )}
        {groupsMissingKeys.length <= 2 &&
          groupsMissingKeys.map((group) => (
            <View
              key={group.id}
              className="mb-2 gap-2 rounded-3xl border border-destructive-text bg-card p-4"
            >
              <Text className="font-semibold text-destructive-text">
                Can’t show locations for {group.name}
              </Text>
              <Text>
                This {thisDeviceNoun()} can’t access the group’s encryption key. Group locations may
                be unavailable.
              </Text>
              <View className="flex-row flex-wrap items-center gap-3">
                <Link
                  href={{ pathname: "/(tabs)/groups/[groupId]", params: { groupId: group.id } }}
                  asChild
                >
                  <Button size="sm">
                    <Text>Open group</Text>
                  </Button>
                </Link>
                <Button size="sm" variant="secondary" onPress={() => dismissKeyBanners([group.id])}>
                  <Text>Dismiss</Text>
                </Button>
              </View>
            </View>
          ))}
        {groupsMissingKeys.length > 2 && (
          <View className="mb-2 gap-2 rounded-3xl border border-destructive-text bg-card p-4">
            <Text className="font-semibold text-destructive-text">
              Multiple groups require attention
            </Text>
            <View className="flex-row flex-wrap items-center gap-3">
              <Link href="/(tabs)/groups/list" asChild>
                <Button size="sm">
                  <Text>Open groups</Text>
                </Button>
              </Link>
              <Button
                size="sm"
                variant="secondary"
                onPress={() => dismissKeyBanners(groupsMissingKeys.map((group) => group.id))}
              >
                <Text>Dismiss</Text>
              </Button>
            </View>
          </View>
        )}
        {touring || !intro ? null : intro.tourOffered ? (
          <TourOfferCard onStart={startTour} userId={selfUserId} />
        ) : intro.checklistOpen ? (
          <SetupChecklistCard
            groups={groups}
            hasPlace={
              groupPlaces.some((places) => places && places.length > 0)
                ? true
                : groupPlaces.some((places) => places === undefined)
                  ? undefined
                  : false
            }
            onInvite={setInviteGroupId}
            subscribed={isFocused}
            userId={selfUserId}
          />
        ) : null}
      </ScrollView>
      {inviteGroupId ? (
        <InviteMemberToGroupDialog
          open
          setOpen={(open) => {
            if (!open) setInviteGroupId(null);
          }}
          groupId={inviteGroupId}
          canInviteAdmins={inviteGroupRole === "OWNER"}
          initialTab="link"
        />
      ) : null}
    </View>
  );
};

const listMemberDeviceResults = (
  results: readonly { data?: readonly MapMemberDevice[] | undefined }[],
) => results.map((result) => result.data);

export default MapScreen;
