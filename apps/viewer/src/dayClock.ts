import { localDayOf } from "@openbeacon/client-core/timelineDays.ts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

export const PLAYBACK_SPEEDS = [60, 300, 900] as const;
export const STEP_MS = 15 * 60_000;

export const hourTicks = (day: { end: number; start: number }) => {
  const date = new Date(day.start);
  return [0, 6, 12, 18, 24].map((hour) => {
    const at =
      hour === 24
        ? day.end
        : new Date(date.getFullYear(), date.getMonth(), date.getDate(), hour).getTime();
    return {
      fraction: Math.min(1, Math.max(0, (at - day.start) / (day.end - day.start))),
      hour,
    };
  });
};

export const useDayClock = (now: number) => {
  const [dayStart, setDayStart] = useState<number | null>(null);
  const [time, setTime] = useState<number | "start" | null>(null);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<(typeof PLAYBACK_SPEEDS)[number]>(60);
  const todayStart = localDayOf(now).start;
  const shownStart = dayStart !== null && dayStart < todayStart ? dayStart : todayStart;
  const day = useMemo(() => localDayOf(shownStart), [shownStart]);
  const isToday = shownStart === todayStart;
  const live = isToday && time === null;

  const backToNow = useCallback(() => {
    setDayStart(null);
    setTime(null);
    setPlaying(false);
  }, []);

  const place = useCallback(
    (value: number) => {
      setPlaying(false);
      const current = Date.now();
      if (isToday && value >= current) {
        backToNow();
        return;
      }
      setDayStart(day.start);
      setTime(Math.min(Math.max(value, day.start), isToday ? current : day.end));
    },
    [backToNow, day, isToday],
  );

  const showDay = useCallback(
    (start: number) => {
      if (start >= todayStart) {
        backToNow();
        return;
      }
      setDayStart(localDayOf(start).start);
      setTime("start");
      setPlaying(false);
    },
    [backToNow, todayStart],
  );

  const showTime = useCallback(
    (value: number) => {
      setPlaying(false);
      if (value >= Date.now()) {
        backToNow();
        return;
      }
      setDayStart(localDayOf(value).start);
      setTime(value);
    },
    [backToNow],
  );

  const timeRef = useRef<number | "start" | null>(time);
  timeRef.current = time;
  useEffect(() => {
    if (!playing) return;
    let previous = performance.now();
    let frame = 0;
    const step = (at: number) => {
      const current = timeRef.current;
      if (typeof current === "number") {
        const next = current + (at - previous) * speed;
        const end = isToday ? Date.now() : day.end;
        if (next >= end) {
          if (isToday) backToNow();
          else {
            setTime(day.end);
            setPlaying(false);
          }
          return;
        }
        timeRef.current = next;
        setTime(next);
      }
      previous = at;
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [backToNow, day.end, isToday, playing, speed]);

  return {
    backToNow,
    day,
    isToday,
    live,
    place,
    play: (start: number) => {
      setDayStart(day.start);
      setTime(start);
      setPlaying(true);
    },
    playing,
    scrubbed: typeof time === "number",
    setPlaying,
    setSpeed,
    showDay,
    showTime,
    speed,
    time,
  };
};

export type DayClock = ReturnType<typeof useDayClock>;
