import { AIRPORT_DATA } from "./airportData.ts";
import { metersBetween } from "./places.ts";

type Airport = { code: string; latitude: number; longitude: number; name: string };

export const AIRPORT_RADIUS_METERS = 10_000;

let airports: Airport[] | null = null;

const allAirports = () => {
  airports ??= AIRPORT_DATA.split(";").map((row) => {
    const [code = "", name = "", latitude = "", longitude = ""] = row.split("|");
    return { code, latitude: Number(latitude), longitude: Number(longitude), name };
  });
  return airports;
};

export const nearestAirport = (position: { latitude: number; longitude: number }) => {
  let found: Airport | null = null;
  let nearest = AIRPORT_RADIUS_METERS;
  for (const airport of allAirports()) {
    if (Math.abs(airport.latitude - position.latitude) > 0.2) continue;
    const meters = metersBetween(airport, position);
    if (meters <= nearest) {
      nearest = meters;
      found = airport;
    }
  }
  return found ? { code: found.code, name: found.name } : null;
};

export const flightRouteLabel = (
  from: { latitude: number; longitude: number },
  to: { latitude: number; longitude: number },
) => {
  const departure = nearestAirport(from);
  const arrival = nearestAirport(to);
  if (departure && arrival) return `${departure.code} → ${arrival.code}`;
  if (arrival) return `To ${arrival.name}`;
  if (departure) return `From ${departure.name}`;
  return null;
};
