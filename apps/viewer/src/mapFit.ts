import { shortestLongitudeBounds } from "@openbeacon/client-core/longitudeBounds.ts";

export const boundsAround = (
  positions: readonly { latitude: number; longitude: number }[],
): [west: number, south: number, east: number, north: number] | null => {
  if (positions.length === 0) return null;
  const { east, west } = shortestLongitudeBounds(positions.map(({ longitude }) => longitude));
  const latitudes = positions.map(({ latitude }) => latitude);
  return [west, Math.min(...latitudes), east < west ? east + 360 : east, Math.max(...latitudes)];
};

export const longitudeNearest = (longitude: number, centre: number) =>
  longitude + 360 * Math.round((centre - longitude) / 360);

export const boundsAlong = (
  path: readonly { latitude: number; longitude: number }[],
): [west: number, south: number, east: number, north: number] | null => {
  const [first] = path;
  if (!first) return null;
  let longitude = first.longitude;
  let [west, east] = [longitude, longitude];
  for (const position of path) {
    longitude = longitudeNearest(position.longitude, longitude);
    west = Math.min(west, longitude);
    east = Math.max(east, longitude);
  }
  const latitudes = path.map(({ latitude }) => latitude);
  return [west, Math.min(...latitudes), east, Math.max(...latitudes)];
};

export const fitPadding = ({
  bottomInset,
  height,
  right,
  width,
}: {
  bottomInset: number;
  height: number;
  right: number;
  width: number;
}) => {
  const top = Math.min(96, height / 4);
  return {
    top,
    bottom: Math.max(0, Math.min(bottomInset + 72, height - top - 88)),
    left: Math.min(64, width / 6),
    right: Math.min(right, width / 3),
  };
};
