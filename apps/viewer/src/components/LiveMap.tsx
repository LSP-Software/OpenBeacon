import type { LiveMapMarker } from "@openbeacon/client-core/buildLiveMapMarkers.ts";
import type { CrashIncident } from "@openbeacon/client-core/crashAlertInbox.ts";
import {
  type LiveMapPinGlide,
  liveMapPinGlidePosition,
} from "@openbeacon/client-core/liveMapPinGlide.ts";
import { locationStaleAt } from "@openbeacon/client-core/locationStaleAt.ts";
import { mayBeOutOfBattery } from "@openbeacon/client-core/mayBeOutOfBattery.ts";
import { metersBetween } from "@openbeacon/client-core/places.ts";
import { getProtomapsMapStyle } from "@openbeacon/client-core/protomaps-style.ts";
import {
  formatTimelineClock,
  localeUses24HourClock,
} from "@openbeacon/client-core/timelineClock.ts";
import { formatDistance, liveSpeedLabel, movingSpeedLabel } from "@openbeacon/client-core/units.ts";
import { describeBattery } from "@openbeacon/client-core/battery.ts";
import { Link, useLocation } from "@tanstack/react-router";
import {
  LngLatBounds,
  Map as MapLibreMap,
  setWorkerUrl,
  type StyleSpecification,
} from "maplibre-gl";
import maplibreWorkerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { DayRow, DayRows } from "../dayBoard.ts";
import { useEscape } from "../escape.ts";
import type { MapData } from "../mapData.ts";
import { fitPadding } from "../mapFit.ts";
import { registerPmtilesProtocol, useSignedPmtilesKey } from "../mapSource.ts";
import { pinGlide, placePinLabels, pinStatus } from "../pinLabels.ts";
import { resolveUnits, updateSettings, useSettings } from "../settings.ts";
import { entryAt, formatEntryDuration, peopleAt } from "../timelineDay.ts";
import { useResolvedTheme } from "../viewer.tsx";
import { Avatar } from "./Avatar.tsx";
import { CrashBlock } from "./CrashAlerts.tsx";
import {
  CloseIcon,
  FitIcon,
  LayersIcon,
  MessageIcon,
  MinusIcon,
  PlusIcon,
  TriangleAlertIcon,
} from "./icons.tsx";
import { RouteLayer } from "./RouteLayer.tsx";

setWorkerUrl(maplibreWorkerUrl);

const PIN_SIZE = 44;
const LABEL_HEIGHT = 44;
const LABEL_GAP = 6;
const POPOVER_WIDTH = 232;
const POPOVER_HEIGHT = 200;
const PAST_POPOVER_MAX = 420;
const TOP_PLATES = 72;
const CRASH_SPOT_SIZE = 36;
const FIT_MAX_ZOOM = 15;

const blankStyle = (background: string): StyleSpecification => ({
  version: 8,
  sources: {},
  layers: [{ id: "background", type: "background", paint: { "background-color": background } }],
});

let measureContext: CanvasRenderingContext2D | null = null;

const textWidth = (text: string, font: string) => {
  measureContext ??= document.createElement("canvas").getContext("2d");
  if (!measureContext) return text.length * 8;
  measureContext.font = font;
  return measureContext.measureText(text).width;
};

const displayName = (pin: LiveMapMarker) => (pin.isSelf ? "You" : pin.name);

const isLive = (glide: LiveMapPinGlide | undefined, now: number) =>
  glide !== undefined && glide.durationMs > 0 && now < glide.startedAtMs + glide.durationMs;

const reducedMotionQuery = "(prefers-reduced-motion: reduce)";

const subscribeToReducedMotion = (listener: () => void) => {
  const media = matchMedia(reducedMotionQuery);
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
};

const useGlides = (pins: readonly LiveMapMarker[]) => {
  const glidesRef = useRef<ReadonlyMap<string, LiveMapPinGlide>>(new Map());
  const reduceMotion = useSyncExternalStore(
    subscribeToReducedMotion,
    () => matchMedia(reducedMotionQuery).matches,
  );
  return useMemo(() => {
    const now = Date.now();
    glidesRef.current = new Map(
      pins.map((pin) => [
        pin.deviceId,
        pinGlide({ now, pin, previous: glidesRef.current.get(pin.deviceId), reduceMotion }),
      ]),
    );
    return glidesRef.current;
  }, [pins, reduceMotion]);
};

