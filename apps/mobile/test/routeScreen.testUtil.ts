import { mock } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

mock.module("@react-navigation/native", () => ({
  validatePathConfig: () => {},
}));

const { getRoutes } = await import("expo-router/build/getRoutesCore.js");
const { getReactNavigationConfig } = await import("expo-router/build/getReactNavigationConfig.js");
const { getStateFromPath } = await import("expo-router/build/fork/getStateFromPath.js");
const { extractExpoPathFromURL } = await import("expo-router/build/fork/extractPathFromURL.js");

const appDirectory = path.join(import.meta.dir, "../app");
export const routeFiles = readdirSync(appDirectory, {
  recursive: true,
  encoding: "utf8",
})
  .filter((file) => file.endsWith(".tsx"))
  .map((file) => `./${file}`);

const appConfig: {
  expo: { plugins: (string | [string, Record<string, unknown>])[] };
} = JSON.parse(readFileSync(path.join(import.meta.dir, "../app.json"), "utf8"));
const routerOptions =
  appConfig.expo.plugins
    .filter((plugin): plugin is [string, Record<string, unknown>] => Array.isArray(plugin))
    .find(([name]) => name === "expo-router")?.[1] ?? {};

const context = Object.assign(() => ({ default: () => null }), {
  keys: () => routeFiles,
  resolve: (id: string) => id,
  id: "app",
});

const routes = getRoutes(context, {
  ...routerOptions,
  getSystemRoute: ({ route, type }) => ({
    type,
    loadRoute: () => ({ default: () => null }),
    route,
    contextKey: `expo-router/build/views/${route}.js`,
    generated: true,
    internal: true,
    dynamic: route === "+not-found" ? [{ name: "+not-found", deep: true, notFound: true }] : null,
    children: [],
  }),
  ignoreEntryPoints: true,
  platform: "android",
});
const config = getReactNavigationConfig(routes, true);

export const screenFor = (target: string) => {
  let current: { routes?: { name: string; state?: unknown }[] } | undefined = getStateFromPath(
    target,
    { screens: config.screens },
  );
  const names: string[] = [];
  while (current?.routes) {
    const route = current.routes[current.routes.length - 1];
    if (!route) break;
    names.push(route.name);
    current = route.state as typeof current;
  }
  return names.join(" > ");
};

export const screenForLink = (link: string) => screenFor(extractExpoPathFromURL([], link) || "/");
