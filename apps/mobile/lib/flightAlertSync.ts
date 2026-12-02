import { openFlightAlert } from "@openbeacon/encryption";
import { tryCatch } from "@openbeacon/shared";
import z from "zod";
import type { QueuedFlightAlert } from "../modules/openbeacon-tracking/index.ts";
import { type AccountRound, accountRequest, isRoundCurrent } from "./accountSession.ts";
import { alertStorageKey, alertsCursorToSave, readAlertsCursor } from "./alertStorage.ts";
import { type RouterOutputs, trpcClient } from "./api.ts";
import { resolveEpochKey } from "./epochKeys.ts";
import { FLIGHT_ALERT_FRESH_MS, flightAlertsToShow } from "./flightAlerts.ts";
import { nicknamesByGroup } from "./nicknamesByGroup.ts";
import { showEventNotice } from "./notifications.ts";
import { parseJson } from "./parseJson.ts";
import { storage } from "./storage.ts";
import { loadTrackingModule } from "./trackingModule.ts";

const SHOWN_KEPT_MS = 2 * 3_600_000;

const storageKey = (userId: string, name: string) => alertStorageKey("flightAlerts", userId, name);

const shownSchema = z.record(z.string(), z.number());

export const getFlightAlertsCursor = (userId: string) => readAlertsCursor("flightAlerts", userId);

export const applyFlightAlerts = async ({
  flightAlerts,
  groups,
  round,
}: {
  flightAlerts: NonNullable<RouterOutputs["groupTracking"]["uploadBatch"]["flightAlerts"]>;
  groups: () => Promise<RouterOutputs["groupMembership"]["list"]>;
  round: AccountRound;
}) => {
  const { userId } = round;
  const copies = [];
  const keyMissedAt: number[] = [];
  for (const alert of flightAlerts.alerts) {
    const epochKey = await tryCatch(
      resolveEpochKey({ epochId: alert.epochId, groupId: alert.groupId }),
    );
    if (!epochKey.data) {
      keyMissedAt.push(new Date(alert.receivedAt).getTime());
      continue;
    }
    const key = epochKey.data;
    const message = await tryCatch(
      Promise.resolve().then(() =>
        openFlightAlert({
          epochId: alert.epochId,
          epochKey: key,
          groupId: alert.groupId,
          sealed: alert,
          senderDeviceId: alert.senderDeviceId,
        }),
      ),
    );
    if (message.data) {
      copies.push({
        groupId: alert.groupId,
        message: message.data,
        senderUserId: alert.senderUserId,
      });
    }
  }
  if (!isRoundCurrent(round)) return;
  const now = Date.now();
  const stored = shownSchema
    .catch({})
    .parse(parseJson(storage.getString(storageKey(userId, "shown")) ?? "{}"));
  const shown = Object.fromEntries(
    Object.entries(stored).filter(([, at]) => now - at < SHOWN_KEPT_MS),
  );
  const groupList = copies.length > 0 ? ((await tryCatch(groups())).data ?? []) : [];
  const nicknamesFor = nicknamesByGroup(userId);
  const names = new Map<string, string>();
  for (const copy of copies) {
    const member = groupList
      .find(({ id }) => id === copy.groupId)
      ?.members.find((item) => item.userId === copy.senderUserId);
    if (!member) continue;
    const nickname = (await nicknamesFor(copy.groupId))[member.id]?.name;
    names.set(`${copy.groupId}|${copy.senderUserId}`, nickname ?? member.name);
  }
  const alerts = flightAlertsToShow({
    copies,
    nameOf: (senderUserId, groupId) => names.get(`${groupId}|${senderUserId}`) ?? "Someone",
    now,
    shown: new Set(Object.keys(shown)),
  });
  for (const { message } of copies) shown[message.messageId] ??= now;
  if (!isRoundCurrent(round)) return;
  storage.set(storageKey(userId, "shown"), JSON.stringify(shown));
  storage.set(
    storageKey(userId, "cursor"),
    alertsCursorToSave({
      cursor: flightAlerts.cursor,
      keyMissedAt,
      now,
      retryMs: FLIGHT_ALERT_FRESH_MS,
      served: flightAlerts.alerts.length,
    }),
  );
  for (const alert of alerts) {
    await showEventNotice({
      body: alert.body,
      groupName: groupList.find(({ id }) => id === alert.groupId)?.name ?? null,
      key: `flight:${alert.messageId}`,
      kind: "flightAlert",
      link: {
        href: { pathname: "/timeline", params: { groupId: alert.groupId, userId: alert.userId } },
        url: `openbeacon:///timeline?groupId=${encodeURIComponent(alert.groupId)}&userId=${encodeURIComponent(alert.userId)}`,
      },
      round,
      title: alert.title,
    });
  }
};

export const sendQueuedFlightAlerts = async ({
  deviceId,
  round,
}: {
  deviceId: string;
  round: AccountRound;
}) => {
  const trackingModule = await loadTrackingModule();
  if (!trackingModule) return;
  const queued = (await tryCatch(trackingModule.listQueuedFlightAlerts())).data ?? [];
  const mine = queued.filter((alert) => alert.senderDeviceId === deviceId);
  const rounds: QueuedFlightAlert[][] = [];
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
      trpcClient.flightAlerts.send.mutate(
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
    const { accepted, discarded, duplicates, expired } = sent.data;
    await trackingModule.removeFlightAlerts(
      [...accepted, ...duplicates, ...discarded, ...expired].map(({ groupId, messageId }) => ({
        groupId,
        messageId,
      })),
    );
  }
};
