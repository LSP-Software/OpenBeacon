import {
  GROUP_COLOR_PALETTE,
  type GroupColor,
  isGroupColor,
} from "@openbeacon/client-core/groupColor.ts";
import { storage } from "./storage.ts";

const STORAGE_PREFIX = "group.color.";
const storageKey = (groupId: string) => `${STORAGE_PREFIX}${groupId}`;

const listeners = new Set<() => void>();
let revision = 0;

export const getGroupColor = (groupId: string): GroupColor => {
  const stored = storage.getString(storageKey(groupId));
  if (isGroupColor(stored)) {
    return stored;
  }
  return GROUP_COLOR_PALETTE[0];
};

export const getGroupColorRevision = () => revision;

export const subscribeToGroupColorChanges = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

const notifyListeners = () => {
  revision += 1;
  for (const listener of listeners) {
    listener();
  }
};

export const setGroupColor = (groupId: string, color: GroupColor) => {
  if (!isGroupColor(color)) {
    throw new Error("Group colour must be chosen from the palette");
  }
  if (storage.getString(storageKey(groupId)) === color) return;
  storage.set(storageKey(groupId), color);
  notifyListeners();
};

let readCiphertexts: { userId: string; byGroup: Map<string, string> } | null = null;

export const getReadGroupColorCiphertexts = (userId: string) =>
  readCiphertexts?.userId === userId ? readCiphertexts.byGroup : null;

export const setReadGroupColorCiphertexts = (userId: string, byGroup: Map<string, string>) => {
  readCiphertexts = { userId, byGroup };
};

export const clearGroupColors = () => {
  readCiphertexts = null;
  for (const key of storage.getAllKeys()) {
    if (key.startsWith(STORAGE_PREFIX)) storage.remove(key);
  }
  notifyListeners();
};
