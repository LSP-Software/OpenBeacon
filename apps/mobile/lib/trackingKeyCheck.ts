import { storage } from "./storage.ts";

const KEY_CHECK_KEY = "tracking.keyCheck";
const KEY_STATE_KEY = "tracking.keyState";
const CURSOR_GROUP_KEY = "tracking.cursorGroup";
const KEY_CHECK_INTERVAL_MS = 4 * 60 * 1000;
const WATCHED_KEY_CHECK_INTERVAL_MS = 30 * 60 * 1000;
const KEY_STATE_FRESH_MS = 10 * 60 * 1000;

let checkedMembership: string | null = null;
let notedMembership: string | null = null;
let staleGeneration = 0;
let lastCheckIncomplete = false;

type GroupMembers = { id: string; members: { id: string }[] }[];

export const getMembershipSignature = (groups: GroupMembers) =>
  groups
    .map(
      ({ id, members }) =>
        `${id}:${members
          .map((member) => member.id)
          .sort()
          .join(",")}`,
    )
    .sort()
    .join("|");

const readStamped = (key: string) => {
  const stored = storage.getString(key);
  if (!stored) return null;
  const separator = stored.indexOf(" ");
  return {
    elapsed: Date.now() - Number(stored.slice(0, separator)),
    value: stored.slice(separator + 1),
  };
};

const incompleteCheck = (scope: string) => `incomplete ${scope}`;

const isRecent = (elapsed: number, limitMs: number) => elapsed >= 0 && elapsed < limitMs;

export const isTrackingKeyCheckDue = (scope: string) => {
  const check = readStamped(KEY_CHECK_KEY);
  if (check?.value === incompleteCheck(scope)) {
    return !isRecent(check.elapsed, KEY_CHECK_INTERVAL_MS);
  }
  if (!check || check.value !== scope) return true;
  const keyState = readStamped(KEY_STATE_KEY);
  const interval =
    keyState && isRecent(keyState.elapsed, KEY_STATE_FRESH_MS)
      ? WATCHED_KEY_CHECK_INTERVAL_MS
      : KEY_CHECK_INTERVAL_MS;
  return !isRecent(check.elapsed, interval);
};

export const noteTrackingKeyState = (keyState: string) => {
  const previous = readStamped(KEY_STATE_KEY);
  storage.set(KEY_STATE_KEY, `${Date.now()} ${keyState}`);
  if (previous?.value === keyState) return false;
  markTrackingKeysStale();
  return true;
};

export const getTrackingKeyCheckGeneration = () => staleGeneration;

export const recordTrackingKeyCheck = ({
  complete,
  generation,
  membership,
  scope,
}: {
  complete: boolean;
  generation: number;
  membership: string;
  scope: string;
}) => {
  checkedMembership = membership;
  if (generation !== staleGeneration) return;
  const retryNow = !complete && !lastCheckIncomplete;
  lastCheckIncomplete = !complete;
  if (retryNow) storage.remove(KEY_CHECK_KEY);
  else storage.set(KEY_CHECK_KEY, `${Date.now()} ${complete ? scope : incompleteCheck(scope)}`);
};

export const hasMembershipChanged = (membership: string) =>
  checkedMembership !== null && checkedMembership !== membership;

export const markTrackingKeysStale = () => {
  staleGeneration += 1;
  lastCheckIncomplete = false;
  storage.remove(KEY_CHECK_KEY);
};

export const clearTrackingKeyCheck = () => {
  staleGeneration += 1;
  lastCheckIncomplete = false;
  storage.remove(KEY_CHECK_KEY);
  storage.remove(KEY_STATE_KEY);
  storage.remove(CURSOR_GROUP_KEY);
  checkedMembership = null;
  notedMembership = null;
};

export const rememberCursorGroup = (owner: string, groups: { id: string }[]) => {
  const groupId = groups.map(({ id }) => id).sort()[0];
  if (groupId) storage.set(CURSOR_GROUP_KEY, `${owner}\n${groupId}`);
  else storage.remove(CURSOR_GROUP_KEY);
};

export const readCursorGroup = (owner: string) => {
  const [storedOwner, groupId] = storage.getString(CURSOR_GROUP_KEY)?.split("\n") ?? [];
  return storedOwner === owner && groupId ? groupId : null;
};

export const noteGroupMembership = (groups: GroupMembers) => {
  const membership = getMembershipSignature(groups);
  if (!hasMembershipChanged(membership)) return false;
  markTrackingKeysStale();
  if (notedMembership === membership) return false;
  notedMembership = membership;
  return true;
};
