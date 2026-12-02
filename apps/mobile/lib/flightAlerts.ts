import type { FlightAlertMessage } from "@openbeacon/encryption";
import { nearestAirport } from "@openbeacon/client-core/airports.ts";

export const FLIGHT_ALERT_FRESH_MS = 60 * 60_000;

export const flightAlertsToShow = ({
  copies,
  nameOf,
  now,
  shown,
}: {
  copies: readonly { groupId: string; message: FlightAlertMessage; senderUserId: string }[];
  nameOf: (userId: string, groupId: string) => string;
  now: number;
  shown: ReadonlySet<string>;
}) => {
  const alerts: {
    body: string | null;
    groupId: string;
    messageId: string;
    title: string;
    userId: string;
  }[] = [];
  const landedFlights = new Set(
    copies
      .filter(({ message }) => message.type === "LANDED")
      .map(({ message, senderUserId }) => `${senderUserId}|${message.flightId}`),
  );
  for (const { groupId, message, senderUserId } of copies) {
    if (
      now - message.at.time > FLIGHT_ALERT_FRESH_MS ||
      shown.has(message.messageId) ||
      alerts.some((alert) => alert.messageId === message.messageId) ||
      (message.type === "TAKEOFF" && landedFlights.has(`${senderUserId}|${message.flightId}`))
    ) {
      continue;
    }
    const name = nameOf(senderUserId, groupId);
    const from = nearestAirport(message.departure);
    if (message.type === "TAKEOFF") {
      alerts.push({
        body: null,
        groupId,
        messageId: message.messageId,
        title: from ? `${name} took off from ${from.name}` : `${name}’s flight took off`,
        userId: senderUserId,
      });
      continue;
    }
    const to = nearestAirport(message.at);
    const flewFrom = message.departure.time < message.at.time ? from : null;
    alerts.push({
      body: flewFrom ? `From ${flewFrom.name}` : null,
      groupId,
      messageId: message.messageId,
      title: to ? `${name} landed at ${to.name}` : `${name}’s flight landed`,
      userId: senderUserId,
    });
  }
  return alerts;
};
