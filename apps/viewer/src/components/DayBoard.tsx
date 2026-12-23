import { describeBattery } from "@openbeacon/client-core/battery.ts";
import { timelineStopJump } from "@openbeacon/client-core/timeline.ts";
import {
  formatTimelineClock,
  formatTimelineDayEnd,
  formatTimelineHourTick,
  formatTimelineTick,
  localeUses24HourClock,
  timelineWindowTicks,
} from "@openbeacon/client-core/timelineClock.ts";
import { useCallback, useRef, useState } from "react";
import type { BoardBlock } from "../boardBlocks.ts";
import { BOARD_SCALES, useBoardWindow } from "../boardWindow.ts";
import type { DayRows } from "../dayBoard.ts";
import { type DayClock, hourTicks, PLAYBACK_SPEEDS, STEP_MS } from "../dayClock.ts";
import type { MapData } from "../mapData.ts";
import { Avatar } from "./Avatar.tsx";
import { BoardOverview } from "./BoardOverview.tsx";
import {
  ChevronDownIcon,
  ChevronUpIcon,
  FastForwardIcon,
  PauseIcon,
  PlayIcon,
  RewindIcon,
  SkipBackIcon,
  SkipForwardIcon,
} from "./icons.tsx";

const KEY_SWATCH = "relative h-4 w-[18px] flex-none";
const TICK_WIDTH = 48;
const WHEEL_STEP = 40;

let measureContext: CanvasRenderingContext2D | null = null;

const labelWidth = (text: string) => {
  measureContext ??= document.createElement("canvas").getContext("2d");
  if (!measureContext) return text.length * 8;
  measureContext.font = "600 13px 'Figtree Variable'";
  return measureContext.measureText(text).width;
};

const hatch =
  "repeating-linear-gradient(45deg, var(--color-tertiary-text) 0 2px, transparent 2px 6px)";

const flightDashes = {
  backgroundImage: "repeating-linear-gradient(90deg, var(--color-card) 0 3px, transparent 3px 5px)",
  backgroundPosition: "0 50%",
  backgroundRepeat: "no-repeat",
  backgroundSize: "100% 2px",
};

const hourLabel = (hour: number, uses24HourClock: boolean) =>
  uses24HourClock ? `${String(hour).padStart(2, "0")}:00` : formatTimelineHourTick(hour, false);

const Block = ({
  block,
  color,
  trackWidth,
  window,
}: {
  block: BoardBlock;
  color: string;
  trackWidth: number;
  window: { end: number; start: number };
}) => {
  const length = window.end - window.start;
  const start = Math.max(block.start, window.start);
  const shown = (Math.min(block.end, window.end) - start) / length;
  const left = `${((start - window.start) / length) * 100}%`;
  const width = `${shown * 100}%`;
  const pixels = shown * trackWidth;
  if (block.kind === "moving") {
    return (
      <i className="absolute inset-y-0 rounded" style={{ left, width, backgroundColor: color }} />
    );
  }
  if (block.kind === "flight") {
    return (
      <i
        className="absolute inset-y-0 rounded opacity-70"
        style={{ left, width, backgroundColor: color, ...flightDashes }}
      />
    );
  }
  if (block.kind === "pause") {
    return (
      <i
        className="absolute inset-y-0 rounded border-[1.5px] border-dashed border-secondary-text"
        style={{ left, width }}
      />
    );
  }
  if (block.kind === "noLocation") {
    return (
      <i
        className="absolute inset-y-0 opacity-60"
        style={{ left, width, backgroundImage: hatch }}
      />
    );
  }
  if (block.kind === "notAvailable") {
    return (
      <i className="absolute inset-y-0 bg-tertiary-text opacity-[0.22]" style={{ left, width }} />
    );
  }
  const full = block.place ? `${block.place.emoji} ${block.place.name}` : null;
  const text = full
    ? labelWidth(full) + 16 <= pixels
      ? full
      : pixels >= 24
        ? (block.place?.emoji ?? null)
        : null
    : null;
  return (
    <i
      data-stop-start={start === block.start ? start : undefined}
      title={block.place?.name}
      className="absolute inset-y-0 overflow-hidden rounded px-2 text-[13px] leading-[26px] font-semibold whitespace-nowrap not-italic text-foreground"
      style={{
        left,
        width,
        backgroundColor: `color-mix(in srgb, ${color} 32%, var(--color-card))`,
        paddingInline: text === full ? undefined : 0,
        textAlign: text === full ? undefined : "center",
      }}
    >
      {text}
    </i>
  );
};

