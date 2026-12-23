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

export const formatTimelineTick = (time: number, uses24HourClock: boolean) => {
  const date = new Date(time);
  if (uses24HourClock) return formatTimelineClock(time, true);
  return date.getMinutes() === 0
    ? formatTimelineHourTick(date.getHours(), false)
    : `${date.getHours() % 12 || 12}:${String(date.getMinutes()).padStart(2, "0")}`;
};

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

const HOUR = 60 * 60_000;

export const TIMELINE_SCALES = [
  { label: "12 hours", value: 12 * HOUR },
  { label: "6 hours", value: 6 * HOUR },
  { label: "3 hours", value: 3 * HOUR },
  { label: "1 hour", value: HOUR },
  { label: "15 min", value: HOUR / 4 },
] as const;

const TICK_MINUTES = [5, 10, 15, 30, 60, 120, 180, 360];

export const timelineWindowTicks = ({
  day,
  labelWidth,
  trackWidth,
  window,
}: {
  day: { end: number; start: number };
  labelWidth: number;
  trackWidth: number;
  window: { end: number; start: number };
}) => {
  const span = window.end - window.start;
  const step =
    TICK_MINUTES.find((minutes) => ((minutes * 60_000) / span) * trackWidth >= labelWidth * 1.25) ??
    360;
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
