import { useSyncExternalStore } from "react";
import type { LiveMapMarker } from "@openbeacon/client-core/buildLiveMapMarkers.ts";
import { LiveMapEdgeChip } from "./LiveMapEdgeChip.tsx";
import type { MapEdgeMarker, MapEdgeMarkerStore } from "./useLiveMapEdgeMarkers.ts";

export const LiveMapEdgeChips = ({
  edgeStore,
  membersOf,
  onPress,
}: {
  edgeStore: MapEdgeMarkerStore;
  membersOf: (chip: MapEdgeMarker) => readonly LiveMapMarker[];
  onPress: (chip: MapEdgeMarker) => void;
}) => {
  const edgeMarkers = useSyncExternalStore(edgeStore.subscribe, edgeStore.getEdgeMarkers);

  return edgeMarkers.map((chip) => (
    <LiveMapEdgeChip
      key={chip.userId}
      angle={chip.angle}
      members={membersOf(chip)}
      onPress={() => onPress(chip)}
      x={chip.x}
      y={chip.y}
    />
  ));
};
