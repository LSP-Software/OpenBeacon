import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { maplibreVersion } from "./versions.ts";

test("uses the map renderer version reviewed with the bundled map assets", () => {
  const metadata: { version: string } = JSON.parse(
    readFileSync(
      new URL(import.meta.resolve("@maplibre/maplibre-react-native/package.json")),
      "utf8",
    ),
  );
  expect(maplibreVersion).toBe("11.5.1");
  expect(metadata.version).toBe(maplibreVersion);
});
