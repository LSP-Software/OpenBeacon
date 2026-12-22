export const createTimelineClockFormat = (uses24HourClock: boolean) => {
  const format = new Intl.DateTimeFormat(undefined, {
    hour: uses24HourClock ? "2-digit" : "numeric",
    hourCycle: uses24HourClock ? "h23" : "h12",
    minute: "2-digit",
  });
  return (time: number) => format.format(time);
};

export const formatTimelineClock = (time: number, uses24HourClock: boolean) =>
  createTimelineClockFormat(uses24HourClock)(time);

export const formatTimelineDayEnd = (dayEnd: number, uses24HourClock: boolean) =>
  uses24HourClock ? "24:00" : formatTimelineClock(dayEnd, false);

export const formatTimelineHourTick = (hour: number, uses24HourClock: boolean) =>
  uses24HourClock
    ? String(hour).padStart(2, "0")
    : new Date(2026, 0, 1, hour % 24).toLocaleTimeString(undefined, {
        hour: "numeric",
        hourCycle: "h12",
      });

export const timelineHourTicks = ({
  labelWidth,
  trackWidth,
}: {
  labelWidth: number;
  trackWidth: number;
}) => (trackWidth / 4 >= labelWidth ? [0, 6, 12, 18, 24] : [0, 12, 24]);

export const localeUses24HourClock = () => {
  const { hourCycle } = new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions();
  return hourCycle === "h23" || hourCycle === "h24";
};

export const formatTimelineDate = (time: number) =>
  new Date(time).toLocaleDateString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
  });

export const TIMELINE_ZOOMS = [1, 2, 4, 8, 24] as const;

export type TimelineWindow = { end: number; start: number };

export const timelineWindow = ({
  current,
  day,
  time,
  zoom,
}: {
  current: TimelineWindow | null;
  day: TimelineWindow;
  time: number;
  zoom: number;
}): TimelineWindow => {
  const span = Math.round((day.end - day.start) / zoom);
  const edge = span / 20;
  if (
    current &&
    current.end - current.start === span &&
    current.start >= day.start &&
    current.end <= day.end &&
    (current.start === day.start || time >= current.start + edge) &&
    (current.end === day.end || time <= current.end - edge)
  ) {
    return current;
  }
  const start = Math.min(Math.max(Math.round(time - span / 2), day.start), day.end - span);
  return { end: start + span, start };
};

const ZOOMED_TICK_MINUTES = [10, 15, 30, 60, 120, 180, 360];

export const timelineWindowTicks = ({
  day,
  labelWidth,
  trackWidth,
  window,
}: {
  day: TimelineWindow;
  labelWidth: number;
  trackWidth: number;
  window: TimelineWindow;
}) => {
  const span = window.end - window.start;
  const step =
    ZOOMED_TICK_MINUTES.find(
      (minutes) => ((minutes * 60_000) / span) * trackWidth >= labelWidth * 1.25,
    ) ?? 360;
  const ticks: number[] = [];
  for (let at = day.start; at <= day.end; at += 5 * 60_000) {
    const date = new Date(at);
    if ((date.getHours() * 60 + date.getMinutes()) % step !== 0) continue;
    const x = ((at - window.start) / span) * trackWidth;
    if (x < labelWidth / 2 || x > trackWidth - labelWidth / 2) continue;
    const previous = ticks.at(-1);
    if (previous !== undefined && ((at - previous) / span) * trackWidth < labelWidth) continue;
    ticks.push(at);
  }
  return ticks;
};
