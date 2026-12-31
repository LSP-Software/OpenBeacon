import type { PlaceGeometryV1 } from "@openbeacon/encryption";
import { senderHistoryStart } from "./historyShare.ts";
import { wrapLongitude } from "./liveMapPinGlide.ts";
import { metersBetween } from "./places.ts";
import type {
  TimelineDay,
  TimelineDeviceData,
  TimelinePoint,
  TimelinePosition,
  TimelineSegment,
  TimelineSender,
} from "./timelineTypes.ts";

export const SAME_STOP_METERS = 100;
export const NO_LOCATION_AFTER_MS = 10 * 60_000;
const LONGEST_SAME_SPOT_GAP_MS = 60 * 60_000;
const LONGEST_FLIGHT_MS = 20 * 60 * 60_000;

const positionOf = ({ accuracy, latitude, longitude, speed }: TimelinePoint): TimelinePosition => ({
  accuracy,
  latitude,
  longitude,
  speed,
});

const deviceSegments = (unsorted: readonly TimelinePoint[]) => {
  const points = [...unsorted].sort((a, b) => a.time - b.time);
  const segments: TimelineSegment[] = [];
  points.forEach((point, index) => {
    const next = points[index + 1];
    const coveredUntil = Math.max(
      point.time,
      Math.min(point.stayUntil ?? point.time, next?.time ?? Infinity),
    );
    if (coveredUntil > point.time) {
      segments.push({
        kind: "stay",
        start: point.time,
        end: coveredUntil,
        position: positionOf(point),
      });
    }
    if (!next || next.time <= coveredUntil) return;
    const gap = {
      start: coveredUntil,
      end: next.time,
      from: positionOf(point),
      to: positionOf(next),
    };
    if (next.revisionPrefix !== point.revisionPrefix) {
      segments.push({ kind: "pause", ...gap });
    } else if (next.flight && next.time - coveredUntil <= LONGEST_FLIGHT_MS) {
      segments.push({ kind: "flight", ...gap });
    } else if (next.time - coveredUntil > NO_LOCATION_AFTER_MS) {
      segments.push(
        next.time - coveredUntil <= LONGEST_SAME_SPOT_GAP_MS &&
          metersBetween(point, next) <= SAME_STOP_METERS
          ? { kind: "stay", start: gap.start, end: gap.end, position: gap.from }
          : { kind: "noLocation", start: gap.start, end: gap.end, lastSeen: gap.from },
      );
    } else {
      segments.push({ kind: "moving", ...gap });
    }
  });
  return segments;
};

const interpolate = (
  segment: { start: number; end: number; from: TimelinePosition; to: TimelinePosition },
  time: number,
): TimelinePosition => {
  const fraction = (time - segment.start) / (segment.end - segment.start);
  const { from, to } = segment;
  const between = (start: number | null, end: number | null) =>
    start === null || end === null ? null : start + (end - start) * fraction;
  return {
    accuracy: between(from.accuracy, to.accuracy),
    latitude: from.latitude + (to.latitude - from.latitude) * fraction,
    longitude: wrapLongitude(
      from.longitude + wrapLongitude(to.longitude - from.longitude) * fraction,
    ),
    speed: between(from.speed, to.speed) ?? from.speed ?? to.speed,
  };
};

