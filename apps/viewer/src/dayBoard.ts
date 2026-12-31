import { unwrapEpochKeyFromWraps } from "@openbeacon/client-core/epochKeys.ts";
import type { GroupPlace } from "@openbeacon/client-core/places.ts";
import {
  buildTimeline,
  pickPersonDevices,
  timelineDayStats,
} from "@openbeacon/client-core/timeline.ts";
import {
  buildTimelineDayPicker,
  timelineWindowStart,
} from "@openbeacon/client-core/timelineDays.ts";
import { refreshTimelineDay, timelineRepairWaiting } from "@openbeacon/client-core/timelineLoad.ts";
import type { TimelineDay, TimelineSegment } from "@openbeacon/client-core/timelineTypes.ts";
import { useQueries, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { type BoardBlock, boardBlocks } from "./boardBlocks.ts";
import { keyMaterial } from "./groups.ts";
import { type DayEntry, dayEntries } from "./timelineDay.ts";
import { useViewer } from "./viewer.tsx";

const ROWS_RELOAD_MS = 60_000;
const LATE_UPLOADS_MS = 15 * 60_000;

const withUpdatedAt = <Data>(results: { data: Data; dataUpdatedAt: number; isError: boolean }[]) =>
  results.map((result) => ({
    data: result.data,
    failed: result.isError && result.data === undefined,
    isError: result.isError,
    updatedAt: result.dataUpdatedAt,
  }));

type LoadedDay = Awaited<ReturnType<typeof refreshTimelineDay>> & { loadedAt: number };
type DayQuery = { state: { data: LoadedDay | undefined; status: string } };

const mayStillChange = (day: TimelineDay, { held, loadedAt }: LoadedDay) =>
  loadedAt < day.end + LATE_UPLOADS_MS || timelineRepairWaiting({ day, held, loadedAt });

export type DayRow = {
  blocks: BoardBlock[];
  entries: DayEntry[];
  historyStart: number;
  places: readonly GroupPlace[];
  segments: readonly TimelineSegment[];
  stops: ReturnType<typeof timelineDayStats>["stops"];
};

export const useDayRows = ({
  day,
  groups,
  pausedDeviceIds,
  places,
  reload,
}: {
  day: TimelineDay;
  groups: readonly { id: string; members: readonly { userId: string }[] }[];
  pausedDeviceIds: ReadonlySet<string>;
  places: ReadonlyMap<string, readonly GroupPlace[] | undefined>;
  reload: boolean;
}) => {
  const { api, keys, trpc } = useViewer();
  const queryClient = useQueryClient();
  const daysQueries = useQueries({
    queries: groups.map((group) => ({
      ...trpc.groupTracking.historyDays.queryOptions({ groupId: group.id }),
      refetchInterval: ROWS_RELOAD_MS,
    })),
    combine: withUpdatedAt,
  });
  const daysData = useMemo(() => daysQueries.map((result) => result.data), [daysQueries]);
  const timelines = useQueries({
    queries: groups.map((group, index) => {
      const days = daysData[index];
      const daysState = daysQueries[index];
      const userIds = group.members.map((member) => member.userId).toSorted();
      const shares = days?.senders.map((sender) => [sender.userId, sender.historyShare]);
      return {
        enabled: (query: { state: { data: unknown } }) =>
          days !== undefined && userIds.length > 0 && (reload || query.state.data === undefined),
        queryKey: ["viewerDay", group.id, day.key, userIds, shares],
        refetchInterval: ({ state }: DayQuery) =>
          (state.data ? reload && mayStillChange(day, state.data) : state.status === "error")
            ? ROWS_RELOAD_MS
            : false,
        staleTime: ({ state }: DayQuery) =>
          state.data && !mayStillChange(day, state.data) ? Infinity : ROWS_RELOAD_MS,
        queryFn: async ({ queryKey, signal }: { queryKey: unknown[]; signal: AbortSignal }) => {
          const { device, getHistoryKey } = keyMaterial(keys);
          const previous = queryClient.getQueryData<LoadedDay>(queryKey);
          const counts =
            daysState?.data &&
            !daysState.isError &&
            previous &&
            daysState.updatedAt >= previous.loadedAt
              ? daysState.data.devices
              : null;
          const loadedAt = Date.now();
          const loaded = await refreshTimelineDay({
            day,
            fetchRange: (input) => api.groupTracking.historyRange.query(input, { signal }),
            groupId: group.id,
            held: previous?.held,
            listEpochs: (cursor) =>
              api.groupEpoch.listEpochKeyWraps.query(
                { cursor, deviceId: keys.deviceId, groupId: group.id },
                { signal },
              ),
            now: loadedAt,
            serverHours: counts,
            signal,
            unwrapEpoch: (epoch) =>
              unwrapEpochKeyFromWraps({
                device,
                epochId: epoch.epochId,
                getHistoryKey,
                wraps: epoch,
              }),
            userIds,
            yieldToUi: () => new Promise((resolve) => setTimeout(resolve, 0)),
          });
          return { ...loaded, loadedAt };
        },
      };
    }),
    combine: withUpdatedAt,
  });

  const firstDayStart = useMemo(() => {
    const starts = groups.flatMap((_, index) => {
      const { data, updatedAt } = daysQueries[index] ?? {};
      if (!data) return [];
      return buildTimelineDayPicker({
        devices: data.devices,
        now: updatedAt ?? Date.now(),
        windowStart: timelineWindowStart(data),
      })
        .filter((item) => item.selectable)
        .map((item) => item.start);
    });
    return starts.length > 0 ? Math.min(...starts) : null;
  }, [daysQueries, groups]);

  const rows = useMemo(() => {
    const found = new Map<string, { pointCount: number; row: DayRow }>();
    groups.forEach((group, index) => {
      const loaded = timelines[index]?.data;
      const days = daysData[index];
      if (!loaded || !days) return;
      const groupPlaces = places.get(group.id) ?? [];
      const timeline = buildTimeline({
        day,
        devices: loaded.devices,
        joinStart: loaded.joinStart,
        now: loaded.loadedAt,
        pausedDeviceIds,
        senders: days.senders,
        windowStart: timelineWindowStart(days).getTime(),
      });
      for (const member of group.members) {
        const picked = pickPersonDevices(timeline.devices, member.userId);
        if (!picked) continue;
        const { historyStart, pointCount, segments } = picked.selected;
        const current = found.get(member.userId);
        if (current) {
          const shownFrom = Math.max(historyStart, day.start);
          const currentShownFrom = Math.max(current.row.historyStart, day.start);
          if (
            currentShownFrom < shownFrom ||
            (currentShownFrom === shownFrom && current.pointCount >= pointCount)
          )
            continue;
        }
        const stats = timelineDayStats({ places: groupPlaces, segments });
        found.set(member.userId, {
          pointCount,
          row: {
            blocks: boardBlocks({ day, historyStart, places: groupPlaces, segments }),
            entries: dayEntries({ segments, stops: stats.stops }),
            historyStart,
            places: groupPlaces,
            segments,
            stops: stats.stops,
          },
        });
      }
    });
    return new Map([...found].map(([userId, { row }]) => [userId, row]));
  }, [day, daysData, groups, pausedDeviceIds, places, timelines]);

  const failed = useMemo(
    () =>
      new Set(
        groups.flatMap((group, index) =>
          daysQueries[index]?.failed || timelines[index]?.failed
            ? group.members.flatMap((member) => (rows.has(member.userId) ? [] : [member.userId]))
            : [],
        ),
      ),
    [daysQueries, groups, rows, timelines],
  );

  return { day, failed, firstDayStart, rows };
};

export type DayRows = ReturnType<typeof useDayRows>;
