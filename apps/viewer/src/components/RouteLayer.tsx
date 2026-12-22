import {
  timelineArrows,
  timelineArrowViewport,
  timelineRoute,
  timelineRouteGradient,
} from "@openbeacon/client-core/timelineMap.ts";
import type { TimelineSegment } from "@openbeacon/client-core/timelineTypes.ts";
import type {
  ExpressionSpecification,
  GeoJSONSource,
  LayerSpecification,
  Map as MapLibreMap,
} from "maplibre-gl";
import { useEffect, useMemo, useState } from "react";
import { useResolvedTheme } from "../viewer.tsx";

const EMPTY = { type: "FeatureCollection" as const, features: [] };
const SOURCES = [
  "route-line",
  "route-flights",
  "route-pauses",
  "route-arrows",
  "route-stops",
] as const;

const LAYERS: LayerSpecification[] = [
  {
    id: "route-flight-casing",
    type: "line",
    source: "route-flights",
    layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-opacity": 0.3, "line-width": 7 },
  },
  {
    id: "route-flight-line",
    type: "line",
    source: "route-flights",
    layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-dasharray": [1.5, 1.5], "line-width": 4 },
  },
  {
    id: "route-pause-casing",
    type: "line",
    source: "route-pauses",
    layout: { "line-cap": "round" },
    paint: { "line-opacity": 0.6, "line-width": 7 },
  },
  {
    id: "route-pause-dots",
    type: "line",
    source: "route-pauses",
    layout: { "line-cap": "round" },
    paint: { "line-color": "#FFFFFF", "line-dasharray": [0, 2], "line-width": 4 },
  },
  {
    id: "route-casing",
    type: "line",
    source: "route-line",
    layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-width": 9 },
  },
  {
    id: "route-line",
    type: "line",
    source: "route-line",
    layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-width": 6 },
  },
  {
    id: "route-arrows",
    type: "line",
    source: "route-arrows",
    layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": "#FFFFFF", "line-width": 3 },
  },
  {
    id: "route-stops",
    type: "circle",
    source: "route-stops",
    paint: { "circle-radius": 6, "circle-stroke-width": 3 },
  },
];

const gradient = (stops: Array<number | string>) =>
  ["interpolate", ["linear"], ["line-progress"], ...stops] as ExpressionSpecification;

export const RouteLayer = ({
  map,
  route,
}: {
  map: MapLibreMap;
  route: {
    color: string;
    segments: readonly TimelineSegment[];
    stops: readonly { position: { latitude: number; longitude: number } }[];
  } | null;
}) => {
  const theme = useResolvedTheme();
  const [styleChanges, setStyleChanges] = useState(0);
  const [viewport, setViewport] = useState<{
    bounds: [number, number, number, number];
    zoom: number;
  } | null>(null);

  useEffect(() => {
    const read = () => {
      const bounds = map.getBounds();
      setViewport((current) =>
        timelineArrowViewport(current, {
          bounds: [bounds.getWest(), bounds.getSouth(), bounds.getEast(), bounds.getNorth()],
          zoom: map.getZoom(),
        }),
      );
    };
    const restyled = () => {
      if (!map.getLayer("route-stops")) setStyleChanges((count) => count + 1);
    };
    read();
    map.on("moveend", read);
    map.on("styledata", restyled);
    map.on("idle", restyled);
    return () => {
      map.off("moveend", read);
      map.off("styledata", restyled);
      map.off("idle", restyled);
    };
  }, [map]);

  const shape = useMemo(() => (route ? timelineRoute(route.segments) : null), [route]);

  useEffect(() => {
    void styleChanges;
    if (!map.getLayer("route-stops") && !map.isStyleLoaded()) return;
    for (const id of SOURCES) {
      if (!map.getSource(id)) {
        map.addSource(id, { type: "geojson", data: EMPTY, lineMetrics: id === "route-line" });
      }
    }
    for (const layer of LAYERS) {
      if (!map.getLayer(layer.id)) map.addLayer(layer);
    }
    const dark = theme === "dark";
    const casing = dark ? "#191113" : "#22191b";
    const color = route?.color ?? "#000000";
    const gaps = shape?.gaps ?? [];
    map.setPaintProperty("route-pause-casing", "line-color", dark ? "#d7c1c5" : "#534347");
    map.setPaintProperty("route-flight-casing", "line-color", casing);
    map.setPaintProperty("route-flight-line", "line-color", color);
    map.setPaintProperty("route-stops", "circle-color", dark ? "#2b2023" : "#ffffff");
    map.setPaintProperty("route-stops", "circle-stroke-color", color);
    map.setPaintProperty(
      "route-casing",
      "line-gradient",
      gradient(
        timelineRouteGradient({ alpha: { from: 0.2, to: 0.45 }, color: casing, drawn: 1, gaps }),
      ),
    );
    map.setPaintProperty(
      "route-line",
      "line-gradient",
      gradient(timelineRouteGradient({ color, drawn: 1, gaps })),
    );
    const setData = (id: (typeof SOURCES)[number], data: Parameters<GeoJSONSource["setData"]>[0]) =>
      map.getSource<GeoJSONSource>(id)?.setData(data);
    if (!route || !shape) {
      for (const id of SOURCES) setData(id, EMPTY);
      return;
    }
    setData(
      "route-line",
      shape.line.length >= 2
        ? {
            type: "Feature",
            properties: {},
            geometry: { type: "LineString", coordinates: shape.line },
          }
        : EMPTY,
    );
    setData("route-flights", {
      type: "FeatureCollection",
      features: shape.flights.map((flight) => ({
        type: "Feature",
        properties: {},
        geometry: { type: "LineString", coordinates: flight },
      })),
    });
    setData("route-pauses", {
      type: "FeatureCollection",
      features: shape.pauses.map((pause) => ({
        type: "Feature",
        properties: {},
        geometry: { type: "LineString", coordinates: pause },
      })),
    });
    setData("route-stops", {
      type: "FeatureCollection",
      features: route.stops.map((stop) => ({
        type: "Feature",
        properties: {},
        geometry: {
          type: "Point",
          coordinates: [stop.position.longitude, stop.position.latitude],
        },
      })),
    });
    setData(
      "route-arrows",
      viewport
        ? {
            type: "Feature",
            properties: {},
            geometry: {
              type: "MultiLineString",
              coordinates: timelineArrows({ runs: shape.runs, sizePx: 6, spacingPx: 44, viewport }),
            },
          }
        : EMPTY,
    );
  }, [map, route, shape, styleChanges, theme, viewport]);

  return null;
};