const useMapFrame = (map: MapLibreMap | null, glides: ReadonlyMap<string, LiveMapPinGlide>) => {
  const [frame, setFrame] = useState(0);
  useEffect(() => {
    if (!map) return;
    const redraw = () => setFrame((value) => value + 1);
    map.on("move", redraw);
    map.on("resize", redraw);
    return () => {
      map.off("move", redraw);
      map.off("resize", redraw);
    };
  }, [map]);
  useEffect(() => {
    let handle = 0;
    const step = () => {
      const now = Date.now();
      const moving = [...glides.values()].some(
        (glide) => glide.durationMs > 0 && now < glide.startedAtMs + glide.durationMs,
      );
      setFrame((value) => value + 1);
      if (moving) handle = requestAnimationFrame(step);
    };
    handle = requestAnimationFrame(step);
    return () => cancelAnimationFrame(handle);
  }, [glides]);
  return frame;
};

export const fitPins = ({
  animate,
  bottomInset,
  map,
  pins,
}: {
  animate: boolean;
  bottomInset: number;
  map: MapLibreMap;
  pins: readonly { latitude: number; longitude: number }[];
}) => {
  const [first, ...rest] = pins;
  if (!first) return;
  const bounds = rest.reduce(
    (current, pin) => current.extend([pin.longitude, pin.latitude]),
    new LngLatBounds([first.longitude, first.latitude], [first.longitude, first.latitude]),
  );
  const container = map.getContainer();
  map.fitBounds(bounds, {
    animate,
    maxZoom: FIT_MAX_ZOOM,
    padding: fitPadding({
      bottomInset,
      height: container.clientHeight,
      right: 200,
      width: container.clientWidth,
    }),
  });
};

export const LiveMap = ({
  bottomInset,
  crashSpots,
  crashes,
  data,
  onMap,
  onSelect,
  onTodaysRoute,
  past,
  selectedUserId,
}: {
  bottomInset: number;
  crashSpots: readonly CrashIncident[];
  crashes: readonly CrashIncident[];
  data: MapData;
  onMap: (map: MapLibreMap | null) => void;
  onSelect: (userId: string | null) => void;
  onTodaysRoute: ((userId: string) => void) | null;
  past: { phone: boolean; rows: DayRows["rows"]; time: number } | null;
  selectedUserId: string | null;
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<MapLibreMap | null>(null);
  const theme = useResolvedTheme();
  const settings = useSettings();
  const pmtilesKey = useSignedPmtilesKey();
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    registerPmtilesProtocol();
    const created = new MapLibreMap({
      attributionControl: { compact: true },
      center: [0, 20],
      container,
      dragRotate: false,
      pitchWithRotate: false,
      style: blankStyle(getComputedStyle(container).backgroundColor),
      touchPitch: false,
      zoom: 1.5,
    });
    created.touchZoomRotate.disableRotation();
    created.on("click", () => onSelectRef.current(null));
    setMap(created);
    onMap(created);
    return () => {
      onMap(null);
      setMap(null);
      created.remove();
    };
  }, [onMap]);

  useEffect(() => {
    if (!map || !pmtilesKey) return;
    map.setStyle(
      getProtomapsMapStyle(
        theme,
        pmtilesKey,
        new URL("map", document.baseURI).href,
        settings.mapLabels,
      ) as StyleSpecification,
      { diff: true },
    );
  }, [map, pmtilesKey, settings.mapLabels, theme]);

  useEffect(() => {
    if (!map) return;
    for (const corner of map
      .getContainer()
      .querySelectorAll<HTMLElement>(
        ".maplibregl-ctrl-bottom-left, .maplibregl-ctrl-bottom-right",
      )) {
      corner.style.bottom = `${bottomInset}px`;
    }
  }, [bottomInset, map]);

  const selectedRow = past && selectedUserId ? past.rows.get(selectedUserId) : undefined;
  const selectedColor = data.rows.find((row) => row.userId === selectedUserId)?.color;
  const route = useMemo(
    () =>
      selectedRow && selectedColor
        ? { color: selectedColor, segments: selectedRow.segments, stops: selectedRow.stops }
        : null,
    [selectedColor, selectedRow],
  );

  const fittedRef = useRef(false);
  useEffect(() => {
    if (!map || fittedRef.current || data.pins.length === 0) return;
    fittedRef.current = true;
    fitPins({ animate: false, bottomInset, map, pins: data.pins });
  }, [bottomInset, data.pins, map]);

  return (
    <div className="absolute inset-0 bg-container">
      <div ref={containerRef} className="size-full bg-container" />
      {map ? (
        <>
          <RouteLayer map={map} route={route} />
          <PinLayer
            bottomInset={bottomInset}
            crashSpots={crashSpots}
            crashes={crashes}
            map={map}
            data={data}
            onSelect={onSelect}
            onTodaysRoute={onTodaysRoute}
            past={past}
            selectedUserId={selectedUserId}
          />
        </>
      ) : null}
    </div>
  );
};