const clipSegments = (
  segments: readonly TimelineSegment[],
  from: number,
  to: number,
  lastSeen: TimelinePosition | null,
  pausedNow: boolean,
) => {
  const clipped: TimelineSegment[] = [];
  for (const segment of segments) {
    const start = Math.max(segment.start, from);
    const end = Math.min(segment.end, to);
    if (end <= start) continue;
    clipped.push(
      segment.kind === "moving" || segment.kind === "flight"
        ? {
            ...segment,
            start,
            end,
            from: interpolate(segment, start),
            to: interpolate(segment, end),
          }
        : { ...segment, start, end },
    );
  }
  const first = clipped[0];
  const last = clipped.at(-1);
  const tail = (start: number): TimelineSegment => {
    if (!lastSeen) return { kind: "noLocation", start, end: to, lastSeen };
    if (pausedNow) {
      return { kind: "pause", start, end: to, from: lastSeen, to: lastSeen, ongoing: true };
    }
    if (!last || to - start > NO_LOCATION_AFTER_MS) {
      return { kind: "noLocation", start, end: to, lastSeen };
    }
    return last.kind === "stay"
      ? { kind: "stay", start, end: to, position: lastSeen }
      : {
          kind: last.kind === "flight" ? "flight" : "moving",
          start,
          end: to,
          from: { ...lastSeen, speed: null },
          to: { ...lastSeen, speed: null },
        };
  };
  if (!first || !last) return from < to ? [tail(from)] : [];
  return [
    ...(first.start - from > NO_LOCATION_AFTER_MS
      ? [{ kind: "noLocation" as const, start: from, end: first.start, lastSeen: null }]
      : []),
    ...clipped,
    ...(last.end < to ? [tail(last.end)] : []),
  ];
};

export const buildTimeline = ({
  day,
  devices,
  joinStart,
  now,
  pausedDeviceIds = new Set(),
  senders = [],
  windowStart,
}: {
  day: TimelineDay;
  devices: readonly TimelineDeviceData[];
  joinStart: number | null;
  now: number;
  pausedDeviceIds?: ReadonlySet<string>;
  senders?: readonly TimelineSender[];
  windowStart: number;
}) => {
  const historyStart = Math.max(windowStart, joinStart ?? windowStart);
  const from = Math.max(day.start, historyStart);
  const to = Math.min(day.end, now);
  return {
    day,
    from,
    historyStart,
    to,
    devices: devices.map(({ deviceId, points, undecryptable, userId }) => {
      const personStart = Math.max(historyStart, senderHistoryStart(senders, userId) ?? 0);
      const personFrom = Math.max(from, personStart);
      const latest = points.reduce<TimelinePoint | null>(
        (found, point) => (point.time <= to && (!found || point.time > found.time) ? point : found),
        null,
      );
      return {
        deviceId,
        historyStart: personStart,
        pointCount: points.filter((point) => point.time >= day.start && point.time < day.end)
          .length,
        segments:
          personFrom < to
            ? clipSegments(
                deviceSegments(points),
                personFrom,
                to,
                latest ? positionOf(latest) : null,
                day.end > now && pausedDeviceIds.has(deviceId),
              )
            : [],
        undecryptable,
        userId,
      };
    }),
  };
};

export const timelinePauseDetail = ({
  clock,
  from,
  name,
  segment,
  to,
}: {
  clock: (time: number) => string;
  from: number;
  name: string;
  segment: { end: number; ongoing?: true; start: number };
  to: number;
}) => {
  const fromBefore = segment.start <= from;
  const toAfter = segment.end >= to;
  if (fromBefore && toAfter) return `${name} paused`;
  if (segment.ongoing) return `${name} paused some time after ${clock(segment.start)}`;
  if (fromBefore) return `${name} paused until ${clock(segment.end)}`;
  if (toAfter) return `${name} paused from ${clock(segment.start)}`;
  return `${name} paused from ${clock(segment.start)} to ${clock(segment.end)}`;
};

export const timelinePlayStart = ({
  from,
  located,
  scrubbed,
  time,
  to,
  today,
}: {
  from: number;
  located: readonly { start: number }[];
  scrubbed: boolean;
  time: number;
  to: number;
  today: boolean;
}) => {
  if (time >= to) return from;
  if (!today || scrubbed || located.length === 0) return time;
  return Math.max(from, Math.min(to, ...located.map((segment) => segment.start)));
};

export const timelineStopJump = ({
  direction,
  stops,
  time,
}: {
  direction: "next" | "previous";
  stops: readonly { start: number }[];
  time: number;
}) => {
  const arrivals = stops.map((stop) => stop.start).sort((first, second) => first - second);
  const target =
    direction === "next"
      ? arrivals.find((arrival) => arrival > time)
      : arrivals.findLast((arrival) => arrival < time);
  return target ?? null;
};

