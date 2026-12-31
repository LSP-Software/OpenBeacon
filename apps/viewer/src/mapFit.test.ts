import { expect, test } from "bun:test";
import { boundsAlong, boundsAround, fitPadding, longitudeNearest } from "./mapFit.ts";

const pinRadius = 22;
const mapCreditsHeight = 34;

test("at phone width with the day board open, fitted pins stay clear of the board and the map credits", () => {
  const bottomInset = 400;
  const padding = fitPadding({ bottomInset, height: 844, right: 200, width: 390 });

  expect(padding.bottom - pinRadius).toBeGreaterThan(bottomInset + mapCreditsHeight);
  expect(padding.top + padding.bottom).toBeLessThan(844);
});

test("a board that fills almost the whole window still leaves room to fit pins", () => {
  const padding = fitPadding({ bottomInset: 800, height: 844, right: 200, width: 390 });

  expect(padding.bottom).toBeGreaterThanOrEqual(0);
  expect(844 - padding.top - padding.bottom).toBeGreaterThanOrEqual(2 * 44);
});

test("positions on both sides of the date line are framed the short way round", () => {
  const suva = { latitude: -18.1, longitude: 178.4 };
  const taveuni = { latitude: -16.9, longitude: -179.9 };

  const [west, south, east, north] = boundsAround([suva, taveuni]) ?? [];
  expect([west, south, north]).toEqual([178.4, -18.1, -16.9]);
  expect(east).toBeCloseTo(180.1);
  expect(
    boundsAround([
      { latitude: 51.5, longitude: -0.1 },
      { latitude: 48.9, longitude: 2.4 },
    ]),
  ).toEqual([-0.1, 48.9, 2.4, 51.5]);
  expect(boundsAround([])).toBeNull();
});

test("a route is framed along the way it was travelled", () => {
  const along = (...longitudes: number[]) =>
    boundsAlong(longitudes.map((longitude) => ({ latitude: 10, longitude })));

  expect(along(0, 150, -120)).toEqual([0, 10, 240, 10]);
  expect(along(-170, 170)).toEqual([-190, 10, -170, 10]);
  expect(along(-0.1, 2.4)).toEqual([-0.1, 10, 2.4, 10]);
  expect(along()).toBeNull();
});

test("a pin over the date line is placed beside the map's centre", () => {
  expect(longitudeNearest(-179.9, 179)).toBeCloseTo(180.1);
  expect(longitudeNearest(178.4, -179)).toBeCloseTo(-181.6);
  expect(longitudeNearest(-0.1, 2)).toBe(-0.1);
});
