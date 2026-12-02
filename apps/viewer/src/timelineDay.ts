import { flightRouteLabel } from "@openbeacon/client-core/airports.ts";
import { metersBetween } from "@openbeacon/client-core/places.ts";
import { timelinePositionAt } from "@openbeacon/client-core/timeline.ts";
import type { TimelinePosition, TimelineSegment } from "@openbeacon/client-core/timelineTypes.ts";

type Stop = { end: number; placeId: string | null; start: number };

export type DayEntry = {
  distanceMeters: number;
  end: number;
  kind: "flight" | "moving" | "noLocation" | "pause" | "stop";
  placeId: string | null;
  route: string | null;
  start: number;
};

export const dayEntries = ({
  segments,
  stops,
}: {
  segments: readonly TimelineSegment[];
  stops: readonly Stop[];
}): DayEntry[] => {
  const others: DayEntry[] = [];
  const flightEnds = new Map<DayEntry, { from: TimelinePosition; to: TimelinePosition }>();
  for (const segment of segments) {
    if (segment.kind === "stay") continue;
    if (stops.some((stop) => segment.start >= stop.start && segment.end <= stop.end)) continue;
    const distanceMeters =
      segment.kind === "moving" || segment.kind === "flight"
        ? metersBetween(segment.from, segment.to)
        : 0;
    const last = others.at(-1);
    if (last && last.kind === segment.kind && last.end === segment.start) {
      last.end = segment.end;
      last.distanceMeters += distanceMeters;
      const ends = flightEnds.get(last);
      if (ends && segment.kind === "flight") ends.to = segment.to;
      continue;
    }
    const entry: DayEntry = {
      distanceMeters,
      end: segment.end,
      kind: segment.kind,
      placeId: null,
      route: null,
      start: segment.start,
    };
    if (segment.kind === "flight") flightEnds.set(entry, { from: segment.from, to: segment.to });
    others.push(entry);
  }
  for (const [entry, { from, to }] of flightEnds) entry.route = flightRouteLabel(from, to);
  return [
    ...stops.map(({ end, placeId, start }) => ({
      distanceMeters: 0,
      end,
      kind: "stop" as const,
      placeId,
      route: null,
      start,
    })),
    ...others,
  ].sort((first, second) => first.start - second.start);
};

export const entryAt = (entries: readonly DayEntry[], time: number) =>
  entries.findLast((entry) => entry.start <= time && time <= entry.end) ?? null;

export const personAt = ({
  placeName,
  segments,
  stops,
  time,
}: {
  placeName: (placeId: string | null) => string | null;
  segments: readonly TimelineSegment[];
  stops: readonly Stop[];
  time: number;
}): {
  position: TimelinePosition | null;
  state: "flight" | "moving" | "noLocation" | "pause" | "stay";
  status: string;
} => {
  const at = timelinePositionAt(segments, time);
  if (at.state === "noLocation") {
    const before = segments.findLast(
      (segment) => segment.end <= time && segment.kind !== "noLocation",
    );
    return {
      position: !before
        ? null
        : before.kind === "stay"
          ? before.position
          : before.kind === "noLocation"
            ? null
            : before.to,
      state: "noLocation",
      status: "No location",
    };
  }
  if (at.state === "moving") return { ...at, status: "Moving" };
  if (at.state === "flight") return { ...at, status: "Flying" };
  if (at.state === "pause") return { ...at, status: "Sharing paused" };
  const stop = stops.find((item) => item.start <= time && time <= item.end);
  const name = stop ? placeName(stop.placeId) : null;
  return { ...at, status: name ? `At ${name}` : "Stopped" };
};

export const peopleAt = ({
  rows,
  time,
  userIds,
}: {
  rows: ReadonlyMap<
    string,
    {
      places: readonly { id: string; name: string }[];
      segments: readonly TimelineSegment[];
      stops: readonly Stop[];
    }
  >;
  time: number;
  userIds: readonly string[];
}) =>
  userIds.flatMap((userId) => {
    const row = rows.get(userId);
    if (!row) return [];
    const at = personAt({
      placeName: (placeId) => row.places.find((place) => place.id === placeId)?.name ?? null,
      segments: row.segments,
      stops: row.stops,
      time,
    });
    return at.position ? [{ ...at, position: at.position, userId }] : [];
  });

export const firstLocatedStart = (segments: readonly TimelineSegment[]) =>
  segments.find((segment) => segment.kind !== "noLocation")?.start ?? null;

export const formatEntryDuration = (ms: number) => {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `${hours} hr` : `${hours} hr ${rest} min`;
};
