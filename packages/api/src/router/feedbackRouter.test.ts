import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { OpenBeaconCache } from "@openbeacon/cache";
import { FakeRedis, testRedisHashSecret } from "@openbeacon/cache/testing";
import { FEEDBACK_MESSAGE_MAX_LENGTH } from "@openbeacon/schemas";
import { appRouter } from "../root.ts";

class TestCache extends OpenBeaconCache {
  protected override createRedisClient(): FakeRedis {
    return new FakeRedis();
  }
}

const createCaller = ({
  create,
  session,
  selfHosted = false,
  feedbackWebhookUrl = null,
  cache = new TestCache({
    redisUrl: "redis://localhost:6379",
    hashSecret: testRedisHashSecret,
    now: () => 0,
  }),
}: {
  create: ReturnType<typeof mock>;
  session: { user: { id: string; email: string } } | null;
  selfHosted?: boolean;
  feedbackWebhookUrl?: string | null;
  cache?: TestCache;
}) =>
  appRouter.createCaller({
    cache,
    serverVersion: "9.9.9",
    serverName: "Hosted",
    selfHosted,
    feedbackWebhookUrl,
    db: { feedback: { create } },
    session,
  } as unknown as Parameters<typeof appRouter.createCaller>[0]);

const webhookUrl = "https://discord.com/api/webhooks/1/token";

const captureConsole = () => {
  const output: unknown[][] = [];
  const { promise: written, resolve } = Promise.withResolvers<void>();
  const record = (...args: unknown[]) => {
    output.push(args);
    if (String(args[0]).startsWith("[feedback]")) resolve();
  };
  spyOn(console, "log").mockImplementation(record);
  spyOn(console, "error").mockImplementation(record);
  return {
    output,
    written,
    feedbackLogs: () => output.filter(([message]) => String(message).startsWith("[feedback]")),
  };
};

