import type { LiveMapMarker } from "@openbeacon/client-core/buildLiveMapMarkers.ts";
import {
  continueLiveMapPinGlide,
  type LiveMapPinGlide,
  liveMapPinGlidePosition,
} from "@openbeacon/client-core/liveMapPinGlide.ts";
import { locationStaleAt } from "@openbeacon/client-core/locationStaleAt.ts";
import { mayBeOutOfBattery } from "@openbeacon/client-core/mayBeOutOfBattery.ts";
import { getProtomapsMapStyle } from "@openbeacon/client-core/protomaps-style.ts";
import { liveSpeedLabel } from "@openbeacon/client-core/units.ts";
import { describeBattery } from "@openbeacon/client-core/battery.ts";
import {
  LngLatBounds,
  Map as MapLibreMap,
  setWorkerUrl,
  type StyleSpecification,
} from "maplibre-gl";
import maplibreWorkerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import { useEffect, useMemo, useRef, useState } from "react";
import { useEscape } from "../escape.ts";
import type { MapData } from "../mapData.ts";
import { registerPmtilesProtocol, useSignedPmtilesKey } from "../mapSource.ts";
import { placePinLabels, pinStatus } from "../pinLabels.ts";
import { resolveUnits, updateSettings, useSettings } from "../settings.ts";
import { useResolvedTheme } from "../viewer.tsx";
import { Avatar } from "./Avatar.tsx";
import { CloseIcon, FitIcon, LayersIcon, MinusIcon, PlusIcon } from "./icons.tsx";

setWorkerUrl(maplibreWorkerUrl);

const PIN_SIZE = 44;
const LABEL_HEIGHT = 44;
const LABEL_GAP = 6;
const POPOVER_WIDTH = 232;
const POPOVER_HEIGHT = 160;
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

const useGlides = (pins: readonly LiveMapMarker[]) => {
  const glidesRef = useRef<ReadonlyMap<string, LiveMapPinGlide>>(new Map());
  return useMemo(() => {
    const now = Date.now();
    glidesRef.current = new Map(
      pins.map((pin) => [
        pin.deviceId,
        continueLiveMapPinGlide(glidesRef.current.get(pin.deviceId), pin, now),
      ]),
    );
    return glidesRef.current;
  }, [pins]);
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
  const padding = {
    top: Math.min(96, container.clientHeight / 4),
    bottom: Math.min(bottomInset + 48, container.clientHeight / 2),
    left: Math.min(64, container.clientWidth / 6),
    right: Math.min(200, container.clientWidth / 3),
  };
  map.fitBounds(bounds, { animate, maxZoom: FIT_MAX_ZOOM, padding });
};

export const LiveMap = ({
  bottomInset,
  data,
  onMap,
  onSelect,
  selectedUserId,
}: {
  bottomInset: number;
  data: MapData;
  onMap: (map: MapLibreMap | null) => void;
  onSelect: (userId: string | null) => void;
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
        <PinLayer map={map} data={data} onSelect={onSelect} selectedUserId={selectedUserId} />
      ) : null}
    </div>
  );
};

const PinLayer = ({
  data,
  map,
  onSelect,
  selectedUserId,
}: {
  data: MapData;
  map: MapLibreMap;
  onSelect: (userId: string | null) => void;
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

  const shown = data.pins.flatMap((pin) => {
    const glide = glides.get(pin.deviceId);
    const at = glide ? liveMapPinGlidePosition(glide, now) : pin;
    const point = map.project([at.longitude, at.latitude]);
    const place = data.placeOf(pin);
    const status = pinStatus({
      battery: pin.battery,
      live: isLive(glide, now),
      now,
      placeName: place?.name ?? null,
      timestamp: pin.timestamp,
    });
    return [{ pin, place, point, status }];
  });
  const selected = shown.find(({ pin }) => pin.userId === selectedUserId) ?? null;
  const popoverSide =
    selected && selected.point.x + PIN_SIZE / 2 + 12 + POPOVER_WIDTH > viewport.width
      ? ("left" as const)
      : ("right" as const);
  const popoverLeft = selected
    ? popoverSide === "right"
      ? selected.point.x + PIN_SIZE / 2 + 12
      : selected.point.x - PIN_SIZE / 2 - 12 - POPOVER_WIDTH
    : 0;
  const popoverTop = selected ? selected.point.y - 44 : 0;
  const sides = placePinLabels({
    blocked: selected
      ? [
          {
            bottom: popoverTop + POPOVER_HEIGHT,
            left: popoverLeft,
            right: popoverLeft + POPOVER_WIDTH,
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
          Number(second.pin.userId === selectedUserId) -
          Number(first.pin.userId === selectedUserId),
      )
      .map(({ pin, point, status }) => ({
        id: pin.deviceId,
        labelWidth:
          pin.userId === selectedUserId
            ? null
            : 20 +
              Math.max(
                textWidth(displayName(pin), "600 16px 'Red Hat Display Variable'"),
                textWidth(status.short, "13px 'Figtree Variable'"),
              ),
        x: point.x,
        y: point.y,
      })),
    viewport,
  });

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
      {shown.map(({ pin, point, status }) => {
        const side = sides.get(pin.deviceId);
        const isSelected = pin.userId === selectedUserId;
        const name = displayName(pin);
        return (
          <div key={pin.deviceId} className="absolute" style={{ left: point.x, top: point.y }}>
            <button
              type="button"
              aria-label={`${name}, ${status.long}`}
              aria-pressed={isSelected}
              onClick={() => onSelect(pin.userId)}
              className={`pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 rounded-full shadow-[0_1px_4px_rgb(0_0_0/0.4)] ${
                isSelected ? "outline-3 outline-foreground" : ""
              }`}
            >
              <Avatar
                color={data.rows.find((row) => row.userId === pin.userId)?.color ?? pin.ringColor}
                image={pin.image}
                name={pin.name}
                ring={3}
                ringColors={pin.ringColors ?? [pin.ringColor]}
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
                <span className="font-display text-base font-semibold">{name}</span>
                <span
                  className={`text-[13px] ${
                    status.tone === "live"
                      ? "text-success"
                      : status.tone === "warn"
                        ? "text-warning-text"
                        : "text-secondary-text"
                  }`}
                >
                  {status.short}
                </span>
              </span>
            ) : null}
          </div>
        );
      })}
      {selected ? (
        <PersonPopover
          left={popoverLeft}
          now={now}
          onClose={() => onSelect(null)}
          pin={selected.pin}
          side={popoverSide}
          speedUnit={units.speed}
          status={selected.status}
          top={popoverTop}
        />
      ) : null}
    </div>
  );
};

const PersonPopover = ({
  left,
  now,
  onClose,
  pin,
  side,
  speedUnit,
  status,
  top,
}: {
  left: number;
  now: number;
  onClose: () => void;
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
    </section>
  );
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
    </div>
  );
};
