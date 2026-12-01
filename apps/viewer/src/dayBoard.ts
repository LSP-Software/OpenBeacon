import { unwrapEpochKeyFromWraps } from "@openbeacon/client-core/epochKeys.ts";
import type { GroupPlace } from "@openbeacon/client-core/places.ts";
import {
  buildTimeline,
  pickPersonDevices,
  timelineDayStats,
} from "@openbeacon/client-core/timeline.ts";
import { pickTimelinePeople } from "@openbeacon/client-core/timelineBudget.ts";
import {
  buildTimelineDayPicker,
  timelineWindowStart,
} from "@openbeacon/client-core/timelineDays.ts";
import { loadTimelineDay } from "@openbeacon/client-core/timelineLoad.ts";
import type { TimelineDay, TimelineSegment } from "@openbeacon/client-core/timelineTypes.ts";
import { useQueries } from "@tanstack/react-query";
import { useMemo } from "react";
import { type BoardBlock, boardBlocks } from "./boardBlocks.ts";
import { keyMaterial } from "./groups.ts";
import { type DayEntry, dayEntries } from "./timelineDay.ts";
import { useViewer } from "./viewer.tsx";

const ROWS_RELOAD_MS = 60_000;

const withUpdatedAt = <Data>(results: { data: Data; dataUpdatedAt: number }[]) =>
  results.map((result) => ({ data: result.data, updatedAt: result.dataUpdatedAt }));

const dataOnly = <Data>(results: { data: Data }[]) => results.map((result) => result.data);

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
  isToday,
  pausedDeviceIds,
  places,
  reload,
  selectedUserId,
}: {
  day: TimelineDay;
  groups: readonly { id: string; members: readonly { userId: string }[] }[];
  isToday: boolean;
  pausedDeviceIds: ReadonlySet<string>;
  places: ReadonlyMap<string, readonly GroupPlace[] | undefined>;
  reload: boolean;
  selectedUserId: string | null;
}) => {
  const { api, keys, trpc } = useViewer();
  const daysQueries = useQueries({
    queries: groups.map((group) => ({
      ...trpc.groupTracking.historyDays.queryOptions({ groupId: group.id }),
      refetchInterval: ROWS_RELOAD_MS,
    })),
    combine: withUpdatedAt,
  });
  const daysData = useMemo(() => daysQueries.map((result) => result.data), [daysQueries]);
  const budgets = useMemo(
    () =>
      groups.map((group, index) => {
        const days = daysData[index];
        if (!days) return null;
        const memberIds = group.members.map((member) => member.userId);
        return pickTimelinePeople({
          chosen: null,
          day,
          devices: days.devices,
          memberIds,
          selectedUserId:
            selectedUserId !== null && memberIds.includes(selectedUserId) ? selectedUserId : null,
        });
      }),
    [day, daysData, groups, selectedUserId],
  );
  const timelines = useQueries({
    queries: groups.map((group, index) => {
      const days = daysData[index];
      const userIds = budgets[index]?.shown.toSorted() ?? [];
      const shares = days?.senders.map((sender) => [sender.userId, sender.historyShare]);
      return {
        enabled: (query: { state: { data: unknown } }) =>
          days !== undefined && userIds.length > 0 && (reload || query.state.data === undefined),
        queryKey: ["viewerDay", group.id, day.key, userIds, shares],
        refetchInterval: isToday && reload ? ROWS_RELOAD_MS : (false as const),
        staleTime: isToday ? ROWS_RELOAD_MS : Infinity,
        queryFn: async ({ signal }: { signal: AbortSignal }) => {
          const { device, getHistoryKey } = keyMaterial(keys);
          const loadedAt = Date.now();
          const loaded = await loadTimelineDay({
            day,
            fetchRange: (input) => api.groupTracking.historyRange.query(input, { signal }),
            groupId: group.id,
            listEpochs: (cursor) =>
              api.groupEpoch.listEpochKeyWraps.query(
                { cursor, deviceId: keys.deviceId, groupId: group.id },
                { signal },
              ),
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
    combine: dataOnly,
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

  const notShown = useMemo(() => {
    const dropped = new Set<string>();
    const kept = new Set<string>();
    for (const budget of budgets) {
      for (const person of budget?.people ?? []) {
        if (person.points === 0) continue;
        (budget?.shown.includes(person.userId) ? kept : dropped).add(person.userId);
      }
    }
    return new Set([...dropped].filter((userId) => !kept.has(userId)));
  }, [budgets]);

  const rows = useMemo(() => {
    const found = new Map<string, { pointCount: number; row: DayRow }>();
    groups.forEach((group, index) => {
      const loaded = timelines[index];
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

  return { day, firstDayStart, notShown, rows };
};

export type DayRows = ReturnType<typeof useDayRows>;
