import type { GroupPlace } from "@openbeacon/client-core/places.ts";
import { timelineDayStats } from "@openbeacon/client-core/timeline.ts";
import { timelineLaneRuns } from "@openbeacon/client-core/timelineMap.ts";
import type { TimelineDay, TimelineSegment } from "@openbeacon/client-core/timelineTypes.ts";

export type BoardBlock = {
  end: number;
  kind: TimelineSegment["kind"] | "notAvailable";
  place: { emoji: string; name: string } | null;
  start: number;
};

export const boardBlocks = ({
  day,
  historyStart,
  places,
  segments,
}: {
  day: TimelineDay;
  historyStart: number;
  places: readonly Pick<GroupPlace, "emoji" | "geometry" | "id" | "name">[];
  segments: readonly TimelineSegment[];
}): BoardBlock[] => {
  const blocks: BoardBlock[] =
    historyStart > day.start
      ? [
          {
            end: Math.min(historyStart, day.end),
            kind: "notAvailable",
            place: null,
            start: day.start,
          },
        ]
      : [];
  for (const run of timelineLaneRuns(segments)) {
    if (run.kind !== "stay") blocks.push({ ...run, place: null });
  }
  for (const stop of timelineDayStats({ places, segments }).stops) {
    const place = places.find((item) => item.id === stop.placeId);
    blocks.push({
      end: stop.end,
      kind: "stay",
      place: place ? { emoji: place.emoji, name: place.name } : null,
      start: stop.start,
    });
  }
  return blocks.sort((first, second) => first.start - second.start);
};
