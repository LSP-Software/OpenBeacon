import { afterEach, describe, expect, test } from "bun:test";
import { type BoardWindow, useBoardWindow } from "./boardWindow.ts";
import { mount } from "./test/mount.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const dayFrom = (start: number, hours = 24) => ({ end: start + hours * HOUR, start });
const monday = dayFrom(0);
const tuesday = dayFrom(24 * HOUR);

let view: BoardWindow | null = null;
let root: Awaited<ReturnType<typeof mount>> | null = null;

const Board = (props: Parameters<typeof useBoardWindow>[0]) => {
  view = useBoardWindow(props);
  return null;
};

const openBoard = async (first: Partial<Parameters<typeof useBoardWindow>[0]> = {}) => {
  let props = { day: monday, live: false, playing: false, time: 12 * HOUR, ...first };
  const { act } = await import("react");
  root = await mount();
  await root.render(<Board {...props} />);
  return {
    change: async (next: Partial<typeof props>) => {
      props = { ...props, ...next };
      await root?.render(<Board {...props} />);
    },
    run: (action: (current: BoardWindow) => void) => act(async () => view && action(view)),
  };
};

const shownHours = () => view && [view.window.start / HOUR, view.window.end / HOUR];

afterEach(async () => {
  await root?.unmount();
  root = null;
  view = null;
});

describe("day board window", () => {
  test("starts with the whole day, including a 25-hour one", async () => {
    await openBoard();
    expect(shownHours()).toEqual([0, 24]);
    expect(view?.zoomed).toBe(false);
    await root?.unmount();
    await openBoard({ day: dayFrom(0, 25) });
    expect(shownHours()).toEqual([0, 25]);
  });

  test("zooming keeps the playhead where it is on the board", async () => {
    const board = await openBoard({ time: 18 * HOUR });
    await board.run((current) => current.zoomTo(12 * HOUR));
    expect(shownHours()).toEqual([9, 21]);
    await board.run((current) => current.zoomTo(HOUR));
    expect(shownHours()).toEqual([17.25, 18.25]);
  });

  test("zooming at the pointer keeps the time under it still", async () => {
    const board = await openBoard({ time: 18 * HOUR });
    await board.run((current) => current.zoomBy(1, 6 * HOUR));
    expect(shownHours()).toEqual([3, 15]);
  });

  test("zooming stops at both ends of the scale", async () => {
    const board = await openBoard();
    await board.run((current) => current.zoomBy(-1));
    expect(view?.zoomed).toBe(false);
    for (let step = 0; step < 8; step += 1) await board.run((current) => current.zoomBy(1));
    expect(view?.scale).toBe(HOUR / 4);
  });

  test("panning stops at the edges of the day and leaves the playhead behind", async () => {
    const board = await openBoard();
    await board.run((current) => current.zoomTo(3 * HOUR));
    await board.run((current) => current.panTo(-5 * HOUR));
    expect(shownHours()).toEqual([0, 3]);
    await board.run((current) => current.panTo(30 * HOUR));
    expect(shownHours()).toEqual([21, 24]);
    await board.change({ time: 12 * HOUR + MINUTE });
    expect(shownHours()).toEqual([21, 24]);
  });

  test("follows playback, holding the playhead three quarters across", async () => {
    const board = await openBoard({ time: 12 * HOUR });
    await board.run((current) => current.zoomTo(HOUR));
    expect(shownHours()).toEqual([11.5, 12.5]);
    await board.change({ playing: true });
    await board.change({ time: 12.2 * HOUR });
    expect(shownHours()).toEqual([11.5, 12.5]);
    await board.change({ time: 13 * HOUR });
    expect(shownHours()).toEqual([12.25, 13.25]);
    await board.change({ time: 24 * HOUR });
    expect(shownHours()).toEqual([23, 24]);
  });

  test("pressing play brings back a playhead that was panned away", async () => {
    const board = await openBoard({ time: 6 * HOUR });
    await board.run((current) => current.zoomTo(HOUR));
    await board.run((current) => current.panTo(20 * HOUR));
    await board.change({ playing: true });
    expect(shownHours()).toEqual([5.25, 6.25]);
  });

  test("a jump to a stop outside the window centres it", async () => {
    const board = await openBoard({ time: 6 * HOUR });
    await board.run((current) => current.zoomTo(HOUR));
    await board.run((current) => current.panTo(20 * HOUR));
    await board.run((current) => current.show(9 * HOUR));
    await board.change({ time: 9 * HOUR });
    expect(shownHours()).toEqual([8.5, 9.5]);
  });

  test("another day keeps the scale and shows its playhead", async () => {
    const board = await openBoard({ time: 6 * HOUR });
    await board.run((current) => current.zoomTo(3 * HOUR));
    await board.change({ day: tuesday, time: tuesday.start + 8 * HOUR });
    expect(view?.scale).toBe(3 * HOUR);
    expect(shownHours()).toEqual([30.5, 33.5]);
  });
});
