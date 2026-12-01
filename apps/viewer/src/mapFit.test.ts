import { expect, test } from "bun:test";
import { fitPadding } from "./mapFit.ts";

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