const PinLayer = ({
  bottomInset,
  crashSpots,
  crashes,
  data,
  map,
  onSelect,
  onTodaysRoute,
  past,
  selectedUserId,
}: {
  bottomInset: number;
  crashSpots: readonly CrashIncident[];
  crashes: readonly CrashIncident[];
  data: MapData;
  map: MapLibreMap;
  onSelect: (userId: string | null) => void;
  onTodaysRoute: ((userId: string) => void) | null;
  past: { phone: boolean; rows: DayRows["rows"]; time: number } | null;
  selectedUserId: string | null;
}) => {
  const glides = useGlides(data.pins);
  useMapFrame(map, glides);
  const now = Date.now();
  const settings = useSettings();
  const units = resolveUnits(settings);
  const container = map.getContainer();
  const viewport = { height: container.clientHeight, width: container.clientWidth };
  useEscape(selectedUserId !== null, () => onSelect(null));

  const shown: ShownPin[] = past
    ? peopleAt({
        rows: past.rows,
        time: past.time,
        userIds: data.rows.map((person) => person.userId),
      }).flatMap((at) => {
        const person = data.rows.find((row) => row.userId === at.userId);
        if (!person) return [];
        const speed =
          at.state === "moving" ? movingSpeedLabel(at.position.speed, units.speed) : null;
        return [
          {
            color: person.color,
            greyed: at.state === "noLocation",
            image: person.image,
            initialsName: person.memberName,
            key: person.userId,
            name: person.name,
            point: map.project([at.position.longitude, at.position.latitude]),
            ringColors: person.ringColors,
            status: {
              long: speed ? `${at.status}, ${speed}` : at.status,
              short: at.status,
              tone: "plain" as const,
            },
            userId: person.userId,
          },
        ];
      })
    : data.pins.map((pin) => {
        const glide = glides.get(pin.deviceId);
        const at = glide ? liveMapPinGlidePosition(glide, now) : pin;
        const place = data.placeOf(pin);
        return {
          color: data.rows.find((row) => row.userId === pin.userId)?.color ?? pin.ringColor,
          image: pin.image,
          initialsName: pin.name,
          key: pin.deviceId,
          live: pin,
          name: displayName(pin),
          point: map.project([at.longitude, at.latitude]),
          ringColors: pin.ringColors ?? [pin.ringColor],
          status: pinStatus({
            battery: pin.battery,
            isSelf: pin.isSelf,
            live: isLive(glide, now),
            now,
            placeName: place?.name ?? null,
            timestamp: pin.timestamp,
          }),
          userId: pin.userId,
        };
      });
  const selected = shown.find((item) => item.userId === selectedUserId) ?? null;
  const selectedRow = past && selectedUserId ? (past.rows.get(selectedUserId) ?? null) : null;
  const selectedCrash =
    past || !selected ? null : (crashes.find((crash) => crash.userId === selected.userId) ?? null);
  const popover = !selected
    ? null
    : past
      ? past.phone || !selectedRow
        ? null
        : { height: Math.min(PAST_POPOVER_MAX, 120 + selectedRow.entries.length * 42), width: 300 }
      : {
          height: POPOVER_HEIGHT + (selectedCrash ? (selectedCrash.ok ? 90 : 230) : 0),
          width: POPOVER_WIDTH,
        };
  const popoverSide =
    selected && popover && selected.point.x + PIN_SIZE / 2 + 12 + popover.width > viewport.width
      ? ("left" as const)
      : ("right" as const);
  const popoverLeft =
    selected && popover
      ? Math.min(
          Math.max(
            8,
            popoverSide === "right"
              ? selected.point.x + PIN_SIZE / 2 + 12
              : selected.point.x - PIN_SIZE / 2 - 12 - popover.width,
          ),
          viewport.width - popover.width - 8,
        )
      : 0;
  const popoverTop =
    selected && popover
      ? Math.max(
          TOP_PLATES,
          Math.min(selected.point.y - 44, viewport.height - bottomInset - popover.height - 8),
        )
      : 0;
  const labelText = (item: ShownPin) =>
    item.userId === selectedUserId && past ? item.status.long : item.status.short;
  const sides = placePinLabels({
    blocked:
      selected && popover
        ? [
            {
              bottom: popoverTop + popover.height,
              left: popoverLeft,
              right: popoverLeft + popover.width,
              top: popoverTop,
            },
          ]
        : [],
    gap: LABEL_GAP,
    height: LABEL_HEIGHT,
    pinRadius: PIN_SIZE / 2,
    pins: [...shown]
      .sort(
        (first, second) =>
          Number(second.userId === selectedUserId) - Number(first.userId === selectedUserId),
      )
      .map((item) => ({
        id: item.key,
        labelWidth:
          item.userId === selectedUserId && popover
            ? null
            : 20 +
              Math.max(
                textWidth(item.name, "600 16px 'Red Hat Display Variable'"),
                textWidth(labelText(item), "13px 'Figtree Variable'"),
              ),
        x: item.point.x,
        y: item.point.y,
      })),
    viewport,
  });
  const placeName = (placeId: string | null) =>
    selectedRow?.places.find((place) => place.id === placeId) ?? null;

  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden">
      {data.placePins.map((place) => {
        const point = map.project([place.longitude, place.latitude]);
        return (
          <span
            key={`${place.groupId}:${place.id}`}
            title={place.name}
            className="absolute flex size-8 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-lg bg-card text-[17px] shadow-lift"
            style={{ left: point.x, top: point.y }}
          >
            {place.emoji}
          </span>
        );
      })}
      {selectedRow?.stops.map((stop) => {
        const place = placeName(stop.placeId);
        if (!place) return null;
        const point = map.project([stop.position.longitude, stop.position.latitude]);
        return (
          <span
            key={`stop:${stop.start}`}
            className="absolute translate-x-[-50%] translate-y-[14px] rounded-full border border-border bg-card px-2.5 py-0.5 text-[13px] font-semibold whitespace-nowrap"
            style={{ left: point.x, top: point.y }}
          >
            {place.emoji} {place.name}
          </span>
        );
      })}
      {past
        ? null
        : crashSpots.map((crash) => {
            const point = map.project([crash.crash.longitude, crash.crash.latitude]);
            const pin = data.pins.find((item) => item.userId === crash.userId);
            const besidePin = pin !== undefined && metersBetween(crash.crash, pin) < 50;
            const name =
              data.groups
                .flatMap((group) => group.members)
                .find((member) => member.userId === crash.userId)?.name ?? "Someone";
            return (
              <span
                key={crash.key}
                role="img"
                aria-label={`Where ${name}’s possible crash happened`}
                className="absolute flex items-center justify-center rounded-lg border-[3px] border-white text-white shadow-lift"
                style={{
                  backgroundColor: "#B3261E",
                  height: CRASH_SPOT_SIZE,
                  left: point.x - CRASH_SPOT_SIZE / 2,
                  top: besidePin
                    ? point.y - PIN_SIZE / 2 - 10 - CRASH_SPOT_SIZE
                    : point.y - CRASH_SPOT_SIZE / 2,
                  transform: "rotate(45deg)",
                  width: CRASH_SPOT_SIZE,
                }}
              >
                <span className="-rotate-45">
                  <TriangleAlertIcon size={18} />
                </span>
              </span>
            );
          })}
      {shown.map((item) => {
        const side = sides.get(item.key);
        const isSelected = item.userId === selectedUserId;
        return (
          <div
            key={item.key}
            className="absolute"
            style={{ left: item.point.x, top: item.point.y }}
          >
            <button
              type="button"
              aria-label={`${item.name}, ${item.status.long}`}
              aria-pressed={isSelected}
              onClick={() => onSelect(item.userId)}
              className={`pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 rounded-full shadow-[0_1px_4px_rgb(0_0_0/0.4)] ${
                isSelected ? "outline-3 outline-foreground" : ""
              }`}
            >
              <Avatar
                color={item.color}
                greyed={item.greyed}
                image={item.image}
                name={item.initialsName}
                ring={3}
                ringColors={item.ringColors}
                size={PIN_SIZE}
              />
            </button>
            {side ? (
              <span
                aria-hidden="true"
                className={`absolute top-0 flex -translate-y-1/2 flex-col whitespace-nowrap rounded-lg bg-card px-2.5 py-1 leading-[1.3] shadow-lift ${
                  side === "right" ? "" : "-translate-x-full"
                }`}
                style={{
                  left: side === "right" ? PIN_SIZE / 2 + LABEL_GAP : -PIN_SIZE / 2 - LABEL_GAP,
                }}
              >
                <span className="font-display text-base font-semibold">{item.name}</span>
                <span
                  className={`text-[13px] ${
                    item.status.tone === "live"
                      ? "text-success"
                      : item.status.tone === "warn"
                        ? "text-warning-text"
                        : "text-secondary-text"
                  }`}
                >
                  {labelText(item)}
                </span>
              </span>
            ) : null}
          </div>
        );
      })}
      {selected && popover && selected.live ? (
        <PersonPopover
          crash={selectedCrash}
          left={popoverLeft}
          now={now}
          onClose={() => onSelect(null)}
          onTodaysRoute={
            onTodaysRoute && past === null ? () => onTodaysRoute(selected.userId) : null
          }
          pin={selected.live}
          side={popoverSide}
          speedUnit={units.speed}
          status={selected.status}
          top={popoverTop}
        />
      ) : null}
      {selected && popover && selectedRow && past ? (
        <DayPopover
          distanceUnit={units.distance}
          left={popoverLeft}
          maxHeight={popover.height}
          name={selected.name}
          onClose={() => onSelect(null)}
          placeName={placeName}
          row={selectedRow}
          side={popoverSide}
          status={selected.status.long}
          time={past.time}
          top={popoverTop}
          width={popover.width}
        />
      ) : null}
    </div>
  );
};

