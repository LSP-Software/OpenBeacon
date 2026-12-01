import { type CrashIncident, crashFocusSpot } from "@openbeacon/client-core/crashAlertInbox.ts";
import { type MapPlace, zoomToFitPlace } from "@openbeacon/client-core/places.ts";
import { timelinePlayStart } from "@openbeacon/client-core/timeline.ts";
import { Link, Outlet, useLocation, useNavigate } from "@tanstack/react-router";
import { LngLatBounds, type Map as MapLibreMap } from "maplibre-gl";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { crashPopups, dismissCrash, useCrashes } from "../crashAlerts.ts";
import { type DayRow, useDayRows } from "../dayBoard.ts";
import { useDayClock } from "../dayClock.ts";
import { useEscape } from "../escape.ts";
import { FrameContext, placeKey } from "../frame.tsx";
import { useMapData } from "../mapData.ts";
import { updateSettings, useSettings } from "../settings.ts";
import { fitPadding } from "../mapFit.ts";
import { firstLocatedStart, peopleAt, personAt } from "../timelineDay.ts";
import { useViewer } from "../viewer.tsx";
import { CrashAlerts } from "./CrashAlerts.tsx";
import { DayBoard } from "./DayBoard.tsx";
import { DayPicker } from "./DayPicker.tsx";
import { GroupsMenu } from "./GroupsMenu.tsx";
import { SettingsIcon } from "./icons.tsx";
import { fitPins, LiveMap, MapControls } from "./LiveMap.tsx";
import { NewBuildNotice } from "./NewBuildNotice.tsx";
import { PlaceCircleLayer } from "./PlaceCircleLayer.tsx";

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
  const navigate = useNavigate();
  const settingsOpen = pathname === "/settings";
  const settings = useSettings();
  const phone = useSyncExternalStore(subscribeToWidth, () => matchMedia(phoneQuery).matches);
  const data = useMapData();
  const { api, keys, newBuild, resolveEpochKey } = useViewer();
  const [map, setMap] = useState<MapLibreMap | null>(null);
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [boardHeight, setBoardHeight] = useState(0);
  const [selectedPlace, setSelectedPlace] = useState<{ key: string; onMap: boolean } | null>(null);
  const pausedDeviceIds = useMemo(
    () =>
      new Set(
        (data.status.sharing ?? [])
          .filter((device) => device.paused)
          .map((device) => device.deviceId),
      ),
    [data.status.sharing],
  );
  const placesByGroupId = useMemo(
    () => new Map(data.groups.map((group, index) => [group.id, data.places[index]])),
    [data.groups, data.places],
  );
  const clock = useDayClock(data.now);
  const folded = pathname !== "/" || (settings.boardFolded ?? phone);
  const board = useDayRows({
    day: clock.day,
    groups: data.shownGroups,
    isToday: clock.isToday,
    pausedDeviceIds,
    places: placesByGroupId,
    reload: !(folded && clock.live),
  });
  const firstStarts = [...board.rows.values()].flatMap((row) => {
    const start = firstLocatedStart(row.segments);
    return start === null ? [] : [start];
  });
  const time =
    clock.time === null
      ? data.now
      : clock.time === "start"
        ? firstStarts.length > 0
          ? Math.min(...firstStarts)
          : clock.day.start
        : clock.time;
  const selectedRow = selectedUserId ? (board.rows.get(selectedUserId) ?? null) : null;
  const groupIds = useMemo(() => data.groups.map((group) => group.id), [data.groups]);
  const crashes = useCrashes({
    api,
    groupIds,
    now: data.now,
    resolveEpochKey,
    selfUserId: keys.userId,
  });
  const popups = crashPopups(crashes, settings.dismissedCrashAlerts);
  const crashSpots = crashes.filter(
    (crash) => !crash.ok && (popups.includes(crash) || crash.userId === selectedUserId),
  );
  const nameOf = (userId: string) =>
    data.groups.flatMap((group) => group.members).find((member) => member.userId === userId)
      ?.name ?? "Someone";
  const shownRows = selectedRow ? [selectedRow] : [...board.rows.values()];

  const centreOn = (position: { latitude: number; longitude: number } | null | undefined) => {
    if (!map || !position) return;
    map.easeTo({
      center: [position.longitude, position.latitude],
      padding: { bottom: boardHeight, left: 0, right: 0, top: 0 },
    });
  };

  const select = (userId: string | null) => {
    setSelectedUserId(userId);
    if (userId === null && pathname === "/") setSelectedPlace(null);
    const row = userId ? board.rows.get(userId) : undefined;
    centreOn(
      clock.live || !row
        ? data.pins.find((item) => item.userId === userId)
        : personAt({ placeName: () => null, segments: row.segments, stops: row.stops, time })
            .position,
    );
  };

  const fitRoute = (row: DayRow) => {
    const coordinates = row.segments.flatMap((segment) =>
      segment.kind === "stay"
        ? [segment.position]
        : segment.kind === "noLocation"
          ? []
          : [segment.from, segment.to],
    );
    const [first, ...rest] = coordinates;
    if (!map || !first) return;
    const bounds = rest.reduce(
      (current, item) => current.extend([item.longitude, item.latitude]),
      new LngLatBounds([first.longitude, first.latitude], [first.longitude, first.latitude]),
    );
    const container = map.getContainer();
    map.fitBounds(bounds, {
      maxZoom: 16,
      padding: fitPadding({
        bottomInset: boardHeight,
        height: container.clientHeight,
        right: phone ? 64 : 360,
        width: container.clientWidth,
      }),
    });
  };

  const fittedRoute = useRef<string | null>(null);
  const routeKey = !clock.live && selectedRow ? `${clock.day.key}:${selectedUserId}` : null;
  useEffect(() => {
    if (routeKey === null || fittedRoute.current === routeKey || !selectedRow) return;
    fittedRoute.current = routeKey;
    fitRoute(selectedRow);
  });

  const shownPins = clock.live
    ? data.pins
    : peopleAt({
        rows: board.rows,
        time,
        userIds: data.rows.map((person) => person.userId),
      }).map((person) => person.position);
  const shownPinsRef = useRef(shownPins);
  shownPinsRef.current = shownPins;

  const fittedDay = useRef<string | null>(null);
  const pastDayKey = clock.isToday ? null : clock.day.key;
  useEffect(() => {
    if (pastDayKey === null) fittedDay.current = null;
    if (!map || pastDayKey === null || fittedDay.current === pastDayKey) return;
    if (routeKey !== null) {
      fittedDay.current = pastDayKey;
      return;
    }
    if (shownPins.length === 0) return;
    fittedDay.current = pastDayKey;
    fitPins({ animate: true, bottomInset: boardHeight, map, pins: shownPins });
  });

  const fittedPhone = useRef(phone);
  useEffect(() => {
    if (!map || fittedPhone.current === phone) return;
    const timer = setTimeout(() => {
      fittedPhone.current = phone;
      fitPins({ animate: false, bottomInset: boardHeight, map, pins: shownPinsRef.current });
    }, 150);
    return () => clearTimeout(timer);
  }, [boardHeight, map, phone]);

  const showTodaysRoute = (userId: string) => {
    setSelectedUserId(userId);
    const row = board.rows.get(userId);
    if (!row) return;
    clock.place(firstLocatedStart(row.segments) ?? clock.day.start);
  };

  const followed =
    clock.playing && selectedRow
      ? personAt({
          placeName: () => null,
          segments: selectedRow.segments,
          stops: selectedRow.stops,
          time,
        }).position
      : null;
  useEffect(() => {
    if (!map || !followed) return;
    map.jumpTo({
      center: [followed.longitude, followed.latitude],
      padding: { bottom: boardHeight, left: 0, right: 0, top: 0 },
    });
  }, [boardHeight, followed, map]);

  const play = () => {
    if (clock.playing) {
      clock.setPlaying(false);
      return;
    }
    const historyStarts = shownRows.map((row) => row.historyStart);
    clock.play(
      timelinePlayStart({
        from: Math.max(clock.day.start, Math.min(clock.day.end, ...historyStarts)),
        located: shownRows.flatMap((row) =>
          row.segments.filter((segment) => segment.kind !== "noLocation"),
        ),
        scrubbed: clock.scrubbed,
        time,
        to: clock.isToday ? Date.now() : clock.day.end,
        today: clock.isToday,
      }),
    );
  };
  const placePin = selectedPlace
    ? (data.placePins.find((place) => placeKey(place) === selectedPlace.key) ?? null)
    : null;

  useEffect(() => {
    if (pathname === "/places") return;
    setSelectedPlace((current) => (current?.onMap && pathname === "/" ? current : null));
  }, [pathname]);
  useEscape(selectedPlace !== null && pathname === "/", () => setSelectedPlace(null));

  const showPlace = (place: MapPlace) => {
    setSelectedPlace({ key: placeKey(place), onMap: phone });
    if (phone) void navigate({ to: "/" });
    map?.easeTo({
      center: [place.longitude, place.latitude],
      zoom: zoomToFitPlace({
        diameterPixels: 240,
        latitude: place.latitude,
        radiusMeters: place.radiusMeters,
      }),
      padding: { bottom: boardHeight, left: phone ? 0 : 372, right: 0, top: 0 },
    });
  };

  const dismissPopup = (incident: CrashIncident) =>
    updateSettings({
      dismissedCrashAlerts: dismissCrash({
        crashes,
        dismissed: settings.dismissedCrashAlerts,
        key: incident.key,
      }),
    });

  const showCrash = (incident: CrashIncident) => {
    dismissPopup(incident);
    clock.backToNow();
    setSelectedUserId(incident.userId);
    if (phone) void navigate({ to: "/" });
    const pin = data.pins.find((item) => item.userId === incident.userId);
    centreOn(crashFocusSpot(incident, pin ?? { timestamp: null }) ?? pin);
  };

  const showDrive = ({ senderUserId, start }: { senderUserId: string; start: number }) => {
    setSelectedUserId(senderUserId);
    clock.showTime(start);
    void navigate({ to: "/" });
  };

  const onMap = useCallback((next: MapLibreMap | null) => setMap(next), []);
  const waiting = data.status.connection === "failing" || data.status.membership === "failed";

  return (
    <div className="fixed inset-0 overflow-hidden bg-container">
      <LiveMap
        bottomInset={boardHeight}
        crashSpots={crashSpots}
        crashes={crashes}
        data={data}
        onMap={onMap}
        onSelect={select}
        onTodaysRoute={board.rows.size > 0 ? showTodaysRoute : null}
        past={clock.live ? null : { phone, rows: board.rows, time }}
        selectedUserId={selectedUserId}
      />
      <GroupsMenu data={data}>
        <DayPicker clock={clock} firstDayStart={board.firstDayStart} short={false} />
      </GroupsMenu>
      <div className="absolute top-[64px] left-3 flex h-11 items-center rounded-xl bg-card px-1 shadow-lift wide:hidden">
        <DayPicker clock={clock} firstDayStart={board.firstDayStart} short />
      </div>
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
      <MapControls bottomInset={boardHeight} map={map} pins={shownPins} />
      {waiting || newBuild ? (
        <div className="pointer-events-none absolute top-[116px] right-16 left-3 flex flex-col items-start gap-2 wide:top-4 wide:right-auto wide:left-1/2 wide:-translate-x-1/2 wide:items-center">
          {waiting ? (
            <p
              role="status"
              className="pointer-events-auto flex items-center gap-2 rounded-xl bg-card px-3.5 py-2 text-sm font-medium shadow-lift"
            >
              <span
                aria-hidden="true"
                className="size-3.5 animate-spin rounded-full border-2 border-tertiary-text border-t-transparent"
              />
              Waiting for connection
            </p>
          ) : null}
          {newBuild ? <NewBuildNotice className="pointer-events-auto" /> : null}
        </div>
      ) : null}
      <DayBoard
        board={board}
        clock={clock}
        data={data}
        folded={folded}
        onFold={(next) => updateSettings({ boardFolded: next })}
        onHeight={setBoardHeight}
        onPlay={play}
        onSelect={select}
        phone={phone}
        selectedUserId={selectedUserId}
        stops={shownRows.flatMap((row) => row.stops)}
        time={time}
      />
      {map ? <PlaceCircleLayer map={map} place={placePin} /> : null}
      <FrameContext
        value={{
          data,
          selectedPlaceKey: selectedPlace?.key ?? null,
          showDrive,
          showPlace,
        }}
      >
        <Outlet />
      </FrameContext>
      <CrashAlerts
        crashes={popups}
        nameOf={nameOf}
        now={data.now}
        onDismiss={dismissPopup}
        onShow={showCrash}
      />
    </div>
  );
};
