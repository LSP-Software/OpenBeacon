import { describe, expect, test } from "bun:test";
import { TRPCClientError } from "@trpc/client";
import { createViewerTrackingDeps } from "./liveTracking.ts";
import { needsRelink } from "./relink.ts";

const signedOut = () =>
  TRPCClientError.from({
    error: {
      code: -32001,
      message: "UNAUTHORIZED",
      data: { code: "UNAUTHORIZED", httpStatus: 401 },
    },
  });

const signal = new AbortController().signal;

const deps = (failWith: unknown) => {
  const reported: unknown[] = [];
  const seenGroups: unknown[] = [];
  const created = createViewerTrackingDeps({
    getLatest: async () => {
      throw failWith;
    },
    listGroups: async () => {
      if (failWith) throw failWith;
      return [];
    },
    onGroups: (groups) => seenGroups.push(groups),
    poll: async () => {
      throw failWith;
    },
    reportError: (error) => reported.push(error),
    resolveEpochKey: async () => null,
  });
  return { created, reported, seenGroups };
};

describe("web viewer polling", () => {
  test("a phone-side sign-out seen while polling is reported so the viewer relinks", async () => {
    const error = signedOut();
    const { created, reported } = deps(error);
    await expect(created.listGroups(signal)).rejects.toBe(error);
    await expect(created.getLatest("group-1", signal)).rejects.toBe(error);
    await expect(
      created.poll({ cursor: null, groupId: "group-1", limit: 100 }, signal),
    ).rejects.toBe(error);
    expect(reported).toEqual([error, error, error]);
    expect(reported.every(needsRelink)).toBe(true);
  });

  test("each membership poll refreshes the groups the screens read", async () => {
    const { created, reported, seenGroups } = deps(null);
    await created.listGroups(signal);
    expect(seenGroups).toEqual([[]]);
    expect(reported).toEqual([]);
  });
});
