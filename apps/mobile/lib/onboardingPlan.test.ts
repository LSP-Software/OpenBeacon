import { describe, expect, test } from "bun:test";
import {
  completeOnboardingSteps,
  nextOnboardingStep,
  onboardingPosition,
  planOnboarding,
} from "./onboardingPlan.ts";

const nothingAllowed = {
  notificationsEnabled: false,
  location: { missing: ["foreground" as const] },
  hasRecoveryPhrase: false,
  appLockEnabled: false,
  drivesAvailable: true,
  hasPendingInvite: false,
};
const everythingAllowed = {
  notificationsEnabled: true,
  location: { missing: [] },
  hasRecoveryPhrase: true,
  appLockEnabled: true,
  drivesAvailable: true,
  hasPendingInvite: false,
};

describe("planOnboarding", () => {
  test("a new account goes through every step except restoring", () => {
    expect(planOnboarding({ kind: "newAccount", ...nothingAllowed })).toEqual([
      "profile",
      "name",
      "notifications",
      "location",
      "background",
      "drives",
      "history",
      "recovery",
      "appLock",
      "group",
    ]);
  });

  test("a new phone on an existing account must restore first and never asks for a phrase", () => {
    expect(planOnboarding({ kind: "newDevice", ...nothingAllowed })).toEqual([
      "restore",
      "name",
      "notifications",
      "location",
      "background",
      "appLock",
    ]);
  });

  test("signing in again on a set-up phone only asks for what is missing", () => {
    expect(planOnboarding({ kind: "returning", ...everythingAllowed })).toEqual([]);
    expect(
      planOnboarding({
        kind: "returning",
        ...everythingAllowed,
        notificationsEnabled: false,
        appLockEnabled: false,
        location: { missing: ["background"] },
      }),
    ).toEqual(["notifications", "background"]);
  });

  test("permissions already granted are skipped", () => {
    expect(planOnboarding({ kind: "newAccount", ...everythingAllowed })).toEqual([
      "profile",
      "name",
      "drives",
      "history",
      "group",
    ]);
  });

  test("only missing precise location asks again for location but not background", () => {
    expect(
      planOnboarding({
        kind: "returning",
        ...everythingAllowed,
        location: { missing: ["precise"] },
      }),
    ).toEqual(["location"]);
  });

  test("only a new account chooses Drive detection and how much history to share", () => {
    expect(planOnboarding({ kind: "newDevice", ...nothingAllowed })).not.toContain("drives");
    expect(planOnboarding({ kind: "newDevice", ...nothingAllowed })).not.toContain("history");
    expect(planOnboarding({ kind: "returning", ...nothingAllowed, appLockEnabled: true })).toEqual([
      "notifications",
      "location",
      "background",
    ]);
  });

  test("a phone without Drive detection skips the drives step but still chooses history", () => {
    expect(
      planOnboarding({ kind: "newAccount", ...everythingAllowed, drivesAvailable: false }),
    ).toEqual(["profile", "name", "history", "group"]);
  });

  test("someone who signed up from an invite isn't asked for a first group", () => {
    expect(
      planOnboarding({ kind: "newAccount", ...nothingAllowed, hasPendingInvite: true }),
    ).not.toContain("group");
  });

  test("a new account that already has a phrase skips the recovery step", () => {
    expect(
      planOnboarding({ kind: "newAccount", ...nothingAllowed, hasRecoveryPhrase: true }),
    ).not.toContain("recovery");
  });
});

describe("onboarding progress", () => {
  const progress = {
    kind: "newDevice" as const,
    steps: ["restore" as const, "name" as const, "notifications" as const, "appLock" as const],
    done: [],
  };

  test("completing a later step also completes the steps before it", () => {
    const { progress: next, next: step } = completeOnboardingSteps(progress, ["name"]);
    expect(next.done).toEqual(["restore", "name"]);
    expect(step).toBe("notifications");
    expect(nextOnboardingStep(next)).toBe("notifications");
  });

  test("there is no next step once everything is done", () => {
    const { progress: next, next: step } = completeOnboardingSteps(progress, ["appLock"]);
    expect(step).toBeNull();
    expect(nextOnboardingStep(next)).toBeNull();
  });

  test("going back two steps then continuing walks forward through the step in between", () => {
    const atAppLock = {
      ...progress,
      done: ["restore" as const, "name" as const, "notifications" as const],
    };

    const fromName = completeOnboardingSteps(atAppLock, ["name"]);
    expect(fromName.next).toBe("notifications");
    expect(fromName.progress.done).toEqual(atAppLock.done);

    expect(completeOnboardingSteps(fromName.progress, ["notifications"]).next).toBe("appLock");
  });

  test("completing several steps at once moves on from the latest of them", () => {
    const { progress: next, next: step } = completeOnboardingSteps(progress, [
      "notifications",
      "name",
    ]);
    expect(next.done).toEqual(["restore", "name", "notifications"]);
    expect(step).toBe("appLock");
  });

  test("a completed step outside the plan never sends anyone back to a skipped step", () => {
    const location = {
      kind: "returning" as const,
      steps: ["notifications" as const, "location" as const, "recovery" as const],
      done: [],
    };

    const { progress: next, next: step } = completeOnboardingSteps(location, [
      "location",
      "background",
    ]);
    expect(next.done).toEqual(["notifications", "location", "background"]);
    expect(step).toBe("recovery");
  });

  test("only completing steps outside the plan carries on with the first unfinished step", () => {
    const halfway = { ...progress, done: ["restore" as const, "name" as const] };

    const { progress: next, next: step } = completeOnboardingSteps(halfway, ["background"]);
    expect(next.done).toEqual(["restore", "name", "background"]);
    expect(step).toBe("notifications");
    expect(completeOnboardingSteps(next, ["background"]).next).toBe("notifications");
  });

  test("with nothing left anywhere there is no next step", () => {
    const finished = { ...progress, done: [...progress.steps] };

    expect(completeOnboardingSteps(finished, ["background"]).next).toBeNull();
    expect(completeOnboardingSteps(finished, []).next).toBeNull();
    expect(completeOnboardingSteps({ ...progress, steps: null }, ["name"]).next).toBeNull();
  });

  test("no plan yet means no next step", () => {
    expect(nextOnboardingStep({ ...progress, steps: null })).toBeNull();
  });

  test("position counts every planned step and never goes back to restoring", () => {
    expect(onboardingPosition(progress, "name")).toEqual({
      number: 2,
      total: 4,
      previous: null,
    });
    expect(onboardingPosition(progress, "notifications")).toEqual({
      number: 3,
      total: 4,
      previous: "name",
    });
    expect(onboardingPosition(progress, "recovery")).toBeNull();
  });
});
