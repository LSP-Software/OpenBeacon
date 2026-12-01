import { describe, expect, mock, test } from "bun:test";
import type { LiveMapMarker } from "@openbeacon/client-core/buildLiveMapMarkers.ts";
import { fitLiveMapMarkers, isWithinMapFitBounds, mapFitBounds } from "./fitLiveMapMarkers.ts";

const padding = {
  paddingBottom: 48,
  paddingLeft: 32,
  paddingRight: 32,
  paddingTop: 56,
} as const;

const marker = (
  overrides: Partial<LiveMapMarker> & Pick<LiveMapMarker, "latitude" | "longitude" | "userId">,
): LiveMapMarker => ({
  battery: null,
  deviceId: `${overrides.userId}-phone`,
  image: null,
  initials: "Al",
  isSelf: false,
  name: "Alice",
  otherSharedGroupNames: [],
  ringColor: "#E85D4C",
  sourceGroupId: "family",
  speed: null,
  timestamp: "2026-07-17T12:00:00.000Z",
  ...overrides,
});

const fit = (markers: readonly LiveMapMarker[], animate = true) => {
  const setCamera = mock(() => {});
  const jumpTo = mock(() => {});
  const fitBounds = mock(() => {});
  const animationDuration = fitLiveMapMarkers({
    animate,
    camera: { easeTo: setCamera, fitBounds, jumpTo } as never,
    markers,
    padding,
  });
  return { animationDuration, fitBounds, jumpTo, setCamera };
};

describe("fitLiveMapMarkers", () => {
  test("no-ops when camera or markers are missing", () => {
    const setCamera = mock(() => {});
    const fitBounds = mock(() => {});

    fitLiveMapMarkers({
      animate: true,
      camera: null,
      markers: [marker({ latitude: 51.5, longitude: -0.12, userId: "alice" })],
      padding,
    });

    fitLiveMapMarkers({
      animate: true,
      camera: { easeTo: setCamera, fitBounds } as never,
      markers: [],
      padding,
    });

    expect(setCamera).not.toHaveBeenCalled();
    expect(fitBounds).not.toHaveBeenCalled();
  });

  test("rejects invalid coordinates before camera calls", () => {
    const { fitBounds, setCamera } = fit([
      marker({ latitude: Number.NaN, longitude: -0.12, userId: "alice" }),
      marker({ latitude: 51.5, longitude: Number.POSITIVE_INFINITY, userId: "bob" }),
      marker({ latitude: 91, longitude: -0.12, userId: "cara" }),
      marker({ latitude: 51.5, longitude: 181, userId: "dan" }),
    ]);

    expect(setCamera).not.toHaveBeenCalled();
    expect(fitBounds).not.toHaveBeenCalled();
  });

  test.each([
    {
      name: "one marker",
      markers: [marker({ latitude: 51.5, longitude: -0.12, userId: "alice" })],
      expected: {
        kind: "setCamera" as const,
        centerCoordinate: [-0.12, 51.5],
        zoomLevel: 14,
      },
    },
    {
      name: "one valid marker among invalid peers",
      markers: [
        marker({ latitude: Number.NaN, longitude: -0.12, userId: "alice" }),
        marker({ latitude: 51.5, longitude: -0.12, userId: "bob" }),
        marker({ latitude: 50, longitude: Number.NaN, userId: "cara" }),
      ],
      expected: {
        kind: "setCamera" as const,
        centerCoordinate: [-0.12, 51.5],
        zoomLevel: 14,
      },
    },
  ])("centers and zooms for $name", ({ expected, markers }) => {
    const { fitBounds, setCamera } = fit(markers);

    expect(setCamera).toHaveBeenCalledWith({
      duration: 600,
      center: expected.centerCoordinate,
      padding: { top: 56, right: 32, bottom: 48, left: 32 },
      zoom: expected.zoomLevel,
    });
    expect(fitBounds).not.toHaveBeenCalled();
  });

  test.each([
    {
      name: "ordinary bounds",
      markers: [
        marker({ latitude: 51.5, longitude: -0.12, userId: "alice" }),
        marker({ latitude: 50.8, longitude: -1.1, userId: "bob" }),
      ],
      expectedNe: [-0.12, 51.5],
      expectedSw: [-1.1, 50.8],
    },
    {
      name: "antimeridian crossing",
      markers: [
        marker({ latitude: 10, longitude: 179, userId: "alice" }),
        marker({ latitude: 12, longitude: -179, userId: "bob" }),
      ],
      expectedNe: [-179, 12],
      expectedSw: [179, 10],
    },
    {
      name: "three points preferring the short ocean gap",
      markers: [
        marker({ latitude: 0, longitude: 170, userId: "alice" }),
        marker({ latitude: 1, longitude: 175, userId: "bob" }),
        marker({ latitude: 2, longitude: -170, userId: "cara" }),
      ],
      expectedNe: [-170, 2],
      expectedSw: [170, 0],
    },
  ])("fits $name with preserved padding", ({ expectedNe, expectedSw, markers }) => {
    const { fitBounds, setCamera } = fit(markers);

    expect(fitBounds).toHaveBeenCalledWith([...expectedSw, ...expectedNe], {
      padding: { top: 56, right: 32, bottom: 48, left: 32 },
      duration: 600,
      easing: "ease",
    });
    expect(setCamera).not.toHaveBeenCalled();
  });

  test.each([
    {
      name: "identical coordinates",
      markers: [
        marker({ latitude: 51.5, longitude: -0.12, userId: "alice" }),
        marker({ latitude: 51.5, longitude: -0.12, userId: "bob" }),
      ],
      center: { latitude: 51.5, longitude: -0.12 },
    },
    {
      name: "near-identical tiny extent",
      markers: [
        marker({ latitude: 51.5, longitude: -0.12, userId: "alice" }),
        marker({ latitude: 51.500001, longitude: -0.120001, userId: "bob" }),
      ],
      center: { latitude: 51.5000005, longitude: -0.1200005 },
    },
    {
      name: "identical coordinates near the antimeridian",
      markers: [
        marker({ latitude: 0, longitude: 180, userId: "alice" }),
        marker({ latitude: 0, longitude: 180, userId: "bob" }),
      ],
      center: { latitude: 0, longitude: 180 },
    },
  ])("expands $name to a useful minimum span", ({ center, markers }) => {
    const { fitBounds, setCamera } = fit(markers);

    expect(setCamera).not.toHaveBeenCalled();
    expect(fitBounds).toHaveBeenCalledTimes(1);

    const [[west, south, east, north], options] = fitBounds.mock.calls[0] as unknown as [
      [number, number, number, number],
      { padding: { top: number; right: number; bottom: number; left: number }; duration: number },
    ];
    const lonSpan = east >= west ? east - west : east + 360 - west;
    let lonCenter = west + lonSpan / 2;
    if (lonCenter > 180) {
      lonCenter -= 360;
    }
    if (lonCenter === -180) {
      lonCenter = 180;
    }

    expect(options.padding).toEqual({ top: 56, right: 32, bottom: 48, left: 32 });
    expect(options.duration).toBe(600);
    expect(north - south).toBeGreaterThanOrEqual(0.02);
    expect(lonSpan).toBeGreaterThan(0.019);
    expect((north + south) / 2).toBeCloseTo(center.latitude, 5);
    expect(lonCenter).toBeCloseTo(center.longitude, 5);
  });

  test("jumps straight to one person without animating", () => {
    const { animationDuration, jumpTo, setCamera } = fit(
      [marker({ latitude: 51.5, longitude: -0.12, userId: "alice" })],
      false,
    );

    expect(animationDuration).toBe(0);
    expect(setCamera).not.toHaveBeenCalled();
    expect(jumpTo).toHaveBeenCalledWith({
      duration: 0,
      center: [-0.12, 51.5],
      padding: { top: 56, right: 32, bottom: 48, left: 32 },
      zoom: 14,
    });
  });

  test("frames everyone at once without animating", () => {
    const { animationDuration, fitBounds } = fit(
      [
        marker({ latitude: 51.5, longitude: -0.12, userId: "alice" }),
        marker({ latitude: 50.8, longitude: -1.1, userId: "bob" }),
      ],
      false,
    );

    expect(animationDuration).toBe(0);
    expect(fitBounds).toHaveBeenCalledWith([-1.1, 50.8, -0.12, 51.5], {
      padding: { top: 56, right: 32, bottom: 48, left: 32 },
      duration: 0,
      easing: "ease",
    });
  });
});

