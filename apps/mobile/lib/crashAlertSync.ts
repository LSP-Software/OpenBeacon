import { tryCatch } from "@openbeacon/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getCalendars } from "expo-localization";
import { useEffect, useState, useSyncExternalStore } from "react";
import z from "zod";
import type { QueuedCrashAlert } from "../modules/openbeacon-tracking/index.ts";
import { type AccountRound, accountRequest, isRoundCurrent } from "./accountSession.ts";
import { alertStorageKey, alertsCursorToSave, readAlertsCursor } from "./alertStorage.ts";
import { type RouterOutputs, trpcClient } from "./api.ts";
import {
  activeCrashFor,
  CRASH_ALERT_FRESH_MS,
  type CrashInbox,
  describeCrashNotice,
  emptyCrashInbox,
  forgetOldCrashAlerts,
  openCrashAlerts,
  receiveCrashAlerts,
} from "@openbeacon/client-core/crashAlertInbox.ts";
import { resolveEpochKey } from "./epochKeys.ts";
import { nicknamesByGroup } from "./nicknamesByGroup.ts";
import { parseJson } from "./parseJson.ts";
import { storage } from "./storage.ts";
import { storedUnits } from "./storedUnits.ts";
import {
  formatTimelineClock,
  localeUses24HourClock,
} from "@openbeacon/client-core/timelineClock.ts";
import { loadTrackingModule } from "./trackingModule.ts";
import { formatSpeed } from "@openbeacon/client-core/units.ts";

type ReceivedCrashAlerts = NonNullable<
  RouterOutputs["groupTracking"]["uploadBatch"]["crashAlerts"]
>;

const incidentSchema = z.object({
  key: z.string(),
  userId: z.string(),
  alertIds: z.array(z.string()),
  messageIds: z.array(z.string()),
  groupIds: z.array(z.string()),
  devices: z.array(z.string()),
  crash: z.object({
    time: z.number(),
    latitude: z.number(),
    longitude: z.number(),
    speedBefore: z.number(),
  }),
  placeLabel: z.string().nullable(),
  sharingUntil: z.number().nullable(),
  sentAt: z.number().nullable(),
  lastNewsAt: z.number(),
  ok: z.object({ at: z.number() }).nullable(),
});
const inboxSchema = z.object({ incidents: z.array(incidentSchema) });

const storageKey = (userId: string, name: string) => alertStorageKey("crashAlerts", userId, name);

const listeners = new Set<() => void>();

const readInbox = (userId: string): CrashInbox => {
  const raw = storage.getString(storageKey(userId, "inbox"));
  const parsed = inboxSchema.safeParse(raw === undefined ? undefined : parseJson(raw));
  return parsed.success ? parsed.data : emptyCrashInbox;
};

export const getCrashAlertsCursor = (userId: string) => readAlertsCursor("crashAlerts", userId);

export const crashWords = (name: (userId: string) => string) => ({
  name,
  speed: (metersPerSecond: number) => formatSpeed(metersPerSecond, storedUnits().speed),
  time: (ms: number) =>
    formatTimelineClock(ms, getCalendars()[0]?.uses24hourClock ?? localeUses24HourClock()),
});

export const applyCrashAlerts = async ({
  crashAlerts,
  groups,
  round,
}: {
  crashAlerts: ReceivedCrashAlerts;
  groups: () => Promise<RouterOutputs["groupMembership"]["list"]>;
  round: AccountRound;
}) => {
  const { userId } = round;
  const { keyMissedAt, opened } = await openCrashAlerts({
    alerts: crashAlerts.alerts,
    resolveEpochKey,
  });
  if (!isRoundCurrent(round)) return;
  const now = Date.now();
  const { inbox, notices } = receiveCrashAlerts(
    forgetOldCrashAlerts(readInbox(userId), now),
    opened,
    now,
  );
  storage.set(storageKey(userId, "inbox"), JSON.stringify(inbox));
  storage.set(
    storageKey(userId, "cursor"),
    alertsCursorToSave({
      cursor: crashAlerts.cursor,
      keyMissedAt,
      now,
      retryMs: CRASH_ALERT_FRESH_MS,
      served: crashAlerts.alerts.length,
    }),
  );
  for (const listener of listeners) listener();
  if (!crashAlerts.notify || notices.length === 0) return;
  const groupList = (await tryCatch(groups())).data ?? [];
  const nicknamesFor = nicknamesByGroup(userId);
  const names = new Map<string, string>();
  for (const { incident } of notices) {
    for (const groupId of incident.groupIds) {
      const member = groupList
        .find(({ id }) => id === groupId)
        ?.members.find((item) => item.userId === incident.userId);
      if (!member) continue;
      const nickname = (await nicknamesFor(groupId))[member.id]?.name;
      names.set(incident.userId, nickname ?? member.name);
      break;
    }
  }
  const trackingModule = await loadTrackingModule();
  if (!trackingModule || !isRoundCurrent(round)) return;
  const words = crashWords((id) => names.get(id) ?? "Someone");
  for (const notice of notices) {
    const text = describeCrashNotice(notice.incident, words, notice.kind);
    await tryCatch(
      Promise.resolve().then(() =>
        trackingModule.showCrashAlertNotice(
          notice.kind,
          notice.key,
          text.title,
          text.body,
          `openbeacon:///map?crashUserId=${encodeURIComponent(notice.incident.userId)}`,
        ),
      ),
    );
  }
};

