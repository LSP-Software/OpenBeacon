import { metersBetween } from "./places.ts";
import { SAME_STOP_METERS } from "./timeline.ts";
import type { TimelineDay, TimelineSegment } from "./timelineTypes.ts";

const DRIVE_EDGE_MS = 3 * 60_000;

type TimedDrive = {
  record: { distance: number; end: { time: number }; start: { time: number } };
};

type Stop = {
  end: number;
  placeId: string | null;
  position: { latitude: number; longitude: number };
  start: number;
};

export type TimelineChapter<Drive = TimedDrive> = {
  distanceMeters: number;
  drive: Drive | null;
  end: number;
  kind: TimelineSegment["kind"] | "notAvailable";
  placeId: string | null;
  start: number;
  toPlaceId: string | null;
};

export const timelineChapters = <Drive extends TimedDrive>({
  day,
  drives,
  historyStart,
  segments,
  stops,
}: {
  day: TimelineDay;
  drives: readonly Drive[];
  historyStart: number;
  segments: readonly TimelineSegment[];
  stops: readonly Stop[];
}): TimelineChapter<Drive>[] => {
  type Draft = TimelineChapter<Drive> & { reach: number; stop: Stop | null };
  const blank = { distanceMeters: 0, drive: null, reach: 0, stop: null, toPlaceId: null };

  const drafts: Draft[] = [];
  for (const segment of segments) {
    const { end, kind, start } = segment;
    const middle = (start + end) / 2;
    const drive =
      kind === "moving"
        ? (drives.find(({ record }) => record.start.time <= middle && middle <= record.end.time) ??
          null)
        : kind === "stay"
          ? (drives.find(({ record }) => record.start.time <= start && end <= record.end.time) ??
            null)
          : null;
    const stop = drive
      ? null
      : (stops.find((item) => item.start <= start && end <= item.end) ?? null);
    const travels = kind === "moving" || kind === "flight";
    const meters = travels ? metersBetween(segment.from, segment.to) : 0;
    const reach =
      travels && stop
        ? Math.max(
            metersBetween(stop.position, segment.from),
            metersBetween(stop.position, segment.to),
          )
        : 0;
    const last = drafts.at(-1);
    if (
      last?.end === start &&
      last.drive === drive &&
      (drive || (last.kind === kind && last.stop === stop))
    ) {
      last.end = end;
      last.distanceMeters += meters;
      last.reach = Math.max(last.reach, reach);
      continue;
    }
    drafts.push({
      ...blank,
      distanceMeters: meters,
      drive,
      end,
      kind: drive ? "moving" : kind,
      placeId: kind === "stay" ? (stop?.placeId ?? null) : null,
      reach,
      start,
      stop,
    });
  }

  const chapters: Draft[] = [];
  for (const [index, draft] of drafts.entries()) {
    const before = chapters.at(-1);
    const after = drafts[index + 1];
    const joined = before?.end === draft.start;
    if (
      joined &&
      draft.kind === "stay" &&
      before.kind === "stay" &&
      draft.stop !== null &&
      before.stop === draft.stop
    ) {
      before.end = draft.end;
      continue;
    }
    if (draft.kind === "moving" && !draft.drive) {
      const wandered =
        joined &&
        draft.stop !== null &&
        draft.reach <= SAME_STOP_METERS &&
        before.kind === "stay" &&
        before.stop === draft.stop &&
        after?.kind === "stay" &&
        after.stop === draft.stop;
      const short = draft.end - draft.start < DRIVE_EDGE_MS;
      if (wandered || (short && joined && before.drive)) {
        before.end = draft.end;
        continue;
      }
      if (short && after?.drive && after.start === draft.end) {
        after.start = draft.start;
        continue;
      }
    }
    chapters.push(draft);
  }

  return [
    ...(historyStart > day.start
      ? [
          {
            distanceMeters: 0,
            drive: null,
            end: Math.min(historyStart, day.end),
            kind: "notAvailable" as const,
            placeId: null,
            start: day.start,
            toPlaceId: null,
          },
        ]
      : []),
    ...chapters.map(({ distanceMeters, drive, end, kind, placeId, start }, index) => {
      const next = chapters[index + 1];
      return {
        distanceMeters: drive ? drive.record.distance : distanceMeters,
        drive,
        end,
        kind,
        placeId,
        start,
        toPlaceId:
          kind === "moving" && next?.kind === "stay" && next.start === end ? next.placeId : null,
      };
    }),
  ];
};

export const timelineChapterAt = <
  Chapter extends { end: number; kind: TimelineChapter["kind"]; start: number },
>(
  chapters: readonly Chapter[],
  time: number,
) => {
  const index = chapters.findLastIndex((chapter) => chapter.start <= time && time <= chapter.end);
  const found = chapters[index] ?? null;
  const previous = chapters[index - 1];
  return found &&
    previous?.end === time &&
    time === found.start &&
    (found.kind === "noLocation" || found.kind === "pause")
    ? previous
    : found;
};

export const timelineStillSpans = ({
  chapters,
  from,
  to,
}: {
  chapters: readonly { end: number; kind: TimelineChapter["kind"]; start: number }[];
  from: number;
  to: number;
}) => {
  const travelling = chapters
    .filter(({ kind }) => kind === "moving" || kind === "flight")
    .sort((first, second) => first.start - second.start);
  const spans: Array<{ end: number; start: number }> = [];
  let edge = from;
  for (const { end, start } of travelling) {
    if (start > edge) spans.push({ end: Math.min(start, to), start: edge });
    edge = Math.max(edge, end);
    if (edge >= to) return spans;
  }
  if (to > edge) spans.push({ end: to, start: edge });
  return spans;
};

const STILL_PLAYS_FOR_MS = 1_400;
const STILL_SLOWS_OVER_MS = 90;

export const timelinePlayStep = ({
  elapsed,
  end,
  rate,
  stillSpans,
  time,
}: {
  elapsed: number;
  end: number;
  rate: number;
  stillSpans: readonly { end: number; start: number }[];
  time: number;
}) => {
  "worklet";
  for (const span of stillSpans) {
    if (time < span.start || time >= span.end) continue;
    const fast = Math.max(rate, (span.end - span.start) / STILL_PLAYS_FOR_MS);
    const speed = Math.max(rate, Math.min(fast, (span.end - time) / STILL_SLOWS_OVER_MS));
    return Math.min(time + elapsed * speed, span.end, end);
  }
  return Math.min(time + elapsed * rate, end);
};