export const DayBoard = ({
  board,
  clock,
  data,
  folded,
  onFold,
  onHeight,
  onPlay,
  onSelect,
  phone,
  selectedUserId,
  stops,
  time,
}: {
  board: DayRows;
  clock: DayClock;
  data: MapData;
  folded: boolean;
  onFold: (folded: boolean) => void;
  onHeight: (height: number) => void;
  onPlay: () => void;
  onSelect: (userId: string) => void;
  phone: boolean;
  selectedUserId: string | null;
  stops: readonly { start: number }[];
  time: number;
}) => {
  const uses24HourClock = localeUses24HourClock();
  const { day } = clock;
  const clockLabel =
    time >= day.end
      ? formatTimelineDayEnd(day.end, uses24HourClock)
      : formatTimelineClock(time, uses24HourClock);
  const trackRef = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const sliderRef = useRef<HTMLDivElement>(null);
  const view = useBoardWindow({ day, live: clock.live, playing: clock.playing, time });
  const { window } = view;
  const dragRef = useRef<{ moved: boolean; x: number } | null>(null);
  const [trackWidth, setTrackWidth] = useState(0);
  const [hover, setHover] = useState<{ fraction: number; y: number } | null>(null);
  const onHeightRef = useRef(onHeight);
  onHeightRef.current = onHeight;
  const plateRef = useCallback((plate: HTMLElement | null) => {
    if (!plate) return;
    const observer = new ResizeObserver(() => {
      onHeightRef.current(plate.offsetHeight + 16);
      setTrackWidth(trackRef.current?.clientWidth ?? 0);
    });
    observer.observe(plate);
    return () => observer.disconnect();
  }, []);

  const previousStop = timelineStopJump({ direction: "previous", stops, time });
  const nextStop = timelineStopJump({ direction: "next", stops, time });
  const nextSpeed =
    PLAYBACK_SPEEDS[(PLAYBACK_SPEEDS.indexOf(clock.speed) + 1) % PLAYBACK_SPEEDS.length] ?? 60;

  const timeAtX = (clientX: number) => {
    const rect = surfaceRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return null;
    const fraction = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    return window.start + fraction * (window.end - window.start);
  };

  const wheelRef = useRef<(event: WheelEvent) => void>(() => {});
  const wheeledRef = useRef(0);
  wheelRef.current = (event) => {
    if (event.ctrlKey) {
      event.preventDefault();
      wheeledRef.current += event.deltaY;
      if (Math.abs(wheeledRef.current) < WHEEL_STEP) return;
      view.zoomBy(wheeledRef.current < 0 ? 1 : -1, timeAtX(event.clientX) ?? undefined);
      wheeledRef.current = 0;
      return;
    }
    if (!view.zoomed || Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return;
    event.preventDefault();
    view.panTo(window.start + (event.deltaX / trackWidth) * (window.end - window.start));
  };
  const tracksRef = useCallback((tracks: HTMLElement | null) => {
    if (!tracks) return;
    const onWheel = (event: WheelEvent) => wheelRef.current(event);
    tracks.addEventListener("wheel", onWheel, { passive: false });
    return () => tracks.removeEventListener("wheel", onWheel);
  }, []);

  const goTo = (at: number) => {
    clock.place(at);
    view.show(at);
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.target instanceof HTMLSelectElement) return;
    const step = event.shiftKey ? STEP_MS : 60_000;
    const actions: Record<string, () => void> = {
      ArrowLeft: () => goTo(time - step),
      ArrowRight: () => goTo(time + step),
      ",": () => previousStop !== null && goTo(previousStop),
      ".": () => nextStop !== null && goTo(nextStop),
      "+": () => view.zoomBy(1),
      "=": () => view.zoomBy(1),
      "-": () => view.zoomBy(-1),
      " ": onPlay,
      Home: () => goTo(day.start),
      End: clock.backToNow,
    };
    const action = actions[event.key];
    if (!action) return;
    event.preventDefault();
    action();
  };

  const onKeyUp = (event: React.KeyboardEvent) => {
    if (event.key === " ") event.preventDefault();
  };

  const onPointerDown = (event: React.PointerEvent) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    sliderRef.current?.focus({ preventScroll: true });
    dragRef.current = { moved: false, x: event.clientX };
    const stopStart =
      event.target instanceof HTMLElement ? event.target.dataset["stopStart"] : undefined;
    const at = stopStart === undefined ? timeAtX(event.clientX) : Number(stopStart);
    if (at !== null) clock.place(at);
  };

  const onPointerMove = (event: React.PointerEvent) => {
    const at = timeAtX(event.clientX);
    const drag = dragRef.current;
    if (drag) {
      if (!drag.moved && Math.abs(event.clientX - drag.x) < 4) return;
      drag.moved = true;
      if (at !== null) clock.place(at);
      return;
    }
    const surface = surfaceRef.current?.getBoundingClientRect();
    const row = event.currentTarget.getBoundingClientRect();
    if (at === null || !surface || event.pointerType !== "mouse") return;
    setHover({
      fraction: (at - window.start) / (window.end - window.start),
      y: row.top - surface.top,
    });
  };

  const endDrag = () => {
    dragRef.current = null;
  };

  if (folded) {
    return (
      <section
        ref={plateRef}
        aria-label="Day board"
        className="absolute bottom-3 left-3 flex items-center gap-2 rounded-xl bg-card py-1 pr-1 pl-4 shadow-lift wide:bottom-4 wide:left-4"
      >
        <time className="font-display text-xl font-semibold tabular-nums">{clockLabel}</time>
        <button
          type="button"
          aria-label="Show the day board"
          onClick={() => onFold(false)}
          className="flex size-9 items-center justify-center rounded-lg text-secondary-text"
        >
          <ChevronUpIcon />
        </button>
      </section>
    );
  }

  const at = (time - window.start) / (window.end - window.start);
  const inView = at >= 0 && at <= 1;
  const ticks = view.zoomed
    ? timelineWindowTicks({ day, labelWidth: TICK_WIDTH, trackWidth, window }).map((tick) => ({
        fraction: (tick - window.start) / (window.end - window.start),
        key: tick,
        label: formatTimelineTick(tick, uses24HourClock),
        place: "-translate-x-1/2",
      }))
    : hourTicks(day).map(({ fraction, hour }) => ({
        fraction,
        key: hour,
        label: hourLabel(hour, uses24HourClock),
        place: hour === 0 ? "" : hour === 24 ? "-translate-x-full" : "-translate-x-1/2",
      }));
  const minutes = Math.round((Math.min(time, day.end) - day.start) / 60_000);
  const notAvailable = [...board.rows.values()].some((row) =>
    row.blocks.some((block) => block.kind === "notAvailable"),
  );
  const flights = [...board.rows.values()].some((row) =>
    row.blocks.some((block) => block.kind === "flight"),
  );
  const scaleMenu = (
    <span className="relative flex-none text-foreground">
      <select
        aria-label="Time shown"
        value={view.scale}
        onChange={(event) => view.zoomTo(Number(event.target.value))}
        className="h-8 cursor-pointer appearance-none rounded-lg border border-border bg-card pr-7 pl-2.5 font-display text-base font-semibold wide:text-sm"
      >
        {BOARD_SCALES.map(({ label, value }) => (
          <option key={label} value={value}>
            {label}
          </option>
        ))}
      </select>
      <span className="pointer-events-none absolute inset-y-0 right-2 flex items-center text-secondary-text">
        <ChevronDownIcon size={14} />
      </span>
    </span>
  );
  const iconButton = "flex size-9 flex-none items-center justify-center rounded-lg text-foreground";
  const key = (
    <>
      <li className="flex items-center gap-1.5">
        <i className={`${KEY_SWATCH} bg-foreground`} />
        Moving
      </li>
      {flights ? (
        <li className="flex items-center gap-1.5">
          <i className={`${KEY_SWATCH} bg-foreground opacity-70`} style={flightDashes} />
          Flight
        </li>
      ) : null}
      <li className="flex items-center gap-1.5">
        <i
          className={`${KEY_SWATCH} bg-[color-mix(in_srgb,var(--color-foreground)_32%,var(--color-card))]`}
        />
        Stopped
      </li>
      <li className="flex items-center gap-1.5">
        <i className={`${KEY_SWATCH} border-[1.5px] border-dashed border-secondary-text`} />
        Paused
      </li>
      <li className="flex items-center gap-1.5">
        <i className={`${KEY_SWATCH} opacity-60`} style={{ backgroundImage: hatch }} />
        No location
      </li>
      {notAvailable ? (
        <li className="flex items-center gap-1.5">
          <i className={`${KEY_SWATCH} bg-tertiary-text opacity-[0.22]`} />
          Not available
        </li>
      ) : null}
    </>
  );

  return (
    <section
      ref={plateRef}
      aria-label="Day board"
      onKeyDown={onKeyDown}
      onKeyUp={onKeyUp}
      className="absolute right-3 bottom-3 left-3 rounded-xl bg-card shadow-lift [--end:12px] [--lead:52px] wide:right-4 wide:bottom-4 wide:left-4 wide:[--end:16px] wide:[--lead:232px]"
    >
      <div className="flex h-14 items-center pr-1 pl-2">
        <div className="flex items-center wide:w-[calc(var(--lead)-8px)]">
          <button
            type="button"
            aria-label="Previous stop"
            disabled={previousStop === null}
            onClick={() => previousStop !== null && goTo(previousStop)}
            className={`${iconButton} disabled:text-tertiary-text`}
          >
            <SkipBackIcon />
          </button>
          {phone ? null : (
            <button
              type="button"
              aria-label="Back 15 minutes"
              onClick={() => goTo(time - STEP_MS)}
              className={iconButton}
            >
              <RewindIcon />
            </button>
          )}
          <button
            type="button"
            aria-label={clock.playing ? "Pause" : "Play"}
            onClick={onPlay}
            className="mx-0.5 flex size-10 flex-none items-center justify-center rounded-full bg-foreground text-card"
          >
            {clock.playing ? <PauseIcon /> : <PlayIcon />}
          </button>
          {phone ? null : (
            <button
              type="button"
              aria-label="Forward 15 minutes"
              onClick={() => goTo(time + STEP_MS)}
              className={iconButton}
            >
              <FastForwardIcon />
            </button>
          )}
          <button
            type="button"
            aria-label="Next stop"
            disabled={nextStop === null}
            onClick={() => nextStop !== null && goTo(nextStop)}
            className={`${iconButton} disabled:text-tertiary-text`}
          >
            <SkipForwardIcon />
          </button>
        </div>
        <time className="ml-3 font-display text-2xl font-semibold tabular-nums wide:ml-0">
          {clockLabel}
        </time>
        <button
          type="button"
          aria-label={`Playback speed, ${clock.speed} times`}
          title={`Change to ${nextSpeed}×`}
          onClick={() => clock.setSpeed(nextSpeed)}
          className="ml-3 h-8 flex-none rounded-lg border border-border px-2.5 font-display text-sm font-semibold tabular-nums"
        >
          {clock.speed}×
        </button>
        {phone ? null : <span className="ml-2">{scaleMenu}</span>}
        <ul className="ml-4 hidden flex-1 items-center justify-end gap-4 text-[13px] text-secondary-text min-[1160px]:flex">
          {key}
        </ul>
        <button
          type="button"
          aria-label="Fold the day board"
          onClick={() => onFold(true)}
          className="ml-auto flex size-9 flex-none items-center justify-center rounded-lg text-secondary-text min-[1160px]:ml-3"
        >
          <ChevronDownIcon />
        </button>
      </div>
      {view.zoomed ? (
        <BoardOverview
          day={day}
          rows={data.rows.map(({ color, userId }) => ({
            blocks: board.rows.get(userId)?.blocks ?? [],
            color,
            userId,
          }))}
          time={time}
          view={view}
        />
      ) : null}
      <div ref={tracksRef} className="relative">
        <ul className="max-h-[calc(44px*6)] overflow-y-auto">
          {data.rows.map((person, index) => {
            const row = board.rows.get(person.userId);
            const pin = data.pins.find((item) => item.userId === person.userId);
            const battery =
              clock.live && pin?.battery
                ? describeBattery({
                    batteryLevel: pin.battery.level,
                    charging: pin.battery.charging,
                  })
                : null;
            const selected = person.userId === selectedUserId;
            const failed = !row && board.failed.has(person.userId);
            const cantRead =
              clock.live &&
              !row &&
              !failed &&
              data.people.cantRead.some(
                (item) => item.userId === person.userId && item.reason === "groupKey",
              );
            return (
              <li key={person.userId} className="flex h-11 items-center border-t border-border">
                <button
                  type="button"
                  aria-pressed={selected}
                  aria-label={
                    failed
                      ? `${person.name}, couldn’t load this day`
                      : cantRead
                        ? `${person.name}, can’t read their location`
                        : person.name
                  }
                  onClick={() => onSelect(person.userId)}
                  className={`flex h-full w-(--lead) flex-none items-center gap-3 pr-2.5 pl-3 text-left wide:pr-4 wide:pl-4 ${
                    selected ? "bg-container" : ""
                  }`}
                >
                  <Avatar
                    color={person.color}
                    image={person.image}
                    name={person.memberName}
                    ring={2}
                    ringColors={person.ringColors}
                    size={28}
                  />
                  <span className="hidden min-w-0 flex-1 truncate font-display text-[15px] font-semibold wide:block">
                    {person.name}
                  </span>
                  {battery?.label ? (
                    <span
                      className={`hidden tabular-nums wide:block ${
                        battery.low ? "text-destructive-text" : "text-secondary-text"
                      }`}
                    >
                      {battery.label}
                    </span>
                  ) : null}
                </button>
                <div
                  ref={index === 0 ? trackRef : undefined}
                  onPointerDown={onPointerDown}
                  onPointerMove={onPointerMove}
                  onPointerUp={endDrag}
                  onPointerCancel={endDrag}
                  onPointerLeave={() => setHover(null)}
                  className="relative mr-(--end) h-[26px] flex-1 cursor-pointer touch-none"
                >
                  {row?.blocks
                    .filter((block) => block.end > window.start && block.start < window.end)
                    .map((block) => (
                      <Block
                        key={`${block.kind}:${block.start}`}
                        block={block}
                        color={person.color}
                        trackWidth={trackWidth}
                        window={window}
                      />
                    ))}
                  {failed ? (
                    <span className="text-[13px] leading-[26px] text-tertiary-text">
                      Couldn’t load this day
                    </span>
                  ) : null}
                  {cantRead ? (
                    <span className="text-[13px] leading-[26px] text-destructive-text">
                      Can’t read their location
                    </span>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
        <div className="pt-1 pr-(--end) pb-2.5 pl-(--lead) text-xs text-tertiary-text tabular-nums">
          <div className="relative h-4">
            {ticks.map(({ fraction, key: tick, label, place }) => (
              <span
                key={tick}
                className={`absolute top-0 whitespace-nowrap ${place}`}
                style={{ left: `${fraction * 100}%` }}
              >
                {label}
              </span>
            ))}
          </div>
        </div>
        <div
          ref={surfaceRef}
          className="pointer-events-none absolute top-0 right-(--end) bottom-[34px] left-(--lead)"
        >
          {inView ? (
            <span
              aria-hidden="true"
              className="absolute inset-y-0 -ml-px w-0.5 bg-foreground"
              style={{ left: `${at * 100}%` }}
            />
          ) : null}
          <div
            ref={sliderRef}
            role="slider"
            tabIndex={0}
            aria-label="Time of day"
            aria-valuemin={0}
            aria-valuemax={(day.end - day.start) / 60_000}
            aria-valuenow={minutes}
            aria-valuetext={clockLabel}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            className={`absolute -top-[18px] -ml-4 flex size-8 cursor-grab touch-none items-center justify-center rounded-full outline-offset-0 focus-visible:outline-2 focus-visible:outline-action ${
              inView ? "pointer-events-auto" : "opacity-0"
            }`}
            style={{ left: `${Math.min(1, Math.max(0, at)) * 100}%` }}
          >
            <span className="size-4 rounded-full border-2 border-card bg-foreground" />
          </div>
          {hover ? (
            <span
              aria-hidden="true"
              className="absolute -translate-x-1/2 -translate-y-full rounded-md bg-foreground px-1.5 py-0.5 text-xs font-semibold text-card tabular-nums"
              style={{ left: `${hover.fraction * 100}%`, top: hover.y - 2 }}
            >
              {formatTimelineClock(
                window.start + hover.fraction * (window.end - window.start),
                uses24HourClock,
              )}
            </span>
          ) : null}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 pb-2.5 text-xs text-secondary-text min-[1160px]:hidden wide:gap-x-4 wide:pl-(--lead) wide:text-[13px]">
        <ul className="contents">{key}</ul>
        {phone ? <span className="ml-auto">{scaleMenu}</span> : null}
      </div>
    </section>
  );
};