const sendWaitingCrashAlerts = async ({
  deviceId,
  round,
  trackingModule,
}: {
  deviceId: string;
  round: AccountRound;
  trackingModule: NonNullable<Awaited<ReturnType<typeof loadTrackingModule>>>;
}) => {
  const queued = (await tryCatch(trackingModule.listQueuedCrashAlerts())).data ?? [];
  const mine = queued.filter((alert) => alert.senderDeviceId === deviceId);
  const pair = ({ groupId, messageId }: Pick<QueuedCrashAlert, "groupId" | "messageId">) => ({
    groupId,
    messageId,
  });
  const rounds: QueuedCrashAlert[][] = [];
  const seen = new Map<string, number>();
  for (const alert of mine) {
    const index = seen.get(alert.groupId) ?? 0;
    seen.set(alert.groupId, index + 1);
    rounds[index] = [...(rounds[index] ?? []), alert];
  }
  const sends = rounds.flatMap((alerts) =>
    Array.from({ length: Math.ceil(alerts.length / 20) }, (_, chunk) =>
      alerts.slice(chunk * 20, chunk * 20 + 20),
    ),
  );
  for (const copies of sends) {
    const sent = await tryCatch(
      trpcClient.crashAlerts.send.mutate(
        {
          copies: copies.map(({ ciphertext, epochId, groupId, messageId, nonce }) => ({
            ciphertext,
            epochId,
            groupId,
            messageId,
            nonce,
          })),
        },
        accountRequest(round),
      ),
    );
    if (sent.error) return;
    const { accepted, discarded, duplicates, expired, receivedAt } = sent.data;
    await trackingModule.markCrashAlertsSent(
      [...accepted, ...duplicates].map(pair),
      new Date(receivedAt).getTime(),
    );
    if (discarded.length + expired.length > 0) {
      await trackingModule.dropCrashAlerts([...discarded, ...expired].map(pair));
    }
  }
};

export const sendQueuedCrashAlerts = async ({
  deviceId,
  round,
}: {
  deviceId: string;
  round: AccountRound;
}) => {
  const trackingModule = await loadTrackingModule();
  if (!trackingModule) return;
  await sendWaitingCrashAlerts({ deviceId, round, trackingModule });
  const heldOks = ((await tryCatch(trackingModule.listHeldCrashOks())).data ?? []).filter(
    ({ senderDeviceId }) => senderDeviceId === deviceId,
  );
  // Together, so a slow server holds up the uploads after this for one request's time limit at most.
  const stored = new Map(
    await Promise.all(
      [...new Set(heldOks.map(({ groupId }) => groupId))].map(async (groupId) => {
        const group = await tryCatch(
          trpcClient.crashAlerts.group.query({ groupId }, accountRequest(round)),
        );
        return [groupId, group.data?.alerts ?? []] as const;
      }),
    ),
  );
  let released = false;
  for (const { alertId, groupId } of heldOks) {
    const crash = stored.get(groupId)?.find(({ messageId }) => messageId === alertId);
    if (!crash) continue;
    await trackingModule.markCrashAlertsSent(
      [{ groupId, messageId: alertId }],
      new Date(crash.receivedAt).getTime(),
    );
    released = true;
  }
  if (released) await sendWaitingCrashAlerts({ deviceId, round, trackingModule });
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const useActiveCrash = (viewerId: string | undefined, personId: string | null) => {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const raw = useSyncExternalStore(subscribe, () =>
    viewerId ? (storage.getString(storageKey(viewerId, "inbox")) ?? null) : null,
  );
  if (!viewerId || !personId || raw === null) return null;
  return activeCrashFor(readInbox(viewerId), personId, now);
};

export const useGroupCrashAlerts = ({
  enabled,
  groupId,
  userId,
}: {
  enabled: boolean;
  groupId: string;
  userId: string | undefined;
}) => {
  const queryClient = useQueryClient();
  const inbox = useSyncExternalStore(subscribe, () =>
    userId ? (storage.getString(storageKey(userId, "inbox")) ?? null) : null,
  );
  useEffect(() => {
    void inbox;
    void queryClient.invalidateQueries(
      { queryKey: ["groupCrashAlerts", groupId, userId] },
      { cancelRefetch: false },
    );
  }, [groupId, inbox, queryClient, userId]);
  return (
    useQuery({
      queryKey: ["groupCrashAlerts", groupId, userId],
      queryFn: async () =>
        (
          await openCrashAlerts({
            alerts: (await trpcClient.crashAlerts.group.query({ groupId })).alerts,
            resolveEpochKey,
          })
        ).opened,
      enabled: enabled && userId !== undefined,
    }).data ?? []
  );
};