describe("mapFitBounds", () => {
  test("keeps a day spent in one spot at neighbourhood scale", () => {
    const { ne, sw } = mapFitBounds([
      { latitude: 51.50001, longitude: -0.12001 },
      { latitude: 51.50003, longitude: -0.12002 },
      { latitude: 51.50002, longitude: -0.12004 },
    ]);

    expect(ne[1] - sw[1]).toBeCloseTo(0.02, 6);
    expect(ne[0] - sw[0]).toBeCloseTo(0.02, 6);
    expect((ne[1] + sw[1]) / 2).toBeCloseTo(51.50002, 6);
    expect((ne[0] + sw[0]) / 2).toBeCloseTo(-0.120025, 6);
  });

  test("leaves a day of travel at its own bounds", () => {
    expect(
      mapFitBounds([
        { latitude: 51.5, longitude: -0.12 },
        { latitude: 51.75, longitude: -1.25 },
      ]),
    ).toEqual({ ne: [-0.12, 51.75], sw: [-1.25, 51.5] });
  });
});

describe("isWithinMapFitBounds", () => {
  const bounds = mapFitBounds([
    { latitude: 51.4, longitude: -0.2 },
    { latitude: 51.6, longitude: 0 },
  ]);

  test.each([
    { name: "inside", point: { latitude: 51.5, longitude: -0.1 }, within: true },
    { name: "inside the margin", point: { latitude: 51.61, longitude: 0.01 }, within: true },
    { name: "past the margin north", point: { latitude: 51.7, longitude: -0.1 }, within: false },
    { name: "past the margin east", point: { latitude: 51.5, longitude: 0.1 }, within: false },
  ])("$name", ({ point, within }) => {
    expect(isWithinMapFitBounds({ bounds, marginFraction: 0.1, point })).toBe(within);
  });

  test("handles a frame that crosses 180°", () => {
    const crossing = mapFitBounds([
      { latitude: -17, longitude: 179 },
      { latitude: -18, longitude: -179 },
    ]);
    const within = (longitude: number) =>
      isWithinMapFitBounds({
        bounds: crossing,
        marginFraction: 0.1,
        point: { latitude: -17.5, longitude },
      });

    expect(within(180)).toBe(true);
    expect(within(-179.1)).toBe(true);
    expect(within(0)).toBe(false);
    expect(within(178)).toBe(false);
  });
});
