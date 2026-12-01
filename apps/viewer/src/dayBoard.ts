import type { GroupPlace } from "@openbeacon/client-core/places.ts";
import { buildTimeline, pickPersonDevices } from "@openbeacon/client-core/timeline.ts";
import { pickTimelinePeople } from "@openbeacon/client-core/timelineBudget.ts";
import { localDayOf, timelineWindowStart } from "@openbeacon/client-core/timelineDays.ts";
import { loadTimelineDay } from "@openbeacon/client-core/timelineLoad.ts";
import { unwrapEpochKeyFromWraps } from "@openbeacon/client-core/epochKeys.ts";
import { useQueries } from "@tanstack/react-query";
import { useMemo } from "react";
import { type BoardBlock, boardBlocks } from "./boardBlocks.ts";
import { keyMaterial } from "./groups.ts";
import { useViewer } from "./viewer.tsx";

const ROWS_RELOAD_MS = 60_000;

export const useDayRows = ({
  groups,
  now,
  pausedDeviceIds,
  places,
}: {
  groups: readonly { id: string; members: readonly { userId: string }[] }[];
  now: number;
  pausedDeviceIds: ReadonlySet<string>;
  places: readonly (readonly GroupPlace[] | undefined)[];
}) => {
  const { api, keys, trpc } = useViewer();
  const dayStart = localDayOf(now).start;
  const day = useMemo(() => localDayOf(dayStart), [dayStart]);
  const daysData = useQueries({
    queries: groups.map((group) => ({
      ...trpc.groupTracking.historyDays.queryOptions({ groupId: group.id }),
      refetchInterval: ROWS_RELOAD_MS,
    })),
    combine: (results) => results.map((result) => result.data),
  });
  const timelines = useQueries({
    queries: groups.map((group, index) => {
      const days = daysData[index];
      const userIds = days
        ? pickTimelinePeople({
            chosen: null,
            day,
            devices: days.devices,
            memberIds: group.members.map((member) => member.userId),
            selectedUserId: null,
          }).shown.toSorted()
        : [];
      return {
        enabled: days !== undefined && userIds.length > 0,
        queryKey: ["viewerDay", group.id, day.key, userIds],
        refetchInterval: ROWS_RELOAD_MS,
        staleTime: ROWS_RELOAD_MS,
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
    combine: (results) => results.map((result) => result.data),
  });

  return useMemo(() => {
    const rows = new Map<string, { blocks: BoardBlock[]; to: number }>();
    groups.forEach((group, index) => {
      const loaded = timelines[index];
      const days = daysData[index];
      if (!loaded || !days) return;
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
        if (rows.has(member.userId)) continue;
        const picked = pickPersonDevices(timeline.devices, member.userId);
        if (!picked) continue;
        rows.set(member.userId, {
          blocks: boardBlocks({
            day,
            historyStart: picked.selected.historyStart,
            places: places[index] ?? [],
            segments: picked.selected.segments,
          }),
          to: timeline.to,
        });
      }
    });
    return { day, rows };
  }, [day, daysData, groups, pausedDeviceIds, places, timelines]);
};
