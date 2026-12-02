import { describe, expect, test } from "bun:test";
import type { FlightAlertMessage } from "@openbeacon/encryption";
import { FLIGHT_ALERT_FRESH_MS, flightAlertsToShow } from "./flightAlerts.ts";

const heathrow = { latitude: 51.4712, longitude: -0.4528 };
const edinburgh = { latitude: 55.9473, longitude: -3.3607 };
const nowhere = { latitude: 52.2, longitude: -1.5 };
const now = 1_795_980_000_000;

const message = (
  type: FlightAlertMessage["type"],
  messageId: string,
  overrides: Partial<FlightAlertMessage> = {},
): FlightAlertMessage => ({
  type,
  messageId,
  flightId: "f".repeat(32),
  departure: { time: now - 2 * 3_600_000, ...heathrow },
  at: { time: now - 60_000, ...(type === "TAKEOFF" ? heathrow : edinburgh) },
  ...overrides,
});

const show = (
  copies: { groupId: string; message: FlightAlertMessage; senderUserId: string }[],
  shown: string[] = [],
) =>
  flightAlertsToShow({
    copies,
    nameOf: (userId) => (userId === "sam" ? "Sam" : "Someone"),
    now,
    shown: new Set(shown),
  });

describe("flightAlertsToShow", () => {
  test("names the airports a flight left from and landed at", () => {
    expect(
      show([
        { groupId: "family", message: message("TAKEOFF", "a".repeat(32)), senderUserId: "sam" },
      ]),
    ).toEqual([
      {
        body: null,
        groupId: "family",
        messageId: "a".repeat(32),
        title: "Sam took off from London Heathrow Airport",
        userId: "sam",
      },
    ]);
    expect(
      show([
        { groupId: "family", message: message("LANDED", "b".repeat(32)), senderUserId: "sam" },
      ]),
    ).toMatchObject([
      { body: "From London Heathrow Airport", title: "Sam landed at Edinburgh Airport" },
    ]);
  });

  test("says just that the flight took off or landed when no airport is near", () => {
    const away = { departure: { time: now - 3_600_000, ...nowhere } };
    expect(
      show([
        {
          groupId: "family",
          message: message("LANDED", "b".repeat(32), { ...away, at: { time: now, ...nowhere } }),
          senderUserId: "sam",
        },
        {
          groupId: "family",
          message: message("TAKEOFF", "c".repeat(32), { ...away, flightId: "e".repeat(32) }),
          senderUserId: "sam",
        },
      ]).map(({ body, title }) => ({ body, title })),
    ).toEqual([
      { body: null, title: "Sam’s flight landed" },
      { body: null, title: "Sam’s flight took off" },
    ]);
  });

  test("leaves out where a flight came from when the group's copy doesn't say", () => {
    const landedAt = { time: now - 60_000, ...edinburgh };
    expect(
      show([
        {
          groupId: "family",
          message: message("LANDED", "b".repeat(32), { departure: landedAt, at: landedAt }),
          senderUserId: "sam",
        },
      ]).map(({ body, title }) => ({ body, title })),
    ).toEqual([{ body: null, title: "Sam landed at Edinburgh Airport" }]);
  });

  test("shows each alert once even when it reached several groups or was shown before", () => {
    const landed = message("LANDED", "b".repeat(32));
    expect(
      show([
        { groupId: "family", message: landed, senderUserId: "sam" },
        { groupId: "friends", message: landed, senderUserId: "sam" },
      ]),
    ).toHaveLength(1);
    expect(
      show([{ groupId: "family", message: landed, senderUserId: "sam" }], ["b".repeat(32)]),
    ).toEqual([]);
  });

  test("skips a takeoff that arrives with its own landing, and anything over an hour old", () => {
    expect(
      show([
        { groupId: "family", message: message("TAKEOFF", "a".repeat(32)), senderUserId: "sam" },
        { groupId: "family", message: message("LANDED", "b".repeat(32)), senderUserId: "sam" },
      ]).map(({ messageId }) => messageId),
    ).toEqual(["b".repeat(32)]);
    const old = message("LANDED", "b".repeat(32), {
      at: { time: now - FLIGHT_ALERT_FRESH_MS - 1, ...edinburgh },
    });
    expect(show([{ groupId: "family", message: old, senderUserId: "sam" }])).toEqual([]);
  });
});
