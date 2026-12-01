import { Link, Outlet, useLocation } from "@tanstack/react-router";
import type { Map as MapLibreMap } from "maplibre-gl";
import { useCallback, useMemo, useState, useSyncExternalStore } from "react";
import { useDayRows } from "../dayBoard.ts";
import { useMapData } from "../mapData.ts";
import { updateSettings, useSettings } from "../settings.ts";
import { DayBoard } from "./DayBoard.tsx";
import { GroupsMenu } from "./GroupsMenu.tsx";
import { SettingsIcon } from "./icons.tsx";
import { LiveMap, MapControls } from "./LiveMap.tsx";

const sectionClass = "py-2 font-medium text-secondary-text";
const activeSection = {
  className: "font-semibold text-foreground shadow-[0_2px_0_var(--color-action)]",
};
const phoneQuery = "(max-width: 719.98px)";

const subscribeToWidth = (listener: () => void) => {
  const media = matchMedia(phoneQuery);
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
};

export const AppFrame = () => {
  const { pathname } = useLocation();
  const settingsOpen = pathname === "/settings";
  const settings = useSettings();
  const phone = useSyncExternalStore(subscribeToWidth, () => matchMedia(phoneQuery).matches);
  const data = useMapData();
  const [map, setMap] = useState<MapLibreMap | null>(null);
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [boardHeight, setBoardHeight] = useState(0);
  const pausedDeviceIds = useMemo(
    () =>
      new Set(
        (data.status.sharing ?? [])
          .filter((device) => device.paused)
          .map((device) => device.deviceId),
      ),
    [data.status.sharing],
  );
  const board = useDayRows({
    groups: data.shownGroups,
    now: data.now,
    pausedDeviceIds,
    places: data.places,
  });
  const folded = pathname !== "/" || (settings.boardFolded ?? phone);

  const select = (userId: string | null) => {
    setSelectedUserId(userId);
    const pin = data.pins.find((item) => item.userId === userId);
    if (map && pin) {
      map.easeTo({
        center: [pin.longitude, pin.latitude],
        padding: { bottom: boardHeight, left: 0, right: 0, top: 0 },
      });
    }
  };
  const onMap = useCallback((next: MapLibreMap | null) => setMap(next), []);
  const waiting = data.status.connection === "failing" || data.status.membership === "failed";

  return (
    <div className="fixed inset-0 overflow-hidden bg-container">
      <LiveMap
        bottomInset={boardHeight}
        data={data}
        onMap={onMap}
        onSelect={select}
        selectedUserId={selectedUserId}
      />
      <GroupsMenu data={data} />
      <nav className="absolute top-3 right-3 flex items-center gap-3.5 rounded-xl bg-card py-1 pr-0.5 pl-3 text-sm shadow-lift wide:top-4 wide:right-4 wide:gap-5 wide:pr-1 wide:pl-4 wide:text-[15px]">
        <Link to="/places" className={sectionClass} activeProps={activeSection}>
          Places
        </Link>
        <Link to="/history" className={sectionClass} activeProps={activeSection}>
          History
        </Link>
        <Link
          to={settingsOpen ? "/" : "/settings"}
          aria-label="Settings"
          aria-current={settingsOpen ? "page" : undefined}
          className={`flex size-9 items-center justify-center rounded-lg ${
            settingsOpen ? "bg-container text-foreground" : "text-secondary-text"
          }`}
        >
          <SettingsIcon />
        </Link>
      </nav>
      <MapControls bottomInset={boardHeight} map={map} pins={data.pins} />
      {waiting ? (
        <p
          role="status"
          className="absolute top-[64px] left-3 flex items-center gap-2 rounded-xl bg-card px-3.5 py-2 text-sm font-medium shadow-lift wide:top-4 wide:left-1/2 wide:-translate-x-1/2"
        >
          <span
            aria-hidden="true"
            className="size-3.5 animate-spin rounded-full border-2 border-tertiary-text border-t-transparent"
          />
          Waiting for connection
        </p>
      ) : null}
      <DayBoard
        board={board}
        data={data}
        folded={folded}
        now={data.now}
        onFold={(next) => updateSettings({ boardFolded: next })}
        onHeight={setBoardHeight}
        onSelect={select}
        selectedUserId={selectedUserId}
      />
      <Outlet />
    </div>
  );
};
