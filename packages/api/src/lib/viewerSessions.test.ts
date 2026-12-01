import { afterEach, describe, expect, spyOn, test } from "bun:test";
import type { PrismaClient } from "@openbeacon/database";
import { viewerRequestDevice } from "./viewerSessions.ts";

const consoleError = spyOn(console, "error").mockImplementation(() => {});

afterEach(() => {
  consoleError.mockClear();
});

describe("viewerRequestDevice", () => {
  test("still answers with the phone when recording the last used time fails", async () => {
    const db = {
      userDevice: { findFirst: async () => ({ id: "phone" }) },
      $executeRaw: () => Promise.reject(new Error("The database refused the write.")),
    } as unknown as PrismaClient;

    const device = await viewerRequestDevice({
      db,
      session: { id: "viewer", userId: "sam", deviceId: "phone", lastUsedAt: null },
    });

    expect(device).toBe("phone");
    expect(consoleError).toHaveBeenCalledTimes(1);
  });
});
