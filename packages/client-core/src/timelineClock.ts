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
