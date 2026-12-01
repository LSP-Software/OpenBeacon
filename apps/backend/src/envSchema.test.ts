import { expect, test } from "bun:test";
import { envSchema } from "./envSchema.ts";

test("treats a backend as self-hosted unless SELF_HOSTED is explicitly false", () => {
  expect(envSchema.SELF_HOSTED.parse(undefined)).toBe(true);
  expect(envSchema.SELF_HOSTED.parse("")).toBe(true);
  expect(envSchema.SELF_HOSTED.parse("true")).toBe(true);
  expect(envSchema.SELF_HOSTED.parse("false")).toBe(false);
  expect(envSchema.SELF_HOSTED.safeParse("maybe").success).toBe(false);
});

test("only accepts a Discord webhook URL for feedback alerts and treats empty as unset", () => {
  const schema = envSchema.DISCORD_FEEDBACK_WEBHOOK_URL;
  expect(schema.parse(undefined)).toBeUndefined();
  expect(schema.parse("")).toBeUndefined();
  for (const url of [
    "https://discord.com/api/webhooks/1/token",
    "https://discordapp.com/api/webhooks/1/token",
    "https://ptb.discord.com/api/webhooks/1/token",
    "https://canary.discord.com/api/webhooks/1/token",
  ]) {
    expect(schema.parse(url)).toBe(url);
  }
  for (const url of [
    "http://discord.com/api/webhooks/1/token",
    "https://example.com/api/webhooks/1/token",
    "https://discord.com.evil.test/api/webhooks/1/token",
    "https://evil.discord.com/api/webhooks/1/token",
    "https://discord.com/api/other/1/token",
    "https://discord.com/webhooks/1/token",
    "https://user:pass@discord.com/api/webhooks/1/token",
    "https://user@discord.com/api/webhooks/1/token",
    "https://discord.com:8443/api/webhooks/1/token",
    "not a url",
  ]) {
    expect(schema.safeParse(url).success).toBe(false);
  }
});

test("does not echo the Discord webhook URL in validation errors", () => {
  const secret = "https://example.com/api/webhooks/1/secret-token";
  const result = envSchema.DISCORD_FEEDBACK_WEBHOOK_URL.safeParse(secret);
  expect(result.success).toBe(false);
  expect(JSON.stringify(result.error?.issues)).not.toContain("secret-token");
});

test("treats a missing, blank or over-long CLIENT_UPDATE_MESSAGE as unset without failing", () => {
  const schema = envSchema.CLIENT_UPDATE_MESSAGE;
  expect(schema.parse(undefined)).toBeUndefined();
  expect(schema.parse("")).toBeUndefined();
  expect(schema.parse("   ")).toBeUndefined();
  expect(schema.parse(42)).toBeUndefined();
  expect(schema.parse("x".repeat(281))).toBeUndefined();
  expect(schema.parse(` ${"x".repeat(280)} `)).toBe("x".repeat(280));
  expect(schema.parse(" Update from the Play Store. ")).toBe("Update from the Play Store.");
});

test("keeps only the origin of VIEWER_ORIGIN and treats blank as unset", () => {
  const schema = envSchema.VIEWER_ORIGIN;
  expect(schema.parse(undefined)).toBeUndefined();
  expect(schema.parse("")).toBeUndefined();
  expect(schema.parse("https://Viewer.OpenBeacon.net/")).toBe("https://viewer.openbeacon.net");
  expect(schema.parse("https://viewer.example:8443")).toBe("https://viewer.example:8443");
  expect(() => schema.parse("ftp://viewer.example")).toThrow();
});

test("takes VIEWER_ORIGIN only as one exact https origin, or http on a localhost address", () => {
  const schema = envSchema.VIEWER_ORIGIN;
  for (const origin of [
    "http://localhost:5173",
    "http://viewer.localhost",
    "http://127.0.0.1:5173",
    "http://[::1]:5173",
    "https://192.168.1.20:8443",
  ]) {
    expect({ origin, valid: schema.safeParse(origin).success }).toEqual({ origin, valid: true });
  }
  for (const origin of [
    "https://*.example.com",
    "https://*",
    "https://%2A.example.com",
    "https://viewer.example.com/viewer",
    "https://viewer.example:8443/path",
    "https://viewer.example.com/?tab=map",
    "https://viewer.example.com/#map",
    "https://user:password@viewer.example.com",
    "http://viewer.example.com",
    "http://192.168.1.20:5173",
  ]) {
    expect({ origin, valid: schema.safeParse(origin).success }).toEqual({ origin, valid: false });
  }
  expect(schema.safeParse("https://*.example.com").error?.issues[0]?.message).toBe(
    "VIEWER_ORIGIN must be an origin such as https://viewer.example.com, with no path or wildcard",
  );
  expect(schema.safeParse("http://viewer.example.com").error?.issues[0]?.message).toBe(
    "VIEWER_ORIGIN must use https unless it's a localhost address",
  );
});

test("refuses a VIEWER_ORIGIN that isn't a URL with a message instead of throwing", () => {
  for (const origin of ["viewer.example.com", "not a url", "https://", " "]) {
    expect({
      origin,
      message: envSchema.VIEWER_ORIGIN.safeParse(origin).error?.issues[0]?.message,
    }).toEqual({ origin, message: "Invalid URL" });
  }
});

test("listens on an IPv4 or IPv6 address", () => {
  const schema = envSchema.OPENBEACON_API_HOSTNAME;
  expect(schema.parse(undefined)).toBe("0.0.0.0");
  for (const address of ["0.0.0.0", "127.0.0.1", "::", "::1"]) {
    expect(schema.parse(address)).toBe(address);
  }
  for (const address of ["localhost", "999.0.0.1", ""]) {
    expect(schema.safeParse(address).success).toBe(false);
  }
});
