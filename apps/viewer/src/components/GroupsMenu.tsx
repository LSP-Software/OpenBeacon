import { useEffect, useRef, useState } from "react";
import { useEscape } from "../escape.ts";
import type { MapData } from "../mapData.ts";
import { updateSettings, useSettings } from "../settings.ts";
import { ChevronDownIcon } from "./icons.tsx";
import { Mark } from "./Mark.tsx";

export const GroupsMenu = ({ children, data }: { children: React.ReactNode; data: MapData }) => {
  const [open, setOpen] = useState(false);
  const settings = useSettings();
  const menuRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  useEscape(open, () => {
    setOpen(false);
    buttonRef.current?.focus();
  });
  const canHide = data.groups.length > 1;
  const shownColors = [
    ...new Set(
      data.groups
        .filter((group) => !data.hiddenGroupIds.has(group.id))
        .map((group) => data.getGroupColor(group.id)),
    ),
  ];

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !menuRef.current?.contains(event.target)) setOpen(false);
    };
    addEventListener("pointerdown", closeOutside);
    return () => removeEventListener("pointerdown", closeOutside);
  }, [open]);

  return (
    <div ref={menuRef} className="absolute top-3 left-3 wide:top-4 wide:left-4">
      <div className="flex h-11 items-center gap-3 rounded-xl bg-card pr-2 pl-3.5 shadow-lift">
        <span className="hidden wide:block">
          <Mark size={22} />
        </span>
        <button
          ref={buttonRef}
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((current) => !current)}
          className="flex h-9 items-center gap-2 font-display text-[17px] font-semibold"
        >
          <span aria-hidden="true" className="flex">
            {shownColors.map((color, index) => (
              <i
                key={color}
                className={`size-2.5 rounded-full shadow-[0_0_0_1.5px_var(--color-card)] ${index > 0 ? "-ml-[3px]" : ""}`}
                style={{ backgroundColor: color }}
              />
            ))}
          </span>
          Groups
          <span className="text-tertiary-text">
            <ChevronDownIcon size={18} />
          </span>
        </button>
        <div className="ml-1 hidden h-9 items-center border-l border-border pl-1 wide:flex">
          {children}
        </div>
      </div>
      {open ? (
        <ul className="mt-2 max-h-[60dvh] min-w-[280px] overflow-auto rounded-xl bg-card p-1.5 shadow-lift">
          {data.groups.map((group) => {
            const shown = !data.hiddenGroupIds.has(group.id);
            return (
              <li
                key={group.id}
                className="flex items-center gap-3 rounded-lg px-3 py-2.5 font-semibold"
              >
                <i
                  aria-hidden="true"
                  className="size-2.5 flex-none rounded-full"
                  style={{ backgroundColor: data.getGroupColor(group.id) }}
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{group.name}</span>
                  {data.unreadableGroupIds.has(group.id) ? (
                    <span className="block text-[13px] font-normal text-destructive-text">
                      This web viewer doesn’t have the encryption key for this group, so it can’t
                      read locations shared there.
                    </span>
                  ) : null}
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={shown}
                  aria-label={`Show ${group.name} on the map`}
                  disabled={!canHide}
                  onClick={() =>
                    updateSettings({
                      hiddenGroups: shown
                        ? [...new Set([...settings.hiddenGroups, group.id])]
                        : settings.hiddenGroups.filter((id) => id !== group.id),
                    })
                  }
                  className={`relative h-6 w-10 flex-none rounded-full transition-colors disabled:opacity-50 ${
                    shown ? "bg-action" : "bg-tertiary-text"
                  }`}
                >
                  <span
                    className={`absolute top-[3px] size-[18px] rounded-full bg-white transition-[left] ${
                      shown ? "left-[19px]" : "left-[3px]"
                    }`}
                  />
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
};
