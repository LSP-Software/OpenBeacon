import { describe, expect, test } from "bun:test";
import { apiCompatibilityLevel } from "@openbeacon/shared";
import { testRedisHashSecret } from "@openbeacon/cache/testing";

Object.assign(process.env, {
  DATABASE_URL: "postgresql://localhost:5432/openbeacon",
  REDIS_URL: "redis://localhost:6379",
  REDIS_HASH_SECRET: testRedisHashSecret,
  BETTER_AUTH_SECRET: "test-secret-with-at-least-32-characters",
  BETTER_AUTH_URL: "https://api.example.com",
  VIEWER_ORIGIN: "https://viewer.example.com/",
  IMAGES_S3_ENDPOINT: "https://images-storage.example.com",
  IMAGES_S3_REGION: "us-east-1",
  IMAGES_S3_CDN_URL: "https://cdn.example.com/file",
  IMAGES_S3_ACCESS_KEY_ID: "12345678901234567890",
  IMAGES_S3_ACCESS_KEY: "12345678901234567890",
  IMAGES_S3_BUCKET_NAME: "test-bucket",
  MAP_S3_ENDPOINT: "https://map-storage.example.com",
  MAP_S3_REGION: "us-east-1",
  MAP_S3_ACCESS_KEY_ID: "test-access-key-id",
  MAP_S3_ACCESS_KEY: "test-secret-access-key",
  MAP_S3_BUCKET_NAME: "test-bucket",
});
const { app } = await import("./app.ts");

const viewer = "https://viewer.example.com";
const levelHeader = { "x-openbeacon-api-compatibility-level": String(apiCompatibilityLevel) };

const preflight = (origin: string) =>
  app.request("/api/trpc/groupMembership.list", {
    method: "OPTIONS",
    headers: {
      origin,
      "access-control-request-method": "GET",
      "access-control-request-headers":
        "content-type,x-openbeacon-device-id,x-openbeacon-api-compatibility-level",
    },
  });

describe("CORS for the web viewer", () => {
  test("lets the viewer origin send its cookie and read the API level headers", async () => {
    for (const response of [
      await app.request("/health", { headers: { origin: viewer } }),
      await app.request("/api/auth/get-session", { headers: { origin: viewer, ...levelHeader } }),
      await app.request("/api/trpc/places.fromTheFuture", {
        headers: { origin: viewer, ...levelHeader },
      }),
    ]) {
      expect(response.headers.get("access-control-allow-origin")).toBe(viewer);
      expect(response.headers.get("access-control-allow-credentials")).toBe("true");
      expect(response.headers.get("access-control-expose-headers")).toBe(
        "x-openbeacon-api-compatibility-level,x-openbeacon-min-client-api-compatibility-level",
      );
      expect(response.headers.get("vary")).toContain("Origin");
    }
  });

  test("keeps API answers out of the browser cache without changing what the viewer can read", async () => {
    for (const response of [
      await app.request("/api/trpc/places.fromTheFuture", {
        headers: { origin: viewer, ...levelHeader },
      }),
      await app.request("/api/trpc/groupMembership.list", { headers: { origin: viewer } }),
      await app.request("/api/auth/get-session", { headers: { origin: viewer, ...levelHeader } }),
    ]) {
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("access-control-allow-origin")).toBe(viewer);
      expect(response.headers.get("access-control-allow-credentials")).toBe("true");
      expect(response.headers.get("access-control-expose-headers")).toBe(
        "x-openbeacon-api-compatibility-level,x-openbeacon-min-client-api-compatibility-level",
      );
    }
  });

  test("lets the viewer read a too-old answer so it can say why", async () => {
    const response = await app.request("/api/trpc/groupMembership.list", {
      headers: { origin: viewer },
    });
    expect(response.status).toBe(426);
    expect(response.headers.get("access-control-allow-origin")).toBe(viewer);
    expect(response.headers.get("x-openbeacon-api-compatibility-level")).toBe(
      String(apiCompatibilityLevel),
    );
  });

  test("answers the viewer's preflight with its custom headers before the API level check", async () => {
    const response = await preflight(viewer);
    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-origin")).toBe(viewer);
    expect(response.headers.get("access-control-allow-credentials")).toBe("true");
    expect(response.headers.get("access-control-allow-methods")).toBe("GET,POST");
    expect(response.headers.get("access-control-allow-headers")).toBe(
      "content-type,x-openbeacon-device-id,x-openbeacon-api-compatibility-level",
    );
    expect(response.headers.get("access-control-max-age")).toBe("7200");
  });

  test("gives any other origin nothing a browser would accept", async () => {
    for (const origin of [
      "https://evil.example.com",
      "https://viewer.example.com.evil.example",
      "http://viewer.example.com",
      "https://api.example.com",
      "null",
    ]) {
      for (const response of [
        await preflight(origin),
        await app.request("/api/auth/get-session", { headers: { origin, ...levelHeader } }),
      ]) {
        expect({ origin, allowed: response.headers.get("access-control-allow-origin") }).toEqual({
          origin,
          allowed: null,
        });
      }
    }
  });
});
