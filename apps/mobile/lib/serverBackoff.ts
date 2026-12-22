import { addNetworkStateListener } from "expo-network";

const FIRST_WAIT_MS = 15_000;
const MAX_WAIT_MS = 2 * 60_000;

let failures = 0;
let retryAt = 0;

export const isServerBackoffActive = () => {
  const wait = retryAt - Date.now();
  return wait > 0 && wait <= MAX_WAIT_MS;
};

export const noteServerFailure = () => {
  if (isServerBackoffActive()) return;
  retryAt = Date.now() + Math.min(FIRST_WAIT_MS * 2 ** failures, MAX_WAIT_MS);
  failures += 1;
};

export const clearServerBackoff = () => {
  failures = 0;
  retryAt = 0;
};

addNetworkStateListener(clearServerBackoff);
