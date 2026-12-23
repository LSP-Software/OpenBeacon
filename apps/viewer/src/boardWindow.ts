import { TIMELINE_SCALES } from "@openbeacon/client-core/timelineClock.ts";
import { useState } from "react";

type Span = { end: number; start: number };

const WHOLE_DAY = Number.POSITIVE_INFINITY;

export const BOARD_SCALES = [{ label: "Whole day", value: WHOLE_DAY }, ...TIMELINE_SCALES];

const contains = (span: Span, time: number) => time >= span.start && time <= span.end;

export const boardWindow = ({ day, scale, start }: { day: Span; scale: number; start: number }) => {
  const length = Math.min(scale, day.end - day.start);
  const from = Math.min(Math.max(start, day.start), day.end - length);
  return { end: from + length, start: from };
};

export const startShowing = ({
  playing,
  time,
  window,
}: {
  playing: boolean;
  time: number;
  window: Span;
}) => {
  const length = window.end - window.start;
  const lastShown = playing ? window.start + length * 0.75 : window.end;
  if (contains({ end: lastShown, start: window.start }, time)) return window.start;
  return time - length * (playing ? 0.75 : 0.5);
};

export const useBoardWindow = ({
  day,
  live,
  playing,
  time,
}: {
  day: Span;
  live: boolean;
  playing: boolean;
  time: number;
}) => {
  const [view, setView] = useState({ scale: WHOLE_DAY, start: day.start });
  const [seen, setSeen] = useState({ day, live, playing, time });
  const window = boardWindow({ day, ...view });

  const show = (at: number) =>
    setView({ ...view, start: startShowing({ playing, time: at, window }) });

  if (seen.day !== day || seen.live !== live || seen.playing !== playing || seen.time !== time) {
    setSeen({ day, live, playing, time });
    const jumped = seen.day !== day || seen.live !== live || (playing && !seen.playing);
    if (jumped || contains(window, seen.time)) show(time);
  }

  const zoomTo = (scale: number, pointedAt?: number) => {
    const anchor = pointedAt ?? (contains(window, time) ? time : (window.start + window.end) / 2);
    const fraction = (anchor - window.start) / (window.end - window.start);
    const next = boardWindow({ day, scale, start: anchor });
    setView({ scale, start: anchor - fraction * (next.end - next.start) });
  };

  return {
    panTo: (start: number) =>
      setView({ ...view, start: boardWindow({ ...view, day, start }).start }),
    scale: view.scale,
    show,
    window,
    zoomBy: (steps: number, pointedAt?: number) => {
      const index = BOARD_SCALES.findIndex(({ value }) => value === view.scale);
      const next = BOARD_SCALES[index + steps];
      if (next) zoomTo(next.value, pointedAt);
    },
    zoomed: view.scale < day.end - day.start,
    zoomTo,
  };
};

export type BoardWindow = ReturnType<typeof useBoardWindow>;
