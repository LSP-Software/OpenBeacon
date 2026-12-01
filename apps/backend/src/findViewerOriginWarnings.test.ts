import { describe, expect, test } from "bun:test";
import { findViewerOriginWarnings } from "./findViewerOriginWarnings.ts";

const warns = (BETTER_AUTH_URL: string, VIEWER_ORIGIN: string | undefined) =>
  findViewerOriginWarnings({ BETTER_AUTH_URL, VIEWER_ORIGIN }).length > 0;

describe("findViewerOriginWarnings", () => {
  test("says nothing when the web viewer is served at /viewer on this server", () => {
    expect(warns("https://beacon.example.com", undefined)).toBe(false);
  });

  test("says nothing for a web viewer on the server's domain", () => {
    for (const [server, viewer] of [
      ["https://api.openbeacon.net", "https://viewer.openbeacon.net"],
      ["https://beacon.example.com", "https://example.com"],
      ["https://api.family.example.co.uk", "https://viewer.family.example.co.uk"],
      ["http://localhost:3000", "http://localhost:5173"],
      ["https://192.168.1.20:3000", "https://192.168.1.20:8443"],
    ]) {
      expect({ server, viewer, warns: warns(server, viewer) }).toEqual({
        server,
        viewer,
        warns: false,
      });
    }
  });

  test("explains a VIEWER_ORIGIN that is this server's own address", () => {
    expect(
      findViewerOriginWarnings({
        BETTER_AUTH_URL: "https://beacon.example.com/",
        VIEWER_ORIGIN: "https://beacon.example.com",
      }),
    ).toEqual([
      "VIEWER_ORIGIN is https://beacon.example.com, this server's own address, so phones send people there instead of to https://beacon.example.com/viewer. Leave VIEWER_ORIGIN empty when the web viewer is served at /viewer on this server.",
    ]);
  });

  test("explains a VIEWER_ORIGIN on another domain, where browsers drop the sign-in", () => {
    expect(
      findViewerOriginWarnings({
        BETTER_AUTH_URL: "https://beacon.example.com",
        VIEWER_ORIGIN: "https://viewer.mysite.net",
      }),
    ).toEqual([
      "VIEWER_ORIGIN is https://viewer.mysite.net, which isn't on the same domain as this server (https://beacon.example.com). Browsers don't keep a web viewer's sign-in from another domain, so linking a web viewer won't work. Use an address on this server's domain, such as https://viewer.example.com for https://api.example.com, or leave VIEWER_ORIGIN empty to serve the web viewer at /viewer on this server.",
    ]);
    for (const [server, viewer] of [
      ["https://192.168.1.20:3000", "https://192.168.1.21:8443"],
      ["http://localhost:3000", "http://127.0.0.1:5173"],
      ["https://api.example.com", "https://viewer.example.org"],
    ]) {
      expect({ server, viewer, warns: warns(server, viewer) }).toEqual({
        server,
        viewer,
        warns: true,
      });
    }
  });
});
