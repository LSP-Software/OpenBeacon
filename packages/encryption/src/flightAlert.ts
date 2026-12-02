import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import { randomBytes } from "@noble/ciphers/utils.js";
import { decodeBase64, encodeBase64 } from "./base64.ts";
import { GROUP_EPOCH_DOMAIN_CONTEXT, XCHACHA20_NONCE_LENGTH } from "./constants.ts";
import type { EpochKeyMaterial } from "./sensitive.ts";

export const FLIGHT_ALERT_KIND = "flight" as const;
export const FLIGHT_ALERT_VERSION = 1;
export const FLIGHT_ALERT_LENGTH = 64;
export const ENCRYPTED_FLIGHT_ALERT_LENGTH = FLIGHT_ALERT_LENGTH + 16;

type FlightAlertPosition = { time: number; latitude: number; longitude: number };

export type FlightAlertMessage = {
  type: "TAKEOFF" | "LANDED";
  messageId: string;
  flightId: string;
  departure: FlightAlertPosition;
  at: FlightAlertPosition;
};

export type SealedFlightAlert = { ciphertext: string; messageId: string; nonce: string };

const TYPES = ["TAKEOFF", "LANDED"] as const;
const UINT32 = 2 ** 32;
const ID_PATTERN = /^[0-9a-f]{32}$/;
const END = 62;

const invalid = () => new Error("Invalid flight alert.");
const unreadable = () => new Error("Unreadable flight alert.");

const setUint48 = (view: DataView, offset: number, value: number) => {
  if (!Number.isSafeInteger(value) || value <= 0 || value >= 2 ** 48) throw invalid();
  view.setUint16(offset, Math.floor(value / UINT32));
  view.setUint32(offset + 2, value % UINT32);
};

const getUint48 = (view: DataView, offset: number) =>
  view.getUint16(offset) * UINT32 + view.getUint32(offset + 2);

const toE7 = (value: number, limit: number) => {
  if (!Number.isFinite(value) || Math.abs(value) > limit) throw invalid();
  return Math.round(value * 1e7);
};

const setPosition = (view: DataView, offset: number, position: FlightAlertPosition) => {
  setUint48(view, offset, position.time);
  view.setInt32(offset + 6, toE7(position.latitude, 90));
  view.setInt32(offset + 10, toE7(position.longitude, 180));
};

const getPosition = (view: DataView, offset: number) => {
  const time = getUint48(view, offset);
  const latitude = view.getInt32(offset + 6);
  const longitude = view.getInt32(offset + 10);
  if (time === 0 || Math.abs(latitude) > 900_000_000 || Math.abs(longitude) > 1_800_000_000) {
    throw invalid();
  }
  return { time, latitude: latitude / 1e7, longitude: longitude / 1e7 };
};

const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

export const encodeFlightAlert = (message: FlightAlertMessage) => {
  if (
    !ID_PATTERN.test(message.messageId) ||
    !ID_PATTERN.test(message.flightId) ||
    message.at.time < message.departure.time
  ) {
    throw invalid();
  }
  const bytes = new Uint8Array(FLIGHT_ALERT_LENGTH);
  const view = new DataView(bytes.buffer);
  view.setUint8(0, FLIGHT_ALERT_VERSION);
  view.setUint8(1, TYPES.indexOf(message.type) + 1);
  for (let index = 0; index < 16; index += 1) {
    const at = index * 2;
    view.setUint8(2 + index, Number.parseInt(message.messageId.slice(at, at + 2), 16));
    view.setUint8(18 + index, Number.parseInt(message.flightId.slice(at, at + 2), 16));
  }
  setPosition(view, 34, message.departure);
  setPosition(view, 48, message.at);
  return bytes;
};

export const decodeFlightAlert = (bytes: Uint8Array): FlightAlertMessage => {
  if (bytes.length !== FLIGHT_ALERT_LENGTH) throw invalid();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const type = TYPES[view.getUint8(1) - 1];
  if (
    view.getUint8(0) !== FLIGHT_ALERT_VERSION ||
    !type ||
    bytes.subarray(END).some((byte) => byte !== 0)
  ) {
    throw invalid();
  }
  const departure = getPosition(view, 34);
  const at = getPosition(view, 48);
  if (at.time < departure.time) throw invalid();
  return {
    type,
    messageId: hex(bytes.subarray(2, 18)),
    flightId: hex(bytes.subarray(18, 34)),
    departure,
    at,
  };
};

export const flightAlertAssociatedData = ({
  epochId,
  groupId,
  messageId,
  senderDeviceId,
}: {
  epochId: string;
  groupId: string;
  messageId: string;
  senderDeviceId: string;
}) =>
  new TextEncoder().encode(
    JSON.stringify({
      context: GROUP_EPOCH_DOMAIN_CONTEXT,
      epochId,
      groupId,
      kind: FLIGHT_ALERT_KIND,
      messageId,
      purpose: "payload",
      senderDeviceId,
    }),
  );

export const sealFlightAlert = ({
  epochId,
  epochKey,
  groupId,
  message,
  nonce = randomBytes(XCHACHA20_NONCE_LENGTH),
  senderDeviceId,
}: {
  epochId: string;
  epochKey: EpochKeyMaterial;
  groupId: string;
  message: FlightAlertMessage;
  nonce?: Uint8Array;
  senderDeviceId: string;
}): SealedFlightAlert => {
  if (nonce.length !== XCHACHA20_NONCE_LENGTH) throw new Error("Invalid nonce length.");
  const cipher = xchacha20poly1305(
    epochKey.expose(),
    nonce,
    flightAlertAssociatedData({ epochId, groupId, messageId: message.messageId, senderDeviceId }),
  );
  return {
    ciphertext: encodeBase64(cipher.encrypt(encodeFlightAlert(message))),
    messageId: message.messageId,
    nonce: encodeBase64(nonce),
  };
};

export const openFlightAlert = ({
  epochId,
  epochKey,
  groupId,
  sealed,
  senderDeviceId,
}: {
  epochId: string;
  epochKey: EpochKeyMaterial;
  groupId: string;
  sealed: SealedFlightAlert;
  senderDeviceId: string;
}) => {
  let message: FlightAlertMessage;
  try {
    const cipher = xchacha20poly1305(
      epochKey.expose(),
      decodeBase64(sealed.nonce),
      flightAlertAssociatedData({ epochId, groupId, messageId: sealed.messageId, senderDeviceId }),
    );
    message = decodeFlightAlert(cipher.decrypt(decodeBase64(sealed.ciphertext)));
  } catch {
    throw unreadable();
  }
  if (message.messageId !== sealed.messageId) throw unreadable();
  return message;
};
