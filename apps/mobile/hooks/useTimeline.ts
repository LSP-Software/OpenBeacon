import { useQuery, useQueryClient } from "@tanstack/react-query";
import { tryCatch } from "@openbeacon/shared";
import { useEffect, useMemo, useRef, useState } from "react";
import { trpc, trpcClient } from "../lib/api.ts";
import { ensureDeviceKeyRegistration } from "../lib/deviceKeys.ts";
import { unwrapEpochKeyFromWraps } from "@openbeacon/client-core/epochKeys.ts";
import { createHistoryKeyReader } from "../lib/epochKeys.ts";
import { buildTimeline } from "@openbeacon/client-core/timeline.ts";
import {
  buildTimelineDayPicker,
  timelineWindowStart,
} from "@openbeacon/client-core/timelineDays.ts";
import { loadTimelineDay, refreshTimelineDay } from "@openbeacon/client-core/timelineLoad.ts";
import type {
  TimelineDay,
  TimelineDecryptProgress,
  TimelineDeviceData,
  TimelineSender,
} from "@openbeacon/client-core/timelineTypes.ts";

export const useTimelineDays = (groupId: string, userId?: string) => {
  const query = useQuery({
    ...trpc.groupTracking.historyDays.queryOptions({ groupId }),
    refetchInterval: 60_000,
  });
  const { data, dataUpdatedAt } = query;
  const queryClient = useQueryClient();
  const shares = data
    ? JSON.stringify(data.senders.map((sender) => [sender.userId, sender.historyShare]))
    : null;
  const seenShares = useRef(shares);
  useEffect(() => {
    if (shares === null) return;
    if (seenShares.current !== null && seenShares.current !== shares) {
      void queryClient.resetQueries({ queryKey: ["timelineDay", groupId] });
    }
    seenShares.current = shares;
  }, [groupId, queryClient, shares]);
  const windowStart = useMemo(() => (data ? timelineWindowStart(data) : null), [data]);
  const days = useMemo(
    () =>
      data && windowStart
        ? buildTimelineDayPicker({ devices: data.devices, now: dataUpdatedAt, userId, windowStart })
        : null,
    [data, dataUpdatedAt, userId, windowStart],
  );
  return { days, query, windowStart };
};

export const useTimelineDay = ({
  day: pickedDay,
  groupId,
  senders,
  userIds,
  windowStart,
}: {
  day: TimelineDay | null;
  groupId: string;
  senders: readonly TimelineSender[];
  userIds: readonly string[];
  windowStart: Date | null;
}) => {
  const { end, key, start } = pickedDay ?? {};
  const day = useMemo(
    () =>
      key === undefined || start === undefined || end === undefined ? null : { end, key, start },
    [end, key, start],
  );
  const windowStartTime = windowStart?.getTime();
  const queryClient = useQueryClient();
  const people = [...userIds].sort();
  const loadKey = JSON.stringify([day?.key, people]);
  const [progress, setProgress] = useState<{
    loadKey: string;
    people: TimelineDecryptProgress[];
  } | null>(null);
  const [partial, setPartial] = useState<{
    devices: TimelineDeviceData[];
    joinStart: number | null;
    loadKey: string;
    now: number;
  } | null>(null);
  const query = useQuery({
    enabled: day !== null && userIds.length > 0,
    queryKey: ["timelineDay", groupId, day?.key, people],
    staleTime: day && day.end <= Date.now() ? Number.POSITIVE_INFINITY : 60_000,
    queryFn: async ({ queryKey, signal }) => {
      if (!day) throw new Error("No day is selected.");
      const device = await ensureDeviceKeyRegistration();
      const getHistoryKey = createHistoryKeyReader(device.userId);
      const now = Date.now();
      const load: Omit<Parameters<typeof refreshTimelineDay>[0], "held" | "serverHours"> = {
        day,
        fetchRange: (input) => trpcClient.groupTracking.historyRange.query(input, { signal }),
        groupId,
        listEpochs: (cursor) =>
          trpcClient.groupEpoch.listEpochKeyWraps.query(
            { cursor, deviceId: device.deviceId, groupId },
            { signal },
          ),
        now,
        signal,
        unwrapEpoch: (epoch) =>
          unwrapEpochKeyFromWraps({ device, epochId: epoch.epochId, getHistoryKey, wraps: epoch }),
        userIds,
        yieldToUi: () => new Promise((resolve) => setTimeout(resolve, 0)),
      };
      const previous =
        queryClient.getQueryData<Awaited<ReturnType<typeof refreshTimelineDay>>>(queryKey);
      if (previous) {
        const serverDays = await tryCatch(
          queryClient.fetchQuery({
            ...trpc.groupTracking.historyDays.queryOptions({ groupId }),
            staleTime: 0,
          }),
        );
        return refreshTimelineDay({
          ...load,
          held: previous.held,
          serverHours: serverDays.data?.devices ?? null,
        });
      }
      setPartial(null);
      return loadTimelineDay({
        ...load,
        onPersonReady: ({ devices, joinStart }) => {
          if (signal.aborted) return;
          setPartial((current) => ({
            devices: [
              ...(current?.loadKey === loadKey && current.now === now ? current.devices : []),
              ...devices,
            ],
            joinStart,
            loadKey,
            now,
          }));
        },
        onProgress: (value) => {
          if (!signal.aborted) setProgress({ loadKey, people: value });
        },
      });
    },
  });
  const sharing = useQuery({
    ...trpc.groupTracking.getLatest.queryOptions({ groupId }),
    enabled: day !== null && day.end > Date.now(),
    select: (latest) => latest.sharing,
    staleTime: 60_000,
  });
  const pausedDeviceIds = useMemo(
    () =>
      new Set(
        (sharing.data ?? []).filter((device) => device.paused).map((device) => device.deviceId),
      ),
    [sharing.data],
  );
  const { data, dataUpdatedAt } = query;
  const shownPartial = !data && partial?.loadKey === loadKey ? partial : null;
  const timeline = useMemo(() => {
    if (!day || windowStartTime === undefined) return null;
    const loaded = data
      ? { devices: data.devices, joinStart: data.joinStart, now: dataUpdatedAt }
      : shownPartial;
    if (!loaded) return null;
    return buildTimeline({
      day,
      devices: loaded.devices,
      joinStart: loaded.joinStart,
      now: loaded.now,
      pausedDeviceIds,
      senders,
      windowStart: windowStartTime,
    });
  }, [data, dataUpdatedAt, day, pausedDeviceIds, senders, shownPartial, windowStartTime]);
  return {
    progress: progress?.loadKey === loadKey ? progress.people : null,
    query,
    timeline,
  };
};
