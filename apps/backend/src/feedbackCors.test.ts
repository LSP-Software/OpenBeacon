import { expect, test } from "bun:test";
import { apiCompatibilityLevel, apiCompatibilityLevelHeader } from "@openbeacon/shared";
import { testRedisHashSecret } from "@openbeacon/cache/testing";

Object.assign(process.env, {
  DATABASE_URL: "postgresql://localhost:5432/openbeacon",
  REDIS_URL: "redis://localhost:6379",
  REDIS_HASH_SECRET: testRedisHashSecret,
  BETTER_AUTH_SECRET: "test-secret-with-at-least-32-characters",
  BETTER_AUTH_URL: "https://api.example.com",
  SELF_HOSTED: "false",
  VIEWER_ORIGIN: "https://viewer.example.com",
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

const origins = ["https://beacon.example.org", "https://viewer.example.com"];

test("any web viewer can send the hosted service feedback, never with cookies", async () => {
  for (const origin of origins) {
    const preflight = await app.request("/api/trpc/feedback.submit", {
      method: "OPTIONS",
      headers: {
        origin,
        "access-control-request-method": "POST",
        "access-control-request-headers": `content-type,${apiCompatibilityLevelHeader}`,
      },
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-methods")).toBe("POST");
    const tooOld = await app.request("/api/trpc/feedback.submit", {
      method: "POST",
      headers: { origin },
    });
    expect(tooOld.status).toBe(426);
    for (const response of [preflight, tooOld]) {
      expect(response.headers.get("access-control-allow-origin")).toBe("*");
      expect(response.headers.get("access-control-allow-credentials")).toBeNull();
    }
  }
});

test("other origins can't reach anything else, even batched with feedback", async () => {
  for (const path of [
    "/api/auth/get-session",
    "/api/trpc/groupMembership.list",
    "/api/trpc/feedback.submit,groupMembership.list?batch=1",
  ]) {
    const response = await app.request(path, {
      headers: {
        origin: "https://beacon.example.org",
        [apiCompatibilityLevelHeader]: String(apiCompatibilityLevel),
      },
    });
    expect(response.headers.get("access-control-allow-origin")).toBeNull();
  }
});
