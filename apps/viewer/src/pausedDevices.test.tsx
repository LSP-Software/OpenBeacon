import { expect, test } from "bun:test";
import type { GroupDeviceSharingState } from "@openbeacon/shared";
import { usePausedDeviceIds } from "./pausedDevices.ts";
import { mount } from "./test/mount.ts";

const device = (deviceId: string, paused: boolean): GroupDeviceSharingState => ({
  deviceId,
  paused,
  revisionPrefix: "",
  userId: "alice",
});

test("keeps the same set until a different phone is paused", async () => {
  const seen: ReadonlySet<string>[] = [];
  const Probe = ({ sharing }: { sharing: GroupDeviceSharingState[] | undefined }) => {
    seen.push(usePausedDeviceIds(sharing));
    return null;
  };
  const { render, unmount } = await mount();

  await render(<Probe sharing={[device("a", true), device("b", true), device("c", false)]} />);
  await render(<Probe sharing={[device("b", true), device("a", true), device("c", false)]} />);
  expect(seen[1]).toBe(seen[0]);
  expect(seen[0]).toEqual(new Set(["a", "b"]));

  await render(<Probe sharing={[device("a", false), device("b", true), device("c", true)]} />);
  expect(seen[2]).toEqual(new Set(["b", "c"]));

  await render(<Probe sharing={undefined} />);
  expect(seen[3]).toEqual(new Set());
  await unmount();
});
