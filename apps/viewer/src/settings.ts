import { defaultUnits } from "@openbeacon/client-core/units.ts";
import { useSyncExternalStore } from "react";
import { z } from "zod";

const STORAGE_KEY = "openbeacon.viewer.settings";

const settingsSchema = z.object({
  speed: z.enum(["auto", "mph", "kmh"]).catch("auto"),
  distance: z.enum(["auto", "mi", "km"]).catch("auto"),
  theme: z.enum(["system", "light", "dark"]).catch("system"),
  hiddenGroups: z.array(z.string()).catch([]),
  mapLabels: z.boolean().catch(true),
  boardFolded: z.boolean().nullable().catch(null),
  dismissedCrashAlerts: z.array(z.string()).catch([]),
});

export type ViewerSettings = z.infer<typeof settingsSchema>;

const defaults: ViewerSettings = {
  speed: "auto",
  distance: "auto",
  theme: "system",
  hiddenGroups: [],
  mapLabels: true,
  boardFolded: null,
  dismissedCrashAlerts: [],
};
const listeners = new Set<() => void>();

let inMemory = false;

const read = (): ViewerSettings => {
  if (inMemory) return defaults;
  const stored = localStorage.getItem(STORAGE_KEY);
  if (!stored) return defaults;
  const parsed = settingsSchema.safeParse(JSON.parse(stored));
  return parsed.success ? parsed.data : defaults;
};

let current: ViewerSettings | null = null;

const snapshot = () => {
  current ??= read();
  return current;
};

const publish = (next: ViewerSettings | null) => {
  current = next;
  for (const listener of listeners) listener();
};

export const updateSettings = (change: Partial<ViewerSettings>) => {
  const next = { ...snapshot(), ...change };
  if (!inMemory) localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  publish(next);
};

export const wipeSettings = () => {
  localStorage.removeItem(STORAGE_KEY);
  publish(null);
};

export const keepSettingsInMemory = (memory: boolean) => {
  if (memory === inMemory) return;
  inMemory = memory;
  publish(null);
};

addEventListener("storage", (event) => {
  if (!inMemory && "key" in event && event.key === STORAGE_KEY) publish(null);
});

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const useSettings = () => useSyncExternalStore(subscribe, snapshot);

export const browserUnits = () =>
  defaultUnits({
    measurementSystem: null,
    regionCode: new Intl.Locale(navigator.language).maximize().region ?? null,
  });

export const resolveUnits = (settings: ViewerSettings) => {
  const browser = browserUnits();
  return {
    speed: settings.speed === "auto" ? browser.speed : settings.speed,
    distance: settings.distance === "auto" ? browser.distance : settings.distance,
  };
};