describe("feedback", () => {
  afterEach(() => {
    mock.restore();
  });

  test("accepts feedback without a session so self-hosted users can reach OpenBeacon", async () => {
    const create = mock(async () => ({}));
    const caller = createCaller({ create, session: null });

    await caller.feedback.submit({
      message: "  hello  ",
      androidVersion: " 15 ",
      appVersion: " 1.2.3 ",
      maplibreVersion: " 10.4.2 ",
      mapVersion: " 2026-11-01 (b) ",
      serverVersion: " 0.1.1 ",
      source: "WEB_VIEWER",
    });
    await caller.feedback.submit({ message: "follow up", email: "user@example.com" });

    expect(create.mock.calls).toEqual([
      [
        {
          data: {
            message: "hello",
            email: null,
            androidVersion: "15",
            appVersion: "1.2.3",
            maplibreVersion: "10.4.2",
            mapVersion: "2026-11-01 (b)",
            serverVersion: "0.1.1",
            source: "WEB_VIEWER",
          },
          select: { id: true },
        },
      ],
      [
        {
          data: {
            message: "follow up",
            email: "user@example.com",
            androidVersion: null,
            appVersion: null,
            maplibreVersion: null,
            mapVersion: null,
            serverVersion: null,
            source: null,
          },
          select: { id: true },
        },
      ],
    ]);
  });

  test("never links feedback to the hosted session or uses the hosted server version", async () => {
    const create = mock(async () => ({}));
    const caller = createCaller({
      create,
      session: { user: { id: "user-1", email: "hosted@example.com" } },
    });

    await caller.feedback.submit({ message: "hello" });

    expect(create.mock.calls).toEqual([
      [
        {
          data: {
            message: "hello",
            email: null,
            androidVersion: null,
            appVersion: null,
            maplibreVersion: null,
            mapVersion: null,
            serverVersion: null,
            source: null,
          },
          select: { id: true },
        },
      ],
    ]);
  });

  test("rejects invalid input", async () => {
    const create = mock(async () => ({}));
    const caller = createCaller({ create, session: null });

    await expect(caller.feedback.submit({ message: "  " })).rejects.toThrow();
    await expect(
      caller.feedback.submit({ message: "a".repeat(FEEDBACK_MESSAGE_MAX_LENGTH + 1) }),
    ).rejects.toThrow();
    await expect(caller.feedback.submit({ message: "hi", androidVersion: " " })).rejects.toThrow();
    await expect(
      caller.feedback.submit({ message: "hi", email: "not-an-email" }),
    ).rejects.toThrow();
    expect(create).not.toHaveBeenCalled();
  });

  test("rejects feedback on self-hosted servers so it only reaches OpenBeacon", async () => {
    const create = mock(async () => ({}));
    const caller = createCaller({ create, session: null, selfHosted: true });

    await expect(caller.feedback.submit({ message: "hello" })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    expect(create).not.toHaveBeenCalled();
  });

  test("allows 30 submissions every 10 minutes across the whole server, whoever sends them", async () => {
    const create = mock(async () => ({}));
    let nowMs = 0;
    const cache = new TestCache({
      redisUrl: "redis://localhost:6379",
      hashSecret: testRedisHashSecret,
      now: () => nowMs,
    });
    const callers = [
      createCaller({ create, session: null, cache }),
      createCaller({
        create,
        session: { user: { id: "user-1", email: "user@example.com" } },
        cache,
      }),
    ];

    for (let attempt = 0; attempt < 30; attempt++) {
      await callers[attempt % 2]?.feedback.submit({ message: `message ${attempt}` });
    }
    for (const caller of callers) {
      await expect(caller.feedback.submit({ message: "one too many" })).rejects.toMatchObject({
        code: "TOO_MANY_REQUESTS",
      });
    }
    expect(create).toHaveBeenCalledTimes(30);

    nowMs = 10 * 60 * 1000;
    await expect(callers[0]?.feedback.submit({ message: "later" })).resolves.toBeUndefined();
  }, 30_000);

  test("alerts Discord in the background without sharing the message or email", async () => {
    const logs = captureConsole();
    const fetchMock = spyOn(globalThis, "fetch").mockResolvedValue(new Response(null));
    const create = mock(async () => ({ id: "feedback-1" }));
    const caller = createCaller({ create, session: null, feedbackWebhookUrl: webhookUrl });

    await caller.feedback.submit({
      message: "secret @everyone",
      email: "user@example.com",
      source: "WEB_VIEWER",
    });
    await logs.written;

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe(webhookUrl);
    expect(init?.redirect).toBe("error");
    const body = String(init?.body);
    expect(JSON.parse(body)).toEqual({
      content: "New web viewer feedback `feedback-1` (contact email included)",
      allowed_mentions: { parse: [] },
    });
    expect(body).not.toContain("secret");
    expect(body).not.toContain("user@example.com");
    expect(logs.feedbackLogs()).toEqual([
      ["[feedback] Discord feedback webhook called", { feedbackId: "feedback-1" }],
    ]);
  });

  test.each([
    {
      name: "rejects",
      respond: () =>
        Promise.reject(new DOMException(`Request to ${webhookUrl} timed out`, "TimeoutError")),
      status: null,
      error: "TimeoutError",
    },
    {
      name: "responds with an error status",
      respond: async () => new Response(`bad ${webhookUrl}`, { status: 429 }),
      status: 429,
      error: null,
    },
  ])(
    "still accepts feedback and logs without the webhook token when Discord $name",
    async ({ respond, status, error }) => {
      const logs = captureConsole();
      spyOn(globalThis, "fetch").mockImplementation(respond);
      const create = mock(async () => ({ id: "feedback-1" }));
      const caller = createCaller({ create, session: null, feedbackWebhookUrl: webhookUrl });

      await caller.feedback.submit({ message: "hello" });
      await logs.written;

      expect(create).toHaveBeenCalledTimes(1);
      expect(logs.feedbackLogs()).toEqual([
        ["[feedback] Discord feedback webhook failed", { feedbackId: "feedback-1", status, error }],
      ]);
      expect(Bun.inspect(logs.output)).not.toContain("token");
    },
  );

  test("does not wait for Discord before accepting feedback", async () => {
    const logs = captureConsole();
    spyOn(globalThis, "fetch").mockImplementation(() => new Promise<Response>(() => {}));
    const create = mock(async () => ({ id: "feedback-1" }));
    const caller = createCaller({ create, session: null, feedbackWebhookUrl: webhookUrl });

    await caller.feedback.submit({ message: "hello" });

    expect(create).toHaveBeenCalledTimes(1);
    expect(logs.feedbackLogs()).toEqual([]);
  });

  test("sends no alert when no webhook is configured", async () => {
    const fetchMock = spyOn(globalThis, "fetch");
    const create = mock(async () => ({ id: "feedback-1" }));
    const caller = createCaller({ create, session: null });

    await caller.feedback.submit({ message: "hello" });

    expect(fetchMock).not.toHaveBeenCalled();
  });
});
