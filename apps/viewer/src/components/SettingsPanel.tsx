import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { describeExpiryTime } from "../relink.ts";
import { type ViewerSettings, updateSettings, useSettings } from "../settings.ts";
import { useViewer } from "../viewer.tsx";
import { Panel } from "./Panel.tsx";

const RadioList = <T extends string>({
  legend,
  onChange,
  options,
  value,
}: {
  legend: string;
  onChange: (value: T) => void;
  options: [T, string][];
  value: T;
}) => (
  <fieldset className="border-t border-border py-3">
    <legend className="float-left mb-2 w-full font-display text-base font-semibold">
      {legend}
    </legend>
    {options.map(([option, label]) => (
      <label key={option} className="clear-both flex items-center gap-2.5 py-1.5">
        <input
          type="radio"
          name={legend}
          checked={value === option}
          onChange={() => onChange(option)}
          className="m-0 size-[18px] flex-none accent-action"
        />
        {label}
      </label>
    ))}
  </fieldset>
);

const formatDay = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "long" });

export const SettingsPanel = () => {
  const settings = useSettings();
  const { keys, signOut } = useViewer();
  const [signingOut, setSigningOut] = useState(false);
  const change = (update: Partial<ViewerSettings>) => updateSettings(update);

  return (
    <Panel title="Settings" side="right">
      <div className="px-4 pb-4 [&>fieldset:first-child]:border-t-0 wide:[&>fieldset:first-child]:border-t">
        <RadioList
          legend="Speed"
          value={settings.speed}
          onChange={(speed) => change({ speed })}
          options={[
            ["auto", "Match this browser’s region"],
            ["mph", "Miles per hour (mph)"],
            ["kmh", "Kilometres per hour (km/h)"],
          ]}
        />
        <RadioList
          legend="Distance"
          value={settings.distance}
          onChange={(distance) => change({ distance })}
          options={[
            ["auto", "Match this browser’s region"],
            ["mi", "Miles and feet"],
            ["km", "Kilometres and metres"],
          ]}
        />
        <RadioList
          legend="Theme"
          value={settings.theme}
          onChange={(theme) => change({ theme })}
          options={[
            ["system", "Match this browser"],
            ["light", "Light"],
            ["dark", "Dark"],
          ]}
        />
        <div className="border-t border-border pt-3">
          <p className="mb-3 text-secondary-text">
            Linked by {keys.phoneName ?? "your phone"} on {formatDay(keys.linkedAt)}.{" "}
            {keys.sharedComputer
              ? `This web viewer signs out when you close this tab, or at ${describeExpiryTime(keys.expiresAt)} at the latest. To be sure, sign out here before you go.`
              : `This web viewer signs out on ${formatDay(keys.expiresAt)}.`}
          </p>
          <button
            type="button"
            disabled={signingOut}
            onClick={() => {
              setSigningOut(true);
              void signOut();
            }}
            className="h-10 rounded-lg border border-tertiary-text px-4 font-semibold disabled:opacity-60"
          >
            Sign out
          </button>
        </div>
        <div className="mt-4 flex gap-5 border-t border-border pt-3">
          <Link to="/settings/feedback" className="font-semibold underline underline-offset-3">
            Send feedback
          </Link>
          <a
            href="licences.txt"
            target="_blank"
            rel="noreferrer"
            className="text-secondary-text underline underline-offset-3"
          >
            Licences
          </a>
        </div>
      </div>
    </Panel>
  );
};
