import {
  activeCrashFor,
  type CrashIncident,
  emptyCrashInbox,
  isLateCrashAlert,
  openCrashAlerts,
  receiveCrashAlerts,
} from "@openbeacon/client-core/crashAlertInbox.ts";
import { useQueries } from "@tanstack/react-query";
import { useMemo } from "react";
import type { ViewerApi } from "./api.ts";
import type { EpochKeyResolver } from "./groups.ts";

const CRASH_ALERTS_POLL_MS = 10_000;

type OpenedCrashAlert = Awaited<ReturnType<typeof openCrashAlerts>>["opened"][number];

export const crashAlertsQuery = ({
  api,
  groupId,
  resolveEpochKey,
}: {
  api: ViewerApi;
  groupId: string;
  resolveEpochKey: EpochKeyResolver;
}) => ({
  queryKey: ["viewerCrashAlerts", groupId],
  queryFn: async () =>
    (
      await openCrashAlerts({
        alerts: (await api.crashAlerts.group.query({ groupId })).alerts,
        resolveEpochKey,
      })
    ).opened,
});

export const latestCrashes = ({
  alerts,
  now,
  selfUserId,
}: {
  alerts: readonly OpenedCrashAlert[];
  now: number;
  selfUserId: string;
}) => {
  const inbox = alerts
    .filter((alert) => alert.userId !== selfUserId)
    .toSorted((first, second) => first.receivedAt - second.receivedAt)
    .reduce(
      (current, alert) => receiveCrashAlerts(current, [alert], alert.receivedAt).inbox,
      emptyCrashInbox,
    );
  return [...new Set(inbox.incidents.map((incident) => incident.userId))].flatMap((userId) => {
    const incident = activeCrashFor(inbox, userId, now);
    return incident ? [incident] : [];
  });
};

export const crashPopups = (crashes: readonly CrashIncident[], dismissed: readonly string[]) =>
  crashes
    .filter((crash) => !crash.ok && !dismissed.includes(crash.key))
    .toSorted((first, second) => second.lastNewsAt - first.lastNewsAt);

export const dismissCrash = ({
  crashes,
  dismissed,
  key,
}: {
  crashes: readonly CrashIncident[];
  dismissed: readonly string[];
  key: string;
}) => [...dismissed.filter((item) => crashes.some((crash) => crash.key === item)), key];

export const describeCrash = ({
  incident,
  name,
  now,
  speed,
  time,
}: {
  incident: CrashIncident;
  name: string;
  now: number;
  speed: (metersPerSecond: number) => string;
  time: (ms: number) => string;
}) => {
  const crashAt = time(incident.crash.time);
  if (incident.ok) {
    return {
      body: `${time(incident.ok.at)}, after a possible crash at ${crashAt}${
        incident.placeLabel ? ` on ${incident.placeLabel}` : ""
      }`,
      help: null,
      title: `${name} says they’re OK`,
    };
  }
  const late =
    isLateCrashAlert(incident) && incident.sentAt !== null
      ? `Sent at ${time(incident.sentAt)}, after ${incident.devices[0] ?? `${name}’s phone`} had no signal. `
      : "";
  const sharing =
    incident.sharingUntil !== null && incident.sharingUntil > now
      ? ` ${name}’s phone is sharing every 10 s until ${time(incident.sharingUntil)}.`
      : "";
  return {
    body: `${late}${incident.placeLabel ? `${incident.placeLabel}, ` : ""}${speed(
      incident.crash.speedBefore,
    )} just before.${sharing}`,
    help: `OpenBeacon hasn’t contacted emergency services. Call your local emergency number if you think ${name} needs help. Crash alerts may help, but they can go off when nothing happened.`,
    title: `Possible crash at ${crashAt}`,
  };
};

const allAlerts = (results: { data: OpenedCrashAlert[] | undefined }[]) =>
  results.flatMap((result) => result.data ?? []);

export const useCrashes = ({
  api,
  groupIds,
  now,
  resolveEpochKey,
  selfUserId,
}: {
  api: ViewerApi;
  groupIds: readonly string[];
  now: number;
  resolveEpochKey: EpochKeyResolver;
  selfUserId: string;
}) => {
  const alerts = useQueries({
    queries: groupIds.map((groupId) => ({
      ...crashAlertsQuery({ api, groupId, resolveEpochKey }),
      refetchInterval: CRASH_ALERTS_POLL_MS,
    })),
    combine: allAlerts,
  });
  return useMemo(() => latestCrashes({ alerts, now, selfUserId }), [alerts, now, selfUserId]);
};
