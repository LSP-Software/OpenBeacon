import { describe, expect, test } from "bun:test";
import { describeBrowser } from "./describeBrowser.ts";

describe("describeBrowser", () => {
  test.each([
    [
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      "Chrome on Windows",
    ],
    [
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
      "Edge on Windows",
    ],
    [
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15",
      "Safari on macOS",
    ],
    ["Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0", "Firefox on Linux"],
    [
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1",
      "Chrome on iPhone",
    ],
    [
      "Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0.0.0 Mobile Safari/537.36",
      "Samsung Internet on Android",
    ],
    [
      "Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      "Chrome on ChromeOS",
    ],
    [
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 OPR/115.0.0.0",
      "Opera on Windows",
    ],
  ])("names %s", (userAgent, expected) => {
    expect(describeBrowser(userAgent)).toBe(expected);
  });

  test("reads naturally mid-sentence when only the system is known", () => {
    expect(`Sign out ${describeBrowser("SomeBrowser/1.0 (Windows NT 10.0)")}?`).toBe(
      "Sign out a browser on Windows?",
    );
  });

  test("falls back when only part of the user agent is known", () => {
    expect(describeBrowser("SomeBrowser/1.0 (Windows NT 10.0)")).toBe("a browser on Windows");
    expect(describeBrowser("Mozilla/5.0 Firefox/133.0")).toBe("Firefox");
    expect(describeBrowser("curl/8.5.0")).toBeNull();
    expect(describeBrowser("")).toBeNull();
    expect(describeBrowser(null)).toBeNull();
  });
});
