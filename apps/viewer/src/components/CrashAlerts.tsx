import type { CrashIncident } from "@openbeacon/client-core/crashAlertInbox.ts";
import {
  formatTimelineClock,
  localeUses24HourClock,
} from "@openbeacon/client-core/timelineClock.ts";
import { formatSpeed } from "@openbeacon/client-core/units.ts";
import { describeCrash } from "../crashAlerts.ts";
import { resolveUnits, useSettings } from "../settings.ts";
import { CircleCheckIcon, TriangleAlertIcon } from "./icons.tsx";

const crashColors = { backgroundColor: "#FBDCD8", color: "#2A0A0C" };
const okColors = { backgroundColor: "#E6F2EA", color: "#1E6B3A" };

const useCrashText = (incident: CrashIncident, name: string, now: number) => {
  const units = resolveUnits(useSettings());
  const uses24HourClock = localeUses24HourClock();
  return describeCrash({
    incident,
    name,
    now,
    speed: (metersPerSecond) => formatSpeed(metersPerSecond, units.speed),
    time: (ms) => formatTimelineClock(ms, uses24HourClock),
  });
};

export const CrashBlock = ({
  incident,
  name,
  now,
}: {
  incident: CrashIncident;
  name: string;
  now: number;
}) => {
  const text = useCrashText(incident, name, now);
  return (
    <>
      <div
        className="mt-3 flex gap-2.5 rounded-xl p-3 text-sm"
        style={incident.ok ? okColors : crashColors}
      >
        {incident.ok ? <CircleCheckIcon size={20} /> : <TriangleAlertIcon size={20} />}
        <div className="min-w-0 flex-1">
          <p className="font-semibold">{text.title}</p>
          <p>{text.body}</p>
        </div>
      </div>
      {text.help ? <p className="mt-2 text-sm text-secondary-text">{text.help}</p> : null}
    </>
  );
};

const CrashPopup = ({
  incident,
  name,
  now,
  onDismiss,
  onShow,
}: {
  incident: CrashIncident;
  name: string;
  now: number;
  onDismiss: () => void;
  onShow: () => void;
}) => {
  const text = useCrashText(incident, name, now);
  return (
    <section
      role="alert"
      className="pointer-events-auto flex gap-3 rounded-xl p-3.5 shadow-lift"
      style={crashColors}
    >
      <TriangleAlertIcon size={22} />
      <div className="min-w-0 flex-1">
        <h2 className="font-display text-lg leading-tight font-semibold">{name}</h2>
        <p className="font-semibold">{text.title}</p>
        <p className="text-sm">{text.body}</p>
        <p className="mt-1.5 text-sm">{text.help}</p>
        <div className="mt-2.5 flex gap-2">
          <button
            type="button"
            onClick={onShow}
            className="h-9 rounded-lg px-3.5 font-semibold text-white"
            style={{ backgroundColor: crashColors.color }}
          >
            Show on map
          </button>
          <button
            type="button"
            onClick={onDismiss}
            className="h-9 rounded-lg border px-3.5 font-semibold"
            style={{ borderColor: crashColors.color }}
          >
            Dismiss
          </button>
        </div>
      </div>
    </section>
  );
};

export const CrashAlerts = ({
  crashes,
  nameOf,
  now,
  onDismiss,
  onShow,
}: {
  crashes: readonly CrashIncident[];
  nameOf: (userId: string) => string;
  now: number;
  onDismiss: (incident: CrashIncident) => void;
  onShow: (incident: CrashIncident) => void;
}) =>
  crashes.length === 0 ? null : (
    <div className="pointer-events-none absolute top-[116px] right-16 left-3 flex max-h-[calc(100%-132px)] flex-col gap-2 overflow-y-auto wide:top-[76px] wide:right-auto wide:left-1/2 wide:w-[400px] wide:-translate-x-1/2">
      {crashes.map((incident) => (
        <CrashPopup
          key={incident.key}
          incident={incident}
          name={nameOf(incident.userId)}
          now={now}
          onDismiss={() => onDismiss(incident)}
          onShow={() => onShow(incident)}
        />
      ))}
    </div>
  );
