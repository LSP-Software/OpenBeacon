import { expect, mock, test } from "bun:test";
import type { TimelineSegment } from "@openbeacon/client-core/timelineTypes.ts";
import type { Map as MapLibreMap } from "maplibre-gl";
import { act } from "react";
import { mount } from "../test/mount.ts";

mock.module("../viewer.tsx", () => ({ useResolvedTheme: () => "light" }));
const { RouteLayer } = await import("./RouteLayer.tsx");

const createMap = () => {
  const layers = new Set<string>();
  const sources = new Map<string, { data: unknown; setData: (data: unknown) => void }>();
  const listeners = new Map<string, Set<() => void>>();
  const state = { loaded: true };
  const map = {
    addLayer: ({ id }: { id: string }) => layers.add(id),
    addSource: (id: string) => {
      const source = {
        data: null as unknown,
        setData: (data: unknown) => {
          source.data = data;
        },
      };
      sources.set(id, source);
    },
    getBounds: () => ({
      getEast: () => 1,
      getNorth: () => 52,
      getSouth: () => 51,
      getWest: () => -1,
    }),
    getLayer: (id: string) => (layers.has(id) ? { id } : undefined),
    getSource: (id: string) => sources.get(id),
    getZoom: () => 10,
    isStyleLoaded: () => state.loaded,
    off: (event: string, listener: () => void) => listeners.get(event)?.delete(listener),
    on: (event: string, listener: () => void) =>
      listeners.set(event, (listeners.get(event) ?? new Set()).add(listener)),
    setPaintProperty: () => {},
  };
  return {
    drawn: () => JSON.stringify(sources.get("route-line")?.data ?? null),
    emit: (event: string) =>
      act(async () => {
        for (const listener of listeners.get(event) ?? []) listener();
      }),
    map: map as unknown as MapLibreMap,
    removeStyle: () => {
      layers.clear();
      sources.clear();
    },
    state,
  };
};

const routeFrom = (longitude: number) => {
  const segment: TimelineSegment = {
    end: 60_000,
    from: { accuracy: 5, latitude: 51.5, longitude, speed: 9 },
    kind: "moving",
    start: 0,
    to: { accuracy: 5, latitude: 51.6, longitude: longitude + 0.1, speed: 9 },
  } as TimelineSegment;
  return { color: "#ff0000", segments: [segment], stops: [] };
};

test("changes and clears the route while map tiles are loading", async () => {
  const { drawn, map, state } = createMap();
  const { render, unmount } = await mount();
  await render(<RouteLayer map={map} route={routeFrom(0.25)} />);
  expect(drawn()).toContain("[0.25,51.5]");

  state.loaded = false;
  await render(<RouteLayer map={map} route={routeFrom(0.75)} />);
  expect(drawn()).toContain("[0.75,51.5]");

  await render(<RouteLayer map={map} route={null} />);
  expect(drawn()).toContain('"features":[]');
  await unmount();
});

test("draws the route once a style that wasn't ready has loaded", async () => {
  const { drawn, emit, map, removeStyle, state } = createMap();
  state.loaded = false;
  const { render, unmount } = await mount();
  await render(<RouteLayer map={map} route={routeFrom(0.25)} />);
  await emit("styledata");
  expect(drawn()).toBe("null");

  state.loaded = true;
  await emit("idle");
  expect(drawn()).toContain("[0.25,51.5]");

  removeStyle();
  state.loaded = false;
  await emit("styledata");
  state.loaded = true;
  await emit("idle");
  expect(drawn()).toContain("[0.25,51.5]");
  await unmount();
});