const DayPopover = ({
  distanceUnit,
  left,
  maxHeight,
  name,
  onClose,
  placeName,
  row,
  side,
  status,
  time,
  top,
  width,
}: {
  distanceUnit: "km" | "mi";
  left: number;
  maxHeight: number;
  name: string;
  onClose: () => void;
  placeName: (placeId: string | null) => { emoji: string; name: string } | null;
  row: DayRow;
  side: "left" | "right";
  status: string;
  time: number;
  top: number;
  width: number;
}) => {
  const uses24HourClock = localeUses24HourClock();
  const current = entryAt(row.entries, time);
  const listRef = useRef<HTMLOListElement>(null);
  const currentStart = current?.start;
  useEffect(() => {
    if (currentStart === undefined) return;
    listRef.current
      ?.querySelector<HTMLElement>(`[data-start="${currentStart}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [currentStart]);
  return (
    <section
      aria-label={`${name} details`}
      className="pointer-events-auto absolute flex flex-col rounded-xl bg-card px-4 pt-3.5 pb-1 shadow-lift"
      style={{ left, maxHeight, top, width }}
    >
      <span
        aria-hidden="true"
        className={`absolute top-9 size-3 rotate-45 bg-card ${side === "right" ? "-left-1.5" : "-right-1.5"}`}
      />
      <button
        type="button"
        aria-label="Close"
        onClick={onClose}
        className="absolute top-1.5 right-1.5 flex size-9 items-center justify-center rounded-lg text-secondary-text"
      >
        <CloseIcon />
      </button>
      <h2 className="pr-8 font-display text-xl font-semibold">{name}</h2>
      <p className="text-secondary-text">{status}</p>
      <ol ref={listRef} className="-mx-4 mt-3 min-h-0 overflow-y-auto border-t border-border">
        {row.entries.map((entry) => {
          const place = entry.kind === "stop" ? placeName(entry.placeId) : null;
          const label =
            entry.kind === "stop"
              ? place
                ? `${place.emoji} ${place.name}`
                : "Stopped"
              : entry.kind === "moving"
                ? "Moving"
                : entry.kind === "flight"
                  ? (entry.route ?? "Flight")
                  : entry.kind === "pause"
                    ? "Sharing paused"
                    : "No location";
          const duration = formatEntryDuration(entry.end - entry.start);
          return (
            <li
              key={`${entry.kind}:${entry.start}`}
              data-start={entry.start}
              aria-current={entry === current ? "time" : undefined}
              className={`grid grid-cols-[52px_1fr_auto] items-baseline gap-2 border-b border-border px-4 py-2 last:border-b-0 ${
                entry === current ? "bg-container" : ""
              }`}
            >
              <time className="font-display text-[15px] font-semibold tabular-nums">
                {formatTimelineClock(entry.start, uses24HourClock)}
              </time>
              <b className="truncate font-semibold">{label}</b>
              <span className="text-sm text-secondary-text tabular-nums">
                {entry.kind === "moving" || entry.kind === "flight"
                  ? `${duration}, ${formatDistance(entry.distanceMeters, distanceUnit)}`
                  : duration}
              </span>
            </li>
          );
        })}
      </ol>
    </section>
  );
};

const PersonPopover = ({
  crash,
  left,
  now,
  onClose,
  onTodaysRoute,
  pin,
  side,
  speedUnit,
  status,
  top,
}: {
  crash: CrashIncident | null;
  left: number;
  now: number;
  onClose: () => void;
  onTodaysRoute: (() => void) | null;
  pin: LiveMapMarker;
  side: "left" | "right";
  speedUnit: "mph" | "kmh";
  status: ReturnType<typeof pinStatus>;
  top: number;
}) => {
  const name = displayName(pin);
  const speed = liveSpeedLabel({
    now,
    speed: pin.speed,
    timestamp: pin.timestamp,
    unit: speedUnit,
  });
  const battery = pin.battery
    ? describeBattery({ batteryLevel: pin.battery.level, charging: pin.battery.charging })
    : null;
  const outOfDate = !pin.isSelf && pin.timestamp !== null && now >= locationStaleAt(pin.timestamp);
  return (
    <section
      aria-label={`${name} details`}
      className="pointer-events-auto absolute rounded-xl bg-card px-4 pt-3.5 pb-4 shadow-lift"
      style={{ left, top, width: POPOVER_WIDTH }}
    >
      <span
        aria-hidden="true"
        className={`absolute top-9 size-3 rotate-45 bg-card ${side === "right" ? "-left-1.5" : "-right-1.5"}`}
      />
      <button
        type="button"
        aria-label="Close"
        onClick={onClose}
        className="absolute top-1.5 right-1.5 flex size-9 items-center justify-center rounded-lg text-secondary-text"
      >
        <CloseIcon />
      </button>
      <h2 className="pr-8 font-display text-xl font-semibold">{name}</h2>
      <p className={status.tone === "live" ? "text-success" : "text-secondary-text"}>
        {status.long}
      </p>
      {crash ? <CrashBlock incident={crash} name={name} now={now} /> : null}
      {speed || battery?.label ? (
        <dl className="mt-3 flex gap-6">
          {speed ? (
            <div>
              <dt className="text-[13px] text-secondary-text">Speed</dt>
              <dd className="font-display text-[17px] font-semibold tabular-nums">{speed}</dd>
            </div>
          ) : null}
          {battery?.label ? (
            <div>
              <dt className="text-[13px] text-secondary-text">Battery</dt>
              <dd
                className={`font-display text-[17px] font-semibold tabular-nums ${
                  battery.low ? "text-destructive-text" : ""
                }`}
              >
                {battery.label}
              </dd>
            </div>
          ) : null}
        </dl>
      ) : null}
      {outOfDate && !pin.unreadableGroup ? (
        <p className="mt-3 text-sm text-secondary-text">
          {mayBeOutOfBattery({ battery: pin.battery, now, timestamp: pin.timestamp })
            ? `Battery was at ${pin.battery?.level}%. ${name}’s phone may have run out.`
            : `${name}’s phone hasn’t sent a location since then. It might be offline, out of battery, or have location turned off.`}
        </p>
      ) : null}
      {onTodaysRoute ? (
        <button
          type="button"
          onClick={onTodaysRoute}
          className="mt-3 font-semibold text-primary-text underline underline-offset-3"
        >
          Today’s route
        </button>
      ) : null}
    </section>
  );
};

type ShownPin = {
  color: string;
  greyed?: boolean;
  image: string | null;
  initialsName: string;
  key: string;
  live?: LiveMapMarker;
  name: string;
  point: { x: number; y: number };
  ringColors: readonly string[];
  status: { long: string; short: string; tone: "live" | "plain" | "warn" };
  userId: string;
};

export const MapControls = ({
  bottomInset,
  map,
  pins,
}: {
  bottomInset: number;
  map: MapLibreMap | null;
  pins: readonly { latitude: number; longitude: number }[];
}) => {
  const settings = useSettings();
  const feedbackOpen = useLocation().pathname === "/feedback";

  useEffect(() => {
    if (!map) return;
    const zoomFromKeys = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable ||
          ["INPUT", "SELECT", "TEXTAREA"].includes(target.tagName) ||
          map.getCanvasContainer().contains(target))
      )
        return;
      if (event.key === "+" || event.key === "=") map.zoomIn();
      else if (event.key === "-" || event.key === "_") map.zoomOut();
    };
    addEventListener("keydown", zoomFromKeys);
    return () => removeEventListener("keydown", zoomFromKeys);
  }, [map]);

  const buttonClass = "flex size-10 items-center justify-center text-foreground";
  return (
    <div className="absolute top-[64px] right-3 flex flex-col gap-2 wide:top-[76px] wide:right-4">
      <button
        type="button"
        aria-label="Map labels"
        aria-pressed={settings.mapLabels}
        onClick={() => updateSettings({ mapLabels: !settings.mapLabels })}
        className={`${buttonClass} rounded-lg bg-card shadow-lift ${settings.mapLabels ? "" : "text-tertiary-text"}`}
      >
        <LayersIcon />
      </button>
      <button
        type="button"
        aria-label="Show everyone"
        disabled={!map || pins.length === 0}
        onClick={() => map && fitPins({ animate: true, bottomInset, map, pins })}
        className={`${buttonClass} rounded-lg bg-card shadow-lift disabled:text-tertiary-text`}
      >
        <FitIcon />
      </button>
      <div className="flex flex-col rounded-lg bg-card shadow-lift">
        <button
          type="button"
          aria-label="Zoom in"
          onClick={() => map?.zoomIn()}
          className={buttonClass}
        >
          <PlusIcon />
        </button>
        <button
          type="button"
          aria-label="Zoom out"
          onClick={() => map?.zoomOut()}
          className={buttonClass}
        >
          <MinusIcon />
        </button>
      </div>
      <Link
        to={feedbackOpen ? "/" : "/feedback"}
        aria-label="Send feedback"
        aria-current={feedbackOpen ? "page" : undefined}
        className={`${buttonClass} rounded-lg shadow-lift ${feedbackOpen ? "bg-container" : "bg-card"}`}
      >
        <MessageIcon />
      </Link>
    </div>
  );
};
