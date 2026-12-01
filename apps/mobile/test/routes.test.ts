import { expect, mock, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

mock.module("../lib/pendingJoinCode.ts", () => ({
  saveJoinLinkForAfterSetup: () => false,
}));

const { routeFiles, screenFor } = await import("./routeScreen.testUtil.ts");
const { redirectSystemPath } = await import("../app/+native-intent.tsx");

const sourceFiles = ["app", "components", "lib", "hooks", "providers"].flatMap((directory) =>
  readdirSync(path.join(import.meta.dir, "..", directory), {
    recursive: true,
    encoding: "utf8",
  })
    .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file))
    .map((file) => path.join(import.meta.dir, "..", directory, file)),
);

test("every internal link the app builds opens a real screen", () => {
  const targets = new Set(
    sourceFiles.flatMap((file) =>
      [
        ...readFileSync(file, "utf8").matchAll(
          /(?:href=|href:|pathname:|router\.(?:push|replace|navigate)\(|Redirect href=)\s*\{?\s*"(\/[^"]*)"/g,
        ),
      ].map((match) => match[1] ?? ""),
    ),
  );
  expect(targets.size).toBeGreaterThan(20);
  const missing = [...targets].filter((target) => screenFor(target).endsWith("+not-found"));
  expect(missing).toEqual([]);
});

test("unknown links land on the app's own not-found route", () => {
  expect(routeFiles).toContain("./+not-found.tsx");
  expect(screenFor("/no-such-screen")).toBe("+not-found");
});

test("the developer sitemap is not reachable", () => {
  expect(screenFor("/_sitemap")).toBe("+not-found");
});

test("group tab components are not screens of their own", () => {
  for (const tab of ["MembersTab", "PlacesTab", "HistoryTab", "SettingsTab"]) {
    expect(screenFor(`/groups/abc/${tab}`)).toBe("+not-found");
  }
});

test("the Google deletion callback never reaches the router", async () => {
  const link = "openbeacon://google-deletion?state=s&code=c";
  expect(await redirectSystemPath({ path: link, initial: false })).toBeNull();
  expect(await redirectSystemPath({ path: link, initial: true })).toBe("/");
});
