import { afterEach, beforeEach, expect, mock, setSystemTime, test } from "bun:test";

const storageValues = new Map<string, string>();

mock.module("./storage.ts", () => ({
  storage: {
    getString: (key: string) => storageValues.get(key),
    remove: (key: string) => storageValues.delete(key),
    set: (key: string, value: string) => {
      storageValues.set(key, value);
    },
  },
}));

const {
  clearTrackingKeyCheck,
  getTrackingKeyCheckGeneration,
  isTrackingKeyCheckDue,
  noteTrackingKeyState,
  readCursorGroup,
  recordTrackingKeyCheck,
  rememberCursorGroup,
} = await import("./trackingKeyCheck.ts");

const minutes = (count: number) => count * 60_000;
const record = (generation = getTrackingKeyCheckGeneration()) =>
  recordTrackingKeyCheck({ complete: true, generation, membership: "", scope: "scope" });
const recordIncomplete = () =>
  recordTrackingKeyCheck({
    complete: false,
    generation: getTrackingKeyCheckGeneration(),
    membership: "",
    scope: "scope",
  });
const start = new Date("2026-11-12T10:00:00.000Z").getTime();

beforeEach(() => {
  storageValues.clear();
  setSystemTime(start);
  clearTrackingKeyCheck();
});

afterEach(() => {
  setSystemTime();
});

test("a key check is due after 4 minutes when uploads report no key state", () => {
  record();
  setSystemTime(start + minutes(3));
  expect(isTrackingKeyCheckDue("scope")).toBe(false);
  setSystemTime(start + minutes(4));
  expect(isTrackingKeyCheckDue("scope")).toBe(true);
});

test("recent key states from uploads stretch the key check to 30 minutes", () => {
  noteTrackingKeyState("state");
  record();
  for (let minute = 0; minute < 30; minute += 5) {
    setSystemTime(start + minutes(minute));
    noteTrackingKeyState("state");
    expect(isTrackingKeyCheckDue("scope")).toBe(false);
  }
  setSystemTime(start + minutes(30));
  expect(isTrackingKeyCheckDue("scope")).toBe(true);
});

test("an old key state falls back to the 4 minute check", () => {
  noteTrackingKeyState("state");
  setSystemTime(start + minutes(11));
  record();
  setSystemTime(start + minutes(15));
  expect(isTrackingKeyCheckDue("scope")).toBe(true);
});

test("a changed key state makes the key check due straight away", () => {
  noteTrackingKeyState("state-1");
  record();
  expect(noteTrackingKeyState("state-1")).toBe(false);
  expect(isTrackingKeyCheckDue("scope")).toBe(false);
  expect(noteTrackingKeyState("state-2")).toBe(true);
  expect(isTrackingKeyCheckDue("scope")).toBe(true);
});

test("the first key state seen isn't trusted without a key check", () => {
  record();
  expect(noteTrackingKeyState("state-1")).toBe(true);
  expect(isTrackingKeyCheckDue("scope")).toBe(true);
});

test("a key check that started before keys went stale doesn't count as fresh", () => {
  const startedAt = getTrackingKeyCheckGeneration();
  noteTrackingKeyState("state-1");
  record(startedAt);
  expect(isTrackingKeyCheckDue("scope")).toBe(true);
  record();
  expect(isTrackingKeyCheckDue("scope")).toBe(false);
});

test("a check that keeps coming back incomplete is retried once straight away, then every 4 minutes", () => {
  noteTrackingKeyState("state");
  recordIncomplete();
  expect(isTrackingKeyCheckDue("scope")).toBe(true);
  recordIncomplete();
  expect(isTrackingKeyCheckDue("scope")).toBe(false);
  expect(isTrackingKeyCheckDue("other")).toBe(true);
  setSystemTime(start + minutes(4));
  noteTrackingKeyState("state");
  expect(isTrackingKeyCheckDue("scope")).toBe(true);
  recordIncomplete();
  expect(isTrackingKeyCheckDue("scope")).toBe(false);
  noteTrackingKeyState("state-2");
  expect(isTrackingKeyCheckDue("scope")).toBe(true);
});

test("a different scope is always due", () => {
  record();
  expect(isTrackingKeyCheckDue("other")).toBe(true);
});

test("signing out forgets the key state", () => {
  noteTrackingKeyState("state-1");
  clearTrackingKeyCheck();
  expect(noteTrackingKeyState("state-1")).toBe(true);
});

test("the group used for place alerts belongs to one account and is forgotten with the key check", () => {
  const owner = JSON.stringify(["https://api.example.test", "user-1"]);
  rememberCursorGroup(owner, [{ id: "group-b" }, { id: "group-a" }]);
  expect(readCursorGroup(owner)).toBe("group-a");
  expect(readCursorGroup(JSON.stringify(["https://api.example.test", "user-2"]))).toBeNull();

  rememberCursorGroup(owner, []);
  expect(readCursorGroup(owner)).toBeNull();

  rememberCursorGroup(owner, [{ id: "group-a" }]);
  clearTrackingKeyCheck();
  expect(readCursorGroup(owner)).toBeNull();
});
