import { describe, expect, test } from "bun:test";
import type { CrashAlertMessage } from "@openbeacon/encryption";
import { crashPopups, describeCrash, dismissCrash, latestCrashes } from "./crashAlerts.ts";

const minute = 60_000;
const crashAt = Date.UTC(2026, 11, 1, 18, 4);
const time = (ms: number) => {
  const date = new Date(ms);
  return `${String(date.getUTCHours()).padStart(2, "0")}:${String(date.getUTCMinutes()).padStart(2, "0")}`;
};

const crash = (alertId: string, at = crashAt): CrashAlertMessage => ({
  type: "CRASH",
  messageId: alertId,
  alertId,
  crash: { time: at, latitude: 51.65, longitude: -0.2, speedBefore: 18.78 },
  sharingUntil: at + 16 * minute,
  okAt: null,
  placeLabel: "Barnet Lane",
});

const ok = (alertId: string, okAt: number): CrashAlertMessage => ({
  ...crash(alertId),
  type: "OK",
  messageId: `${alertId}-ok`,
  okAt,
});

const received = (
  message: CrashAlertMessage,
  receivedAt: number,
  { groupId = "family", userId = "bob" } = {},
) => ({ deviceName: "Bob's Phone", groupId, message, receivedAt, userId });

const popupsAt = ({
  alerts,
  dismissed = [],
  now,
}: {
  alerts: ReturnType<typeof received>[];
  dismissed?: string[];
  now: number;
}) => crashPopups(latestCrashes({ alerts, now, selfUserId: "alice" }), dismissed);

describe("web viewer Crash alerts", () => {
  test("show an alert from another member until it's two hours old", () => {
    const alerts = [received(crash("a1"), crashAt + 10_000)];
    expect(popupsAt({ alerts, now: crashAt + minute }).map((item) => item.userId)).toEqual(["bob"]);
    expect(popupsAt({ alerts, now: crashAt + 10_000 + 2 * 60 * minute + 1 })).toEqual([]);
  });

  test("keep a late alert for two hours after it arrives, not after the crash", () => {
    const arrived = crashAt + 130 * minute;
    const alerts = [received(crash("a1"), arrived)];
    expect(popupsAt({ alerts, now: arrived + 20 * minute }).map((item) => item.key)).toEqual([
      "bob:a1",
    ]);
    expect(popupsAt({ alerts, now: arrived + 2 * 60 * minute + 1 })).toEqual([]);
  });

  test("keep saying the person is OK for two hours after the I'm OK arrives", () => {
    const okAt = crashAt + 30 * minute;
    const alerts = [received(crash("a1"), crashAt + 10_000), received(ok("a1", okAt), okAt)];
    const later = latestCrashes({ alerts, now: crashAt + 140 * minute, selfUserId: "alice" });
    expect(later.map((item) => item.ok)).toEqual([{ at: okAt }]);
  });

  test("never show the viewer's own alert", () => {
    const alerts = [received(crash("a1"), crashAt + 10_000, { userId: "alice" })];
    expect(popupsAt({ alerts, now: crashAt + minute })).toEqual([]);
  });

  test("clear the alert once I'm OK arrives, whatever order the server lists them in", () => {
    const alerts = [
      received(ok("a1", crashAt + 2 * minute), crashAt + 2 * minute),
      received(crash("a1"), crashAt + 10_000),
    ];
    const latest = latestCrashes({ alerts, now: crashAt + 3 * minute, selfUserId: "alice" });
    expect(latest).toHaveLength(1);
    expect(latest[0]?.ok).toEqual({ at: crashAt + 2 * minute });
    expect(crashPopups(latest, [])).toEqual([]);
  });

  test("merge one crash sent to two groups into one alert", () => {
    const alerts = [
      received(crash("a1"), crashAt + 10_000, { groupId: "family" }),
      received(crash("a1"), crashAt + 10_000, { groupId: "football" }),
    ];
    const shown = popupsAt({ alerts, now: crashAt + minute });
    expect(shown).toHaveLength(1);
    expect(shown[0]?.groupIds).toEqual(["family", "football"]);
  });

  test("keep a dismissed alert hidden but show a new alert from the same person", () => {
    const first = [received(crash("a1"), crashAt + 10_000)];
    const now = crashAt + minute;
    const [shown] = popupsAt({ alerts: first, now });
    if (!shown) throw new Error("Expected the first alert to show.");
    const dismissed = dismissCrash({
      crashes: latestCrashes({ alerts: first, now, selfUserId: "alice" }),
      dismissed: [],
      key: shown.key,
    });
    expect(popupsAt({ alerts: first, dismissed, now })).toEqual([]);

    const later = crashAt + 30 * minute;
    const both = [...first, received(crash("a2", later), later + 10_000)];
    expect(
      popupsAt({ alerts: both, dismissed, now: later + minute }).map((item) => item.key),
    ).toEqual(["bob:a2"]);
  });

  test("forget dismissals of alerts that are no longer listed", () => {
    const now = crashAt + minute;
    const crashes = latestCrashes({
      alerts: [received(crash("a2"), crashAt + 10_000)],
      now,
      selfUserId: "alice",
    });
    expect(dismissCrash({ crashes, dismissed: ["bob:a1"], key: "bob:a2" })).toEqual(["bob:a2"]);
  });

  test("describe the alert in the app's words", () => {
    const [incident] = latestCrashes({
      alerts: [received(crash("a1"), crashAt + 10_000)],
      now: crashAt + minute,
      selfUserId: "alice",
    });
    if (!incident) throw new Error("Expected an alert.");
    const words = { speed: (mps: number) => `${Math.round(mps * 2.237)} mph`, time };
    expect(describeCrash({ ...words, incident, name: "Bob", now: crashAt + minute })).toEqual({
      body: "Barnet Lane, 42 mph just before. Bob’s phone is sharing every 10 s until 18:20.",
      help: "OpenBeacon hasn’t contacted emergency services. Call your local emergency number if you think Bob needs help. Crash alerts may help, but they can go off when nothing happened.",
      title: "Possible crash at 18:04",
    });
    expect(
      describeCrash({
        ...words,
        incident: { ...incident, ok: { at: crashAt + 5 * minute } },
        name: "Bob",
        now: crashAt + 6 * minute,
      }),
    ).toEqual({
      body: "18:09, after a possible crash at 18:04 on Barnet Lane",
      help: null,
      title: "Bob says they’re OK",
    });
  });
});
