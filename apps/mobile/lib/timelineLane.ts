import type { DriveRecord } from "@openbeacon/encryption";
import type { LoadedDrive } from "@openbeacon/client-core/driveLoad.ts";
import {
  type TimelineChapter,
  timelineChapters,
} from "@openbeacon/client-core/timelineChapters.ts";
import { timelinePauseDetail } from "@openbeacon/client-core/timeline.ts";
import type { TimelineDay, TimelineSegment } from "@openbeacon/client-core/timelineTypes.ts";

type ReadableDrive = LoadedDrive & { record: DriveRecord };

export type LaneChapter = TimelineChapter<ReadableDrive> & {
  emoji: string | null;
  title: string;
};

export type TimelineLane = {
  chapters: readonly LaneChapter[];
  color: string;
  deviceId: string;
  image: string | null;
  initials: string;
  isSelf: boolean;
  name: string;
  userId: string;
};

const HOUR = 60 * 60_000;

export const TIMELINE_SCALES = [
  { label: "12 hours", value: 12 * HOUR },
  { label: "6 hours", value: 6 * HOUR },
  { label: "3 hours", value: 3 * HOUR },
  { label: "1 hour", value: HOUR },
  { label: "15 min", value: HOUR / 4 },
] as const;

export const nearestTimelineScale = (span: number) =>
  TIMELINE_SCALES.reduce<number>(
    (best, { value }) =>
      Math.abs(Math.log(value / span)) < Math.abs(Math.log(best / span)) ? value : best,
    TIMELINE_SCALES[0].value,
  );

export const laneChapters = ({
  drives,
  places,
  ...day
}: {
  day: TimelineDay;
  drives: readonly LoadedDrive[];
  historyStart: number;
  places: ReadonlyArray<{ emoji: string; id: string; name: string }>;
  segments: readonly TimelineSegment[];
  stops: Parameters<typeof timelineChapters>[0]["stops"];
}): LaneChapter[] => {
  const placeOf = (placeId: string | null) => places.find((place) => place.id === placeId);
  return timelineChapters({
    ...day,
    drives: drives.filter((drive): drive is ReadableDrive => drive.record !== null),
  }).map((chapter) => {
    const destination = placeOf(chapter.toPlaceId);
    const trip = chapter.drive ? "Drive" : "Moving";
    const place = placeOf(chapter.placeId);
    return {
      ...chapter,
      emoji: place?.emoji ?? null,
      title: {
        flight: "Flight",
        moving: destination ? `${trip} to ${destination.name}` : trip,
        noLocation: "No location",
        notAvailable: "Not available",
        pause: "Sharing paused",
        stay: place?.name ?? "Stopped",
      }[chapter.kind],
    };
  });
};

export const formatChapterLength = (ms: number) => {
  const minutes = Math.max(Math.round(ms / 60_000), 1);
  if (minutes < 60) return `${minutes} min`;
  const rest = minutes % 60;
  return `${Math.floor(minutes / 60)} h${rest === 0 ? "" : ` ${rest} min`}`;
};

export const chapterStatus = (chapter: LaneChapter) =>
  chapter.kind === "flight"
    ? "Flying"
    : chapter.kind === "stay" && chapter.placeId
      ? `At ${chapter.title}`
      : chapter.title;

export const personStatus = ({
  chapter,
  flightRoute,
  formatClock,
  formatLength,
  from,
  name,
  pauseOngoing,
  speed,
  to,
}: {
  chapter: LaneChapter;
  flightRoute: string | null;
  formatClock: (time: number) => string;
  formatLength: (meters: number) => string;
  from: number;
  name: string;
  pauseOngoing: boolean;
  speed: string | null;
  to: number;
}) => {
  const span = `${formatClock(chapter.start)}–${formatClock(chapter.end)}`;
  const title = chapterStatus(chapter);
  if (chapter.kind === "pause") {
    const { end, start } = chapter;
    return {
      detail: timelinePauseDetail({
        clock: formatClock,
        from,
        name,
        segment: { end, start, ...(pauseOngoing ? { ongoing: true as const } : {}) },
        to,
      }),
      title,
    };
  }
  if (chapter.kind === "flight") {
    return { detail: flightRoute ? `${flightRoute}, ${span}` : span, title };
  }
  if (chapter.kind !== "moving") return { detail: span, title };
  return {
    detail: [
      speed ?? span,
      formatLength(chapter.distanceMeters),
      ...(chapter.drive?.record.passenger ? ["passenger"] : []),
    ].join(", "),
    title,
  };
};

export const everyoneStatus = (
  people: ReadonlyArray<{ chapter: LaneChapter | null; isSelf: boolean; name: string }>,
) => {
  const travelling = people.filter(
    ({ chapter }) => chapter?.kind === "moving" || chapter?.kind === "flight",
  );
  const [first] = travelling;
  if (!first?.chapter) return { detail: "Nobody is moving", title: "Everyone" };
  if (travelling.length > 1) {
    return {
      detail: travelling.map((person) => person.name).join(", "),
      title: `${travelling.length} people moving`,
    };
  }
  return {
    detail: chapterStatus(first.chapter),
    title: first.isSelf ? "You’re moving" : `${first.name} is moving`,
  };
};
