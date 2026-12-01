import {
  continueLiveMapPinGlide,
  type LiveMapPinGlide,
  restingLiveMapPinGlide,
} from "@openbeacon/client-core/liveMapPinGlide.ts";
import { mayBeOutOfBattery } from "@openbeacon/client-core/mayBeOutOfBattery.ts";
import { shortTimeSince, timeSince } from "@openbeacon/client-core/timeSince.ts";

export const pinStatus = ({
  battery,
  isSelf,
  live,
  now,
  placeName,
  timestamp,
}: {
  battery: { charging: boolean; level: number | null } | null;
  isSelf: boolean;
  live: boolean;
  now: number;
  placeName: string | null;
  timestamp: string | null;
}): { long: string; short: string; tone: "live" | "warn" | "plain" } => {
  if (live && !isSelf) return { long: "Updating live", short: "Updating live", tone: "live" };
  if (timestamp === null) {
    return { long: "No location sent yet", short: "No location sent yet", tone: "plain" };
  }
  const updated = `${isSelf ? "Location sent" : "Updated"} ${timeSince(timestamp, now)}`;
  if (!isSelf && mayBeOutOfBattery({ battery, now, timestamp })) {
    return {
      long: updated,
      short: `May be out of battery, ${shortTimeSince(timestamp, now)} ago`,
      tone: "warn",
    };
  }
  if (placeName !== null)
    return { long: `At ${placeName}`, short: `At ${placeName}`, tone: "plain" };
  const age = shortTimeSince(timestamp, now);
  return { long: updated, short: age === "now" ? "Just now" : `${age} ago`, tone: "plain" };
};

export const pinGlide = ({
  now,
  pin,
  previous,
  reduceMotion,
}: {
  now: number;
  pin: { isSelf: boolean; latitude: number; longitude: number; timestamp: string | null };
  previous: LiveMapPinGlide | undefined;
  reduceMotion: boolean;
}) =>
  pin.isSelf || reduceMotion
    ? restingLiveMapPinGlide(pin, now)
    : continueLiveMapPinGlide(previous, pin, now);

type Box = { bottom: number; left: number; right: number; top: number };

const overlaps = (first: Box, second: Box) =>
  first.left < second.right &&
  second.left < first.right &&
  first.top < second.bottom &&
  second.top < first.bottom;

export const placePinLabels = ({
  blocked = [],
  gap,
  height,
  pinRadius,
  pins,
  viewport,
}: {
  blocked?: readonly Box[];
  gap: number;
  height: number;
  pinRadius: number;
  pins: readonly { id: string; labelWidth: number | null; x: number; y: number }[];
  viewport: { height: number; width: number };
}) => {
  const pinBoxes = pins.map((pin) => ({
    id: pin.id,
    box: {
      bottom: pin.y + pinRadius,
      left: pin.x - pinRadius,
      right: pin.x + pinRadius,
      top: pin.y - pinRadius,
    },
  }));
  const taken: Box[] = [...blocked];
  const sides = new Map<string, "left" | "right">();
  for (const pin of pins) {
    if (pin.labelWidth === null) continue;
    const top = pin.y - height / 2;
    const candidates = [
      { side: "right" as const, left: pin.x + pinRadius + gap },
      { side: "left" as const, left: pin.x - pinRadius - gap - pin.labelWidth },
    ];
    const fits = candidates.find(({ left }) => {
      const box = { bottom: top + height, left, right: left + (pin.labelWidth ?? 0), top };
      return (
        box.left >= 0 &&
        box.right <= viewport.width &&
        !taken.some((other) => overlaps(box, other)) &&
        !pinBoxes.some((other) => other.id !== pin.id && overlaps(box, other.box))
      );
    });
    if (!fits) continue;
    taken.push({ bottom: top + height, left: fits.left, right: fits.left + pin.labelWidth, top });
    sides.set(pin.id, fits.side);
  }
  return sides;
};
