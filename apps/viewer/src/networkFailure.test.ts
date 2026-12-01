import { describe, expect, test } from "bun:test";
import { TRPCClientError } from "@trpc/client";
import { isNetworkFailure } from "./networkFailure.ts";

describe("network failures", () => {
  test("a request that never reached the server is a network failure", () => {
    expect(isNetworkFailure(TRPCClientError.from(new TypeError("Failed to fetch")))).toBe(true);
  });

  test("an answer from the server is not", () => {
    const answered = (code: string, httpStatus: number) =>
      TRPCClientError.from({ error: { code: -32000, data: { code, httpStatus }, message: code } });
    expect(isNetworkFailure(answered("TOO_MANY_REQUESTS", 429))).toBe(false);
    expect(isNetworkFailure(answered("INTERNAL_SERVER_ERROR", 500))).toBe(false);
    expect(isNetworkFailure(TRPCClientError.from(new SyntaxError("Unexpected token <")))).toBe(
      false,
    );
  });

  test("a failure to open the groups is not", () => {
    expect(isNetworkFailure(new Error("Couldn't decrypt"))).toBe(false);
    expect(isNetworkFailure(null)).toBe(false);
  });
});
