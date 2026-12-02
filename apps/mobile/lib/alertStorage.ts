import { alertsCursorSchema } from "@openbeacon/schemas";
import { getBaseUrl } from "./currentServer.ts";
import { storage } from "./storage.ts";

export const alertStorageKey = (
  kind: "crashAlerts" | "driveAlerts" | "flightAlerts",
  userId: string,
  name: string,
) => `${kind}.${name}.${JSON.stringify([getBaseUrl(), userId])}`;

export const readAlertsCursor = (
  kind: "crashAlerts" | "driveAlerts" | "flightAlerts",
  userId: string,
) => {
  const parsed = alertsCursorSchema.safeParse(
    storage.getString(alertStorageKey(kind, userId, "cursor")),
  );
  return parsed.success ? parsed.data : null;
};

const SERVER_ALERTS_PAGE_SIZE = 100;

export const alertsCursorToSave = ({
  cursor,
  keyMissedAt,
  now,
  retryMs,
  served,
}: {
  cursor: string;
  keyMissedAt: readonly number[];
  now: number;
  retryMs: number;
  served: number;
}) => {
  const retrying = keyMissedAt.filter((receivedAt) => now - receivedAt < retryMs);
  return retrying.length === 0 || served >= SERVER_ALERTS_PAGE_SIZE
    ? cursor
    : `${new Date(Math.min(...retrying)).toISOString()}|`;
};