export const pickPersonDevices = <
  Device extends { deviceId: string; pointCount: number; userId: string },
>(
  devices: readonly Device[],
  userId: string,
) => {
  const [selected, ...others] = devices
    .filter((device) => device.userId === userId)
    .sort((a, b) => b.pointCount - a.pointCount || a.deviceId.localeCompare(b.deviceId));
  return selected ? { others, selected } : null;
};

export const timelineSegmentAt = (segments: readonly TimelineSegment[], time: number) => {
  let low = 0;
  let high = segments.length - 1;
  let index = -1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if ((segments[middle]?.start ?? Infinity) <= time) {
      index = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  const found = segments[index];
  if (!found || time > found.end) return null;
  const previous = segments[index - 1];
  return (found.kind === "noLocation" || found.kind === "pause") &&
    time === found.start &&
    previous?.end === time &&
    (previous.kind === "moving" || previous.kind === "stay" || previous.kind === "flight")
    ? previous
    : found;
};

export const timelineFlightAround = (segments: readonly TimelineSegment[], time: number) => {
  const index = segments.findIndex(
    (segment) => segment.kind === "flight" && segment.start <= time && time <= segment.end,
  );
  if (index === -1) return null;
  const joined = (earlier: TimelineSegment | undefined, later: TimelineSegment | undefined) =>
    earlier?.kind === "flight" && later?.kind === "flight" && earlier.end === later.start;
  let first = index;
  while (joined(segments[first - 1], segments[first])) first -= 1;
  let last = index;
  while (joined(segments[last], segments[last + 1])) last += 1;
  const start = segments[first];
  const end = segments[last];
  if (start?.kind !== "flight" || end?.kind !== "flight") return null;
  return { end: end.end, from: start.from, start: start.start, to: end.to };
};

export const timelinePositionAt = (
  segments: readonly TimelineSegment[],
  time: number,
):
  | { position: TimelinePosition; state: "flight" | "moving" | "pause" | "stay" }
  | { position: TimelinePosition | null; state: "noLocation" } => {
  const segment = timelineSegmentAt(segments, time);
  if (!segment) return { position: null, state: "noLocation" };
  switch (segment.kind) {
    case "moving":
      return { position: interpolate(segment, time), state: "moving" };
    case "flight":
      return { position: interpolate(segment, time), state: "flight" };
    case "stay":
      return { position: segment.position, state: "stay" };
    case "pause":
      return { position: segment.from, state: "pause" };
    case "noLocation":
      return { position: segment.lastSeen, state: "noLocation" };
  }
};

export const timelineDayStats = ({
  places,
  segments,
}: {
  places: ReadonlyArray<{ geometry: PlaceGeometryV1 | null; id: string }>;
  segments: readonly TimelineSegment[];
}) => {
  let distanceMeters = 0;
  let movingMs = 0;
  let joinsLastStop = false;
  const stops: Array<{
    end: number;
    placeId: string | null;
    position: TimelinePosition;
    start: number;
  }> = [];
  for (const segment of segments) {
    if (segment.kind === "moving" || segment.kind === "flight") {
      distanceMeters += metersBetween(segment.from, segment.to);
      movingMs += segment.end - segment.start;
      continue;
    }
    if (segment.kind !== "stay") {
      joinsLastStop = false;
      continue;
    }
    const lastStop = stops.at(-1);
    if (
      joinsLastStop &&
      lastStop &&
      metersBetween(lastStop.position, segment.position) <= SAME_STOP_METERS
    ) {
      lastStop.end = segment.end;
      continue;
    }
    joinsLastStop = true;
    let placeId: string | null = null;
    let nearest = Infinity;
    for (const { geometry, id } of places) {
      if (!geometry) continue;
      const meters = metersBetween(geometry, segment.position);
      if (meters <= geometry.radiusMeters && meters < nearest) {
        nearest = meters;
        placeId = id;
      }
    }
    stops.push({ end: segment.end, placeId, position: segment.position, start: segment.start });
  }
  return { distanceMeters, movingMs, stops };
};
