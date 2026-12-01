import { placeCirclePolygon } from "@openbeacon/client-core/places.ts";
import type { GeoJSONSource, LayerSpecification, Map as MapLibreMap } from "maplibre-gl";
import { useEffect, useState } from "react";

const EMPTY = { type: "FeatureCollection" as const, features: [] };

const LAYERS: LayerSpecification[] = [
  {
    id: "place-fill",
    type: "fill",
    source: "place-circle",
    paint: { "fill-color": "#E6005C", "fill-opacity": 0.12 },
  },
  {
    id: "place-line",
    type: "line",
    source: "place-circle",
    paint: { "line-color": "#E6005C", "line-width": 2 },
  },
];

export const PlaceCircleLayer = ({
  map,
  place,
}: {
  map: MapLibreMap;
  place: { latitude: number; longitude: number; radiusMeters: number } | null;
}) => {
  const [styleChanges, setStyleChanges] = useState(0);

  useEffect(() => {
    const restyled = () => {
      if (!map.getLayer("place-line")) setStyleChanges((count) => count + 1);
    };
    map.on("styledata", restyled);
    map.on("idle", restyled);
    return () => {
      map.off("styledata", restyled);
      map.off("idle", restyled);
    };
  }, [map]);

  useEffect(() => {
    void styleChanges;
    if (!map.getSource("place-circle")) {
      if (!map.isStyleLoaded()) return;
      map.addSource("place-circle", { type: "geojson", data: EMPTY });
    }
    for (const layer of LAYERS) {
      if (!map.getLayer(layer.id)) {
        map.addLayer(layer, map.getLayer("route-pause-casing") ? "route-pause-casing" : undefined);
      }
    }
    map
      .getSource<GeoJSONSource>("place-circle")
      ?.setData(place ? placeCirclePolygon({ v: 1, ...place }) : EMPTY);
  }, [map, place, styleChanges]);

  return null;
};
