import type { RouterInputs } from "@openbeacon/api";
import { crashHistoryItems, openCrashAlerts } from "@openbeacon/client-core/crashAlertInbox.ts";
import { driveHistoryItems } from "@openbeacon/client-core/driveHistory.ts";
import { createDriveCache, refreshGroupDrives } from "@openbeacon/client-core/driveLoad.ts";
import {
  describeGroupEvent,
  describePlaceVisit,
  groupByDay,
  type HistoryCategory,
  historyFilters,
  mergeHistoryItems,
} from "@openbeacon/client-core/groupHistory.ts";
import { ownedDeviceName } from "@openbeacon/client-core/ownedDeviceName.ts";
import {
  formatTimelineClock,
  localeUses24HourClock,
} from "@openbeacon/client-core/timelineClock.ts";
import { formatSpeed } from "@openbeacon/client-core/units.ts";
import { tryCatch } from "@openbeacon/shared";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useEscape } from "../escape.ts";
import { useFrame } from "../frame.tsx";
import { resolveUnits, useSettings } from "../settings.ts";
import { useViewer } from "../viewer.tsx";
import { ChevronDownIcon } from "./icons.tsx";
import { Panel } from "./Panel.tsx";

const HOUR_MS = 3_600_000;

const GroupPicker = ({
  groupId,
  onChange,
}: {
  groupId: string;
  onChange: (groupId: string) => void;
}) => {
  const { data } = useFrame();
  const [open, setOpen] = useState(false);
  const pickerRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  useEscape(open, () => {
    setOpen(false);
    buttonRef.current?.focus();
  });
  const group = data.groups.find((item) => item.id === groupId);

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !pickerRef.current?.contains(event.target)) {
        setOpen(false);
      }
    };
    addEventListener("pointerdown", closeOutside);
    return () => removeEventListener("pointerdown", closeOutside);
  }, [open]);

  return (
    <div ref={pickerRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={open}
        aria-label={`Group: ${group?.name ?? ""}`}
        disabled={data.groups.length < 2}
        onClick={() => setOpen((current) => !current)}
        className="flex h-8 max-w-[200px] items-center gap-2 rounded-lg border border-border px-2.5 font-display text-[15px] font-semibold disabled:cursor-default"
      >
        <i
          aria-hidden="true"
          className="size-2.5 flex-none rounded-full"
          style={{ backgroundColor: data.getGroupColor(groupId) }}
        />
        <span className="min-w-0 truncate">{group?.name}</span>
        {data.groups.length > 1 ? (
          <span className="text-tertiary-text">
            <ChevronDownIcon size={16} />
          </span>
        ) : null}
      </button>
      {open ? (
        <ul className="absolute top-10 left-0 z-20 max-h-[60dvh] min-w-[240px] overflow-auto rounded-xl bg-card p-1.5 shadow-lift wide:right-0 wide:left-auto">
          {data.groups.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                aria-current={item.id === groupId ? "true" : undefined}
                onClick={() => {
                  onChange(item.id);
                  setOpen(false);
                  buttonRef.current?.focus();
                }}
                className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left font-semibold hover:bg-tint ${
                  item.id === groupId ? "bg-tint" : ""
                }`}
              >
                <i
                  aria-hidden="true"
                  className="size-2.5 flex-none rounded-full"
                  style={{ backgroundColor: data.getGroupColor(item.id) }}
                />
                <span className="min-w-0 flex-1 truncate">{item.name}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
};

export const HistoryPanel = () => {
  const { api, keys, resolveEpochKey } = useViewer();
  const { data, showDrive } = useFrame();
  const settings = useSettings();
  const units = resolveUnits(settings);
  const userId = keys.userId;
  const [pickedGroupId, setPickedGroupId] = useState<string | null>(null);
  const groupId =
    (data.groups.some((group) => group.id === pickedGroupId) ? pickedGroupId : null) ??
    data.shownGroups[0]?.id ??
    data.groups[0]?.id ??
    "";
  const group = data.groups.find((item) => item.id === groupId);
  const memberNames = (memberUserId: string) =>
    group?.members.find((member) => member.userId === memberUserId)?.names ?? [];
  const memberName = (memberUserId: string) => memberNames(memberUserId)[0] ?? null;
  const [category, setCategory] = useState<HistoryCategory>(null);

  const history = useInfiniteQuery({
    queryKey: ["viewerHistory", groupId, category],
    enabled: groupId !== "",
    refetchInterval: 60_000,
    initialPageParam: null,
    queryFn: ({
      pageParam,
    }: {
      pageParam: RouterInputs["groupHistory"]["list"]["before"] | null;
    }) =>
      api.groupHistory.list.query({
        groupId,
        ...(pageParam ? { before: pageParam } : {}),
        ...(category ? { categories: [category] } : {}),
      }),
    getNextPageParam: (page) => page.nextBefore,
  });

  const [driveCache] = useState(() => createDriveCache());
  const [driveWindowStart] = useState(
    () => new Date(Math.floor((Date.now() - 14 * 24 * HOUR_MS) / HOUR_MS) * HOUR_MS),
  );
  const drives = useQuery({
    queryKey: ["viewerDrives", groupId],
    enabled: groupId !== "" && category === null,
    refetchInterval: 60_000,
    queryFn: () =>
      refreshGroupDrives({
        cache: driveCache,
        epochKeyFor: async (epochId) =>
          (await tryCatch(resolveEpochKey({ epochId, groupId }))).data ?? null,
        fetchDrives: (input) => api.groupTracking.drives.query(input),
        fromHour: Math.floor(driveWindowStart.getTime() / HOUR_MS),
        groupId,
        now: Date.now(),
      }),
  });

  const crashAlerts = useQuery({
    queryKey: ["viewerCrashAlerts", groupId],
    enabled: groupId !== "" && category === null,
    refetchInterval: 60_000,
    queryFn: async () =>
      (
        await openCrashAlerts({
          alerts: (await api.crashAlerts.group.query({ groupId })).alerts,
          resolveEpochKey,
        })
      ).opened,
  });

  const groupPicker = group ? (
    <GroupPicker
      groupId={groupId}
      onChange={(next) => {
        setPickedGroupId(next);
        setCategory(null);
      }}
    />
  ) : null;

  const filterBar = (
    <fieldset
      aria-label="Filter history"
      className="flex min-w-0 flex-none gap-4 overflow-x-auto border-b border-border px-4"
    >
      {historyFilters.map((filter) => {
        const selected = filter.category === category;
        return (
          <button
            key={filter.label}
            type="button"
            aria-pressed={selected}
            onClick={() => setCategory(filter.category)}
            className={`border-b-2 py-2 whitespace-nowrap ${
              selected
                ? "border-action font-semibold text-foreground"
                : "border-transparent font-medium text-secondary-text"
            }`}
          >
            {filter.label}
          </button>
        );
      })}
    </fieldset>
  );

  const tryAgain = (
    <button
      type="button"
      disabled={history.isFetching}
      onClick={() => void history.refetch()}
      className="h-9 flex-none rounded-lg border border-tertiary-text px-3.5 font-semibold disabled:opacity-60"
    >
      Try again
    </button>
  );

  const body = () => {
    if (groupId === "") {
      return (
        <p className="py-6 text-center text-tertiary-text">
          You’re not in any groups yet. Join or create one in the app.
        </p>
      );
    }
    if (history.isPending) {
      return (
        <p className="flex justify-center py-6">
          <span
            role="status"
            aria-label="Loading"
            className="size-5 animate-spin rounded-full border-2 border-tertiary-text border-t-transparent"
          />
        </p>
      );
    }
    if (history.isError && !history.data) {
      return (
        <div className="py-4">
          <p className="font-display text-base font-semibold">Couldn’t load history</p>
          <p className="mb-3 text-secondary-text">Check your connection and try again.</p>
          {tryAgain}
        </div>
      );
    }
    const serverItems = history.data.pages.flatMap((page) => page.items);
    const uses24HourClock = localeUses24HourClock();
    const crashItems =
      category === null
        ? crashHistoryItems(
            crashAlerts.data ?? [],
            {
              name: (personId) => memberName(personId) ?? "Someone",
              speed: (metersPerSecond) => formatSpeed(metersPerSecond, units.speed),
              time: (ms) => formatTimelineClock(ms, uses24HourClock),
            },
            (personId, deviceName) =>
              ownedDeviceName({
                deviceName,
                ownerNames: memberNames(personId),
                isYou: personId === userId,
              }),
          )
        : [];
    const driveItems =
      category === null
        ? driveHistoryItems({
            drives: drives.data ?? [],
            nameOf: (personId) => memberName(personId) ?? "Someone",
            units,
          })
        : [];
    const sections = groupByDay({
      items: mergeHistoryItems({
        extraItems: [...crashItems, ...driveItems],
        hasOlder: history.hasNextPage,
        serverItems,
      }),
      now: new Date(),
    }).flatMap((section) => {
      const lines = section.items.flatMap(
        (
          item,
        ): {
          at: Date;
          chips: readonly string[];
          drive: { senderUserId: string; start: number } | null;
          id: string;
          note: string | null;
          text: string;
        }[] => {
          if (item.kind === "group") {
            const text = describeGroupEvent({ event: item, memberName, userId });
            return text
              ? [{ at: item.at, chips: [], drive: null, id: item.id, note: null, text }]
              : [];
          }
          if (item.kind === "place") {
            const { device, action } = describePlaceVisit({
              visit: item,
              ownerNames: memberNames(item.userId),
              userId,
            });
            const text = `${device} ${action} ${item.placeName}`;
            return [{ at: item.at, chips: [], drive: null, id: item.id, note: null, text }];
          }
          if (item.kind === "crash") {
            return [
              { at: item.at, chips: [], drive: null, id: item.id, note: null, text: item.text },
            ];
          }
          const start = drives.data?.find(
            (drive) => drive.driveId === item.driveId && drive.senderUserId === item.senderUserId,
          )?.record?.start.time;
          return [
            {
              at: item.at,
              chips: item.chips,
              drive: start === undefined ? null : { senderUserId: item.senderUserId, start },
              id: item.id,
              note: item.note,
              text: item.title,
            },
          ];
        },
      );
      return lines.length > 0 ? [{ ...section, lines }] : [];
    });

    return (
      <>
        {history.isError ? (
          <div className="mt-3 flex items-center gap-3 rounded-lg bg-container px-3 py-2">
            <p className="min-w-0 flex-1 text-sm">
              Couldn’t reach the server, so this may be out of date.
            </p>
            {tryAgain}
          </div>
        ) : null}
        {sections.length === 0 ? (
          <p className="py-6 text-center text-tertiary-text">
            {historyFilters.find((filter) => filter.category === category)?.empty}
          </p>
        ) : null}
        {sections.map((section) => (
          <section key={section.key} aria-label={section.title}>
            <h2 className="mt-4 mb-1 text-[13px] font-semibold text-secondary-text">
              {section.title}
            </h2>
            <ul>
              {section.lines.map((line) => {
                const content = (
                  <>
                    <time
                      dateTime={line.at.toISOString()}
                      className="font-display text-[15px] font-semibold tabular-nums"
                    >
                      {formatTimelineClock(line.at.getTime(), uses24HourClock)}
                    </time>
                    <span>
                      {line.text}
                      {line.chips.length > 0 ? (
                        <span className="block text-sm text-secondary-text">
                          {line.chips.join(", ")}
                        </span>
                      ) : null}
                      {line.note ? (
                        <span className="block text-sm text-secondary-text">{line.note}</span>
                      ) : null}
                    </span>
                  </>
                );
                const { drive } = line;
                return (
                  <li key={line.id} className="border-b border-border">
                    {drive ? (
                      <button
                        type="button"
                        onClick={() => showDrive(drive)}
                        className="grid w-full grid-cols-[52px_1fr] items-baseline gap-2 py-2 text-left hover:bg-tint"
                      >
                        {content}
                      </button>
                    ) : (
                      <div className="grid grid-cols-[52px_1fr] items-baseline gap-2 py-2">
                        {content}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
        {history.hasNextPage ? (
          <button
            type="button"
            aria-busy={history.isFetchingNextPage}
            disabled={history.isFetchingNextPage}
            onClick={() => void history.fetchNextPage()}
            className="mt-4 font-semibold text-primary-text underline underline-offset-3 disabled:opacity-60"
          >
            Show older
          </button>
        ) : null}
        <p className="mt-3 text-sm text-secondary-text">History is kept for 14 days.</p>
      </>
    );
  };

  return (
    <Panel title="History" side="left" wide actions={groupPicker}>
      {groupId === "" ? null : filterBar}
      <div className="min-h-0 flex-1 overflow-auto px-4 pb-4">{body()}</div>
    </Panel>
  );
};
