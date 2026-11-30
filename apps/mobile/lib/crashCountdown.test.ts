import { beforeEach, describe, expect, mock, test } from "bun:test";
import type { CrashCountdownState } from "../modules/openbeacon-tracking/index.ts";

let nativeState: CrashCountdownState | null = null;
const shownCalls: boolean[] = [];
let countdownListener: (() => void) | null = null;
let appStateListener: ((next: string) => void) | null = null;
const appState = { currentState: "active" };

mock.module("../modules/openbeacon-tracking/index.ts", () => ({
  default: {
    crashCountdown: () => nativeState,
    setCrashCountdownShown: (shown: boolean) => {
      shownCalls.push(shown);
    },
    answerCrashCountdown: async () => {},
    addListener: (_event: string, listener: () => void) => {
      countdownListener = listener;
      return { remove: () => (countdownListener = null) };
    },
  },
}));
mock.module("react-native", () => ({
  AppState: {
    get currentState() {
      return appState.currentState;
    },
    addEventListener: (_event: string, listener: (next: string) => void) => {
      appStateListener = listener;
      return { remove: () => (appStateListener = null) };
    },
  },
  Platform: { OS: "android" },
}));

const { crashCountdownView, getCrashCountdown, hideCrashCountdown, subscribeToCrashCountdown } =
  await import("./crashCountdown.ts");

const state = (overrides: Partial<CrashCountdownState> = {}): CrashCountdownState => ({
  phase: "counting",
  test: false,
  endsAt: 1_060_000,
  crashAt: 1_000_000,
  place: "High Street",
  speedBefore: "42 mph",
  groups: "Family",
  groupCount: 1,
  alertGroups: ["Family"],
  deliveries: null,
  sharingUntil: null,
  emergencyNumber: "999",
  ...overrides,
});

const fire = () => countdownListener?.();

describe("crashCountdownView", () => {
  test("counts whole seconds up, like the notification", () => {
    expect(crashCountdownView(state(), 1_000_000)).toEqual({ screen: "counting", secondsLeft: 60 });
    expect(crashCountdownView(state(), 1_047_000)).toEqual({ screen: "counting", secondsLeft: 13 });
    expect(crashCountdownView(state(), 1_059_001)).toEqual({ screen: "counting", secondsLeft: 1 });
    expect(crashCountdownView(state(), 1_070_000)).toEqual({ screen: "counting", secondsLeft: 0 });
  });

  test("a sent alert waits for signal until a group has it", () => {
    expect(crashCountdownView(state({ phase: "sent" }), 0).screen).toBe("waiting");
    expect(
      crashCountdownView(
        state({ phase: "sent", deliveries: [{ group: "Family", sentAt: null }] }),
        0,
      ).screen,
    ).toBe("waiting");
    expect(
      crashCountdownView(
        state({
          phase: "sent",
          deliveries: [
            { group: "Family", sentAt: null },
            { group: "Work", sentAt: 1_061_000 },
          ],
        }),
        0,
      ).screen,
    ).toBe("sent");
  });

  test("a finished Try it shows its own screen", () => {
    expect(crashCountdownView(state({ phase: "testFinished", test: true }), 0).screen).toBe(
      "testFinished",
    );
  });
});

describe("the in-app crash countdown", () => {
  beforeEach(() => {
    nativeState = null;
    shownCalls.length = 0;
    appState.currentState = "active";
  });

  const watch = () => subscribeToCrashCountdown(() => {});

  test("opening the app during a countdown shows it and tells the phone it's on screen", () => {
    nativeState = state();
    const stop = watch();

    expect(getCrashCountdown()).toEqual({ state: nativeState, hidden: false });
    expect(shownCalls).toEqual([true]);
    stop();
    expect(shownCalls).toEqual([true, false]);
  });

  test("a countdown that starts while the app is open appears, and goes when answered", () => {
    const stop = watch();
    expect(getCrashCountdown().state).toBeNull();

    nativeState = state();
    fire();
    expect(getCrashCountdown().state?.phase).toBe("counting");
    expect(shownCalls).toEqual([true]);

    nativeState = null;
    fire();
    expect(getCrashCountdown().state).toBeNull();
    expect(shownCalls).toEqual([true, false]);
    stop();
  });

  test("the countdown can't be put away while it's counting", () => {
    nativeState = state();
    const stop = watch();

    hideCrashCountdown();
    expect(getCrashCountdown().hidden).toBe(false);
    stop();
  });

  test("a sent alert put away stays away until the app is opened again", () => {
    nativeState = state({ phase: "sent", deliveries: [{ group: "Family", sentAt: null }] });
    const stop = watch();

    hideCrashCountdown();
    expect(getCrashCountdown().hidden).toBe(true);
    expect(shownCalls).toEqual([true, false]);

    nativeState = state({ phase: "sent", deliveries: [{ group: "Family", sentAt: 1_061_000 }] });
    fire();
    expect(getCrashCountdown().hidden).toBe(true);

    appState.currentState = "background";
    appStateListener?.("background");
    appState.currentState = "active";
    appStateListener?.("active");
    expect(getCrashCountdown().hidden).toBe(false);
    expect(shownCalls).toEqual([true, false, true]);
    stop();
  });

  test("a new countdown after a put-away alert shows straight away", () => {
    nativeState = state({ phase: "sent", deliveries: [{ group: "Family", sentAt: 1_061_000 }] });
    const stop = watch();
    hideCrashCountdown();

    nativeState = null;
    fire();
    nativeState = state({ crashAt: 2_000_000, endsAt: 2_060_000 });
    fire();
    expect(getCrashCountdown()).toEqual({ state: nativeState, hidden: false });
    stop();
  });

  test("leaving the app tells the phone the countdown is off screen, so the alarm notification comes back", () => {
    nativeState = state();
    const stop = watch();

    appState.currentState = "background";
    appStateListener?.("background");
    expect(shownCalls).toEqual([true, false]);

    appState.currentState = "active";
    appStateListener?.("active");
    expect(shownCalls).toEqual([true, false, true]);
    stop();
  });
});
