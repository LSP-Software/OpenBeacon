import { formatTimelineDate } from "@openbeacon/client-core/timelineClock.ts";
import type { DayClock } from "../dayClock.ts";
import { ChevronLeftIcon, ChevronRightIcon } from "./icons.tsx";

const DAY_MS = 24 * 60 * 60_000;

export const DayPicker = ({
  clock,
  firstDayStart,
  short,
}: {
  clock: DayClock;
  firstDayStart: number | null;
  short: boolean;
}) => {
  const { day } = clock;
  const label = clock.isToday
    ? "Today"
    : short
      ? formatTimelineDate(day.start)
      : new Date(day.start).toLocaleDateString(undefined, {
          day: "numeric",
          month: "long",
          weekday: "long",
        });
  const buttonClass =
    "flex size-9 flex-none items-center justify-center rounded-lg text-foreground disabled:text-tertiary-text";
  return (
    <>
      <button
        type="button"
        aria-label="Previous day"
        disabled={firstDayStart === null || day.start <= firstDayStart}
        onClick={() => clock.showDay(day.start - DAY_MS / 2)}
        className={buttonClass}
      >
        <ChevronLeftIcon />
      </button>
      <h1
        aria-live="polite"
        className={`text-center font-display font-semibold whitespace-nowrap ${
          short ? "min-w-[72px] text-[17px]" : "min-w-[60px] text-[17px]"
        }`}
      >
        {label}
      </h1>
      <button
        type="button"
        aria-label="Next day"
        disabled={clock.isToday}
        onClick={() => clock.showDay(day.end + DAY_MS / 2)}
        className={buttonClass}
      >
        <ChevronRightIcon />
      </button>
      {clock.live ? null : (
        <button
          type="button"
          onClick={clock.backToNow}
          className="mr-2 ml-1 font-semibold whitespace-nowrap text-primary-text underline underline-offset-3"
        >
          Back to now
        </button>
      )}
    </>
  );
};
