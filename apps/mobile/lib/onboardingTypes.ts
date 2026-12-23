export type OnboardingStep =
  | "restore"
  | "profile"
  | "name"
  | "notifications"
  | "location"
  | "background"
  | "drives"
  | "history"
  | "recovery"
  | "appLock"
  | "group";

export type OnboardingKind = "newAccount" | "newDevice" | "returning";

export type OnboardingProgress = {
  kind: OnboardingKind;
  steps: OnboardingStep[] | null;
  done: OnboardingStep[];
};
