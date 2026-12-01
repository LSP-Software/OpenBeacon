import type { MapPlace } from "@openbeacon/client-core/places.ts";
import { createContext, useContext } from "react";
import type { MapData } from "./mapData.ts";

export const FrameContext = createContext<{
  data: MapData;
  selectedPlaceKey: string | null;
  showDrive: (drive: { senderUserId: string; start: number }) => void;
  showPlace: (place: MapPlace) => void;
} | null>(null);

export const useFrame = () => {
  const frame = useContext(FrameContext);
  if (!frame) throw new Error("useFrame needs the map frame.");
  return frame;
};

export const placeKey = (place: { groupId: string; id: string }) => `${place.groupId}:${place.id}`;
