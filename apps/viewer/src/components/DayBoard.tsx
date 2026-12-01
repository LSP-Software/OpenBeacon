import { describeBattery } from "@openbeacon/client-core/battery.ts";
import {
  formatTimelineClock,
  formatTimelineHourTick,
  localeUses24HourClock,
} from "@openbeacon/client-core/timelineClock.ts";
import { useCallback, useRef, useState } from "react";
import type { BoardBlock } from "../boardBlocks.ts";
import type { MapData } from "../mapData.ts";
import { Avatar } from "./Avatar.tsx";
import { ChevronDownIcon, ChevronUpIcon } from "./icons.tsx";

const DAY_HOURS = [0, 6, 12, 18, 24];
const KEY_SWATCH = "relative h-4 w-[18px] flex-none";

let measureContext: CanvasRenderingContext2D | null = null;

const labelWidth = (text: string) => {
  measureContext ??= document.createElement("canvas").getContext("2d");
  if (!measureContext) return text.length * 8;
  measureContext.font = "600 13px 'Figtree Variable'";
  return measureContext.measureText(text).width;
};

const hatch =
  "repeating-linear-gradient(45deg, var(--color-tertiary-text) 0 2px, transparent 2px 6px)";

const hourLabel = (hour: number, uses24HourClock: boolean) =>
  uses24HourClock ? `${String(hour).padStart(2, "0")}:00` : formatTimelineHourTick(hour, false);

const Block = ({
  block,
  color,
  day,
  trackWidth,
}: {
  block: BoardBlock;
  color: string;
  day: { end: number; start: number };
  trackWidth: number;
}) => {
  const length = day.end - day.start;
  const left = `${((block.start - day.start) / length) * 100}%`;
  const width = `${((block.end - block.start) / length) * 100}%`;
  const pixels = ((block.end - block.start) / length) * trackWidth;
  if (block.kind === "moving") {
    return (
      <i className="absolute inset-y-0 rounded" style={{ left, width, backgroundColor: color }} />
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
  data,
  folded,
  now,
  onFold,
  onHeight,
  onSelect,
  selectedUserId,
}: {
  board: {
    day: { end: number; key: string; start: number };
    rows: ReadonlyMap<string, { blocks: BoardBlock[] }>;
  };
  data: MapData;
  folded: boolean;
  now: number;
  onFold: (folded: boolean) => void;
  onHeight: (height: number) => void;
  onSelect: (userId: string) => void;
  selectedUserId: string | null;
}) => {
  const uses24HourClock = localeUses24HourClock();
  const clock = formatTimelineClock(now, uses24HourClock);
  const trackRef = useRef<HTMLDivElement>(null);
  const [trackWidth, setTrackWidth] = useState(0);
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

  if (folded) {
    return (
      <section
        ref={plateRef}
        aria-label="Day board"
        className="absolute bottom-3 left-3 flex items-center gap-2 rounded-xl bg-card py-1 pr-1 pl-4 shadow-lift wide:bottom-4 wide:left-4"
      >
        <time className="font-display text-xl font-semibold tabular-nums">{clock}</time>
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

  const { day } = board;
  const at = Math.min(1, Math.max(0, (now - day.start) / (day.end - day.start)));
  const notAvailable = [...board.rows.values()].some((row) =>
    row.blocks.some((block) => block.kind === "notAvailable"),
  );
  const key = (
    <ul className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-secondary-text wide:ml-auto wide:gap-4 wide:text-[13px]">
      <li className="flex items-center gap-1.5">
        <i className={`${KEY_SWATCH} bg-foreground`} />
        Moving
      </li>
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
    </ul>
  );

  return (
    <section
      ref={plateRef}
      aria-label="Day board"
      className="absolute right-3 bottom-3 left-3 rounded-xl bg-card shadow-lift [--end:12px] [--lead:52px] wide:right-4 wide:bottom-4 wide:left-4 wide:[--end:16px] wide:[--lead:232px]"
    >
      <div className="flex h-14 items-center pr-1 pl-3 wide:pl-2">
        <time className="font-display text-2xl font-semibold tabular-nums wide:pl-2">{clock}</time>
        <div className="ml-4 hidden flex-1 wide:flex">{key}</div>
        <button
          type="button"
          aria-label="Fold the day board"
          onClick={() => onFold(true)}
          className="ml-auto flex size-9 flex-none items-center justify-center rounded-lg text-secondary-text wide:ml-3"
        >
          <ChevronDownIcon />
        </button>
      </div>
      <div className="relative">
        <ul className="max-h-[calc(44px*6)] overflow-y-auto">
          {data.rows.map((person, index) => {
            const row = board.rows.get(person.userId);
            const pin = data.pins.find((item) => item.userId === person.userId);
            const battery = pin?.battery
              ? describeBattery({ batteryLevel: pin.battery.level, charging: pin.battery.charging })
              : null;
            const selected = person.userId === selectedUserId;
            return (
              <li key={person.userId} className="flex h-11 items-center border-t border-border">
                <button
                  type="button"
                  aria-pressed={selected}
                  aria-label={person.name}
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
                  className="relative mr-(--end) h-[26px] flex-1"
                >
                  {row?.blocks.map((block) => (
                    <Block
                      key={`${block.kind}:${block.start}`}
                      block={block}
                      color={person.color}
                      day={day}
                      trackWidth={trackWidth}
                    />
                  ))}
                </div>
              </li>
            );
          })}
        </ul>
        <div className="flex justify-between pt-1 pr-(--end) pb-2.5 pl-(--lead) text-xs text-tertiary-text tabular-nums">
          {DAY_HOURS.map((hour) => (
            <span key={hour}>{hourLabel(hour, uses24HourClock)}</span>
          ))}
        </div>
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-0 right-(--end) bottom-[34px] left-(--lead)"
        >
          <span
            className="absolute inset-y-0 -ml-px w-0.5 bg-foreground"
            style={{ left: `${at * 100}%` }}
          >
            <span className="absolute -top-2 -left-[7px] size-4 rounded-full border-2 border-card bg-foreground" />
          </span>
        </div>
      </div>
      <div className="px-3 pb-2.5 wide:hidden">{key}</div>
    </section>
  );
};
