import { describe, expect, test } from "bun:test";
import { TRPCClientError } from "@trpc/client";
import { EpochKeyUnreadableError, isPastExpiry, needsRelink, sessionEnded } from "./relink.ts";

const trpcError = (data: { code: string; httpStatus: number; reason?: string | null }) =>
  TRPCClientError.from({ error: { code: -32001, message: data.code, data } });

describe("relink triggers", () => {
  test("an ended Viewer session asks for a new link", () => {
    expect(
      needsRelink(
        trpcError({ code: "UNAUTHORIZED", httpStatus: 401, reason: "VIEWER_RELINK_NEEDED" }),
      ),
    ).toBe(true);
  });

  test("a signed-out or expired cookie asks for a new link", () => {
    expect(needsRelink(trpcError({ code: "UNAUTHORIZED", httpStatus: 401 }))).toBe(true);
  });

  test("a group's latest Epoch key that won't open asks for a new link", () => {
    expect(
      needsRelink(new EpochKeyUnreadableError([{ epochId: "epoch-1", groupId: "group-1" }])),
    ).toBe(true);
  });

  test("only a session the server already ended skips signing out", () => {
    expect(
      sessionEnded(
        trpcError({ code: "UNAUTHORIZED", httpStatus: 401, reason: "VIEWER_RELINK_NEEDED" }),
      ),
    ).toBe(true);
    expect(sessionEnded(trpcError({ code: "UNAUTHORIZED", httpStatus: 401 }))).toBe(true);
    expect(
      sessionEnded(new EpochKeyUnreadableError([{ epochId: "epoch-1", groupId: "group-1" }])),
    ).toBe(false);
    expect(sessionEnded(trpcError({ code: "INTERNAL_SERVER_ERROR", httpStatus: 500 }))).toBe(false);
  });

  test("other failures keep the keys", () => {
    expect(needsRelink(trpcError({ code: "FORBIDDEN", httpStatus: 403 }))).toBe(false);
    expect(needsRelink(trpcError({ code: "INTERNAL_SERVER_ERROR", httpStatus: 500 }))).toBe(false);
    expect(needsRelink(new TypeError("Failed to fetch"))).toBe(false);
    expect(needsRelink(null)).toBe(false);
  });

  test("the session expires at its sign-out date", () => {
    const now = new Date("2026-12-30T12:00:00.000Z");
    expect(isPastExpiry("2026-12-30T11:59:59.999Z", now)).toBe(true);
    expect(isPastExpiry("2026-12-30T12:00:00.000Z", now)).toBe(true);
    expect(isPastExpiry("2026-12-30T12:00:00.001Z", now)).toBe(false);
  });
});
