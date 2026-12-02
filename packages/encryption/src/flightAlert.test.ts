import { describe, expect, test } from "bun:test";
import {
  EpochKeyMaterial,
  type FlightAlertMessage,
  openFlightAlert,
  sealFlightAlert,
} from "./index.ts";

const landed: FlightAlertMessage = {
  type: "LANDED",
  messageId: "fedcba9876543210fedcba9876543210",
  flightId: "00112233445566778899aabbccddeeff",
  departure: { time: 1_795_975_200_000, latitude: 51.4700223, longitude: -0.4542955 },
  at: { time: 1_795_980_000_000, latitude: 55.950145, longitude: -3.372288 },
};

const metadata = { epochId: "epoch_1", groupId: "group_1", senderDeviceId: "device_1" };
const epochKey = () => new EpochKeyMaterial(new Uint8Array(32).fill(7));

describe("flight alert messages", () => {
  test("opens only for the group, epoch and device it was sealed for", () => {
    const sealed = sealFlightAlert({ ...metadata, epochKey: epochKey(), message: landed });
    expect(openFlightAlert({ ...metadata, epochKey: epochKey(), sealed })).toEqual(landed);
    for (const changed of [
      { groupId: "group_2" },
      { epochId: "epoch_2" },
      { senderDeviceId: "device_2" },
    ]) {
      expect(() =>
        openFlightAlert({ ...metadata, ...changed, epochKey: epochKey(), sealed }),
      ).toThrow("Unreadable flight alert.");
    }
  });

  test("refuses a copy whose message ID was swapped for another alert's", () => {
    const sealed = sealFlightAlert({ ...metadata, epochKey: epochKey(), message: landed });
    expect(() =>
      openFlightAlert({
        ...metadata,
        epochKey: epochKey(),
        sealed: { ...sealed, messageId: "0123456789abcdef0123456789abcdef" },
      }),
    ).toThrow("Unreadable flight alert.");
  });
});
