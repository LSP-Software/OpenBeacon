import { describe, expect, test } from "bun:test";
import { flightRouteLabel, nearestAirport } from "./airports.ts";

const heathrowGate = { latitude: 51.4712, longitude: -0.4528 };
const edinburghRunway = { latitude: 55.9473, longitude: -3.3607 };
const centralLondon = { latitude: 51.5074, longitude: -0.1278 };

describe("nearestAirport", () => {
  test("names the airport a phone is at", () => {
    expect(nearestAirport(heathrowGate)).toEqual({ code: "LHR", name: "London Heathrow Airport" });
    expect(nearestAirport(edinburghRunway)).toEqual({ code: "EDI", name: "Edinburgh Airport" });
  });

  test("names nothing away from every airport", () => {
    expect(nearestAirport(centralLondon)).toBeNull();
    expect(nearestAirport({ latitude: 0, longitude: -30 })).toBeNull();
  });
});

describe("flightRouteLabel", () => {
  test("uses codes when both ends are airports and a name when only one is", () => {
    expect(flightRouteLabel(heathrowGate, edinburghRunway)).toBe("LHR → EDI");
    expect(flightRouteLabel(centralLondon, edinburghRunway)).toBe("To Edinburgh Airport");
    expect(flightRouteLabel(heathrowGate, centralLondon)).toBe("From London Heathrow Airport");
    expect(flightRouteLabel(centralLondon, centralLondon)).toBeNull();
  });
});
