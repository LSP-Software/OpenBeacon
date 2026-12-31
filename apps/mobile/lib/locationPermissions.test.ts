import { beforeEach, describe, expect, mock, test } from "bun:test";

let foregroundPermission: {
  status: "granted" | "denied" | "undetermined";
  granted: boolean;
  canAskAgain: boolean;
  ios?: {
    scope: "whenInUse" | "always" | "none";
    accuracy: "full" | "reduced";
  };
  android?: {
    accuracy: "fine" | "coarse" | "none";
  };
};
let backgroundPermission: {
  status: "granted" | "denied" | "undetermined";
  granted: boolean;
  canAskAgain: boolean;
  ios?: {
    scope: "whenInUse" | "always" | "none";
    accuracy: "full" | "reduced";
  };
  android?: {
    accuracy: "fine" | "coarse" | "none";
  };
};

let foregroundRequests = 0;
let servicesOn: () => Promise<boolean> = async () => true;
const reactNative = { Platform: { OS: "android" }, Linking: {} as Record<string, unknown> };
const openedSettings: string[] = [];

mock.module("expo-location", () => ({
  enableNetworkProviderAsync: async () => undefined,
  getForegroundPermissionsAsync: async () => foregroundPermission,
  hasServicesEnabledAsync: () => servicesOn(),
  getBackgroundPermissionsAsync: async () => backgroundPermission,
  requestForegroundPermissionsAsync: async () => {
    foregroundRequests += 1;
    return foregroundPermission;
  },
  requestBackgroundPermissionsAsync: async () => backgroundPermission,
}));

mock.module("react-native", () => reactNative);
mock.module("expo-linking", () => ({
  openSettings: async () => {
    openedSettings.push("app");
  },
}));

const {
  getLocationPermissionState,
  getLocationPermissionWarningDescription,
  getLocationPermissionWarningTitle,
  openLocationServicesSettings,
  requestForegroundLocationPermissions,
}: typeof import("./locationPermissions.ts") = await import("./locationPermissions.ts");

const createPermissionResponse = ({
  status,
  granted,
  ios,
  android,
}: {
  status: "granted" | "denied" | "undetermined";
  granted: boolean;
  ios?: {
    scope: "whenInUse" | "always" | "none";
    accuracy: "full" | "reduced";
  };
  android?: {
    accuracy: "fine" | "coarse" | "none";
  };
}) => ({
  status,
  granted,
  canAskAgain: true,
  expires: "never",
  ...(ios === undefined ? {} : { ios }),
  ...(android === undefined ? {} : { android }),
});

describe("locationPermissions", () => {
  beforeEach(() => {
    foregroundRequests = 0;
    servicesOn = async () => true;
    openedSettings.length = 0;
    reactNative.Platform.OS = "android";
    reactNative.Linking["sendIntent"] = async (action: string) => {
      openedSettings.push(action);
    };
    foregroundPermission = createPermissionResponse({
      status: "denied",
      granted: false,
    });
    backgroundPermission = createPermissionResponse({
      status: "denied",
      granted: false,
    });
  });

  test("marks foreground as missing when foreground permission is denied", async () => {
    const permissionState = await getLocationPermissionState();

    expect(permissionState.missing).toEqual(["foreground"]);
    expect(permissionState.canRequestBackgroundInApp).toBe(false);
  });

  test("does not allow background escalation when precise location is reduced", async () => {
    foregroundPermission = createPermissionResponse({
      status: "granted",
      granted: true,
      ios: {
        scope: "always",
        accuracy: "reduced",
      },
    });

    const permissionState = await getLocationPermissionState();

    expect(permissionState.missing).toEqual(["precise", "background"]);
    expect(permissionState.canRequestBackgroundInApp).toBe(false);
  });

  test("allows in-app background escalation when android foreground is precise and background is denied", async () => {
    foregroundPermission = createPermissionResponse({
      status: "granted",
      granted: true,
      android: {
        accuracy: "fine",
      },
    });

    const permissionState = await getLocationPermissionState();

    expect(permissionState.missing).toEqual(["background"]);
    expect(permissionState.canRequestBackgroundInApp).toBe(true);
  });

  test("does not request background access again after permission is permanently denied", async () => {
    foregroundPermission = createPermissionResponse({
      status: "granted",
      granted: true,
      android: { accuracy: "fine" },
    });
    backgroundPermission = { ...backgroundPermission, canAskAgain: false };
    expect((await getLocationPermissionState()).canRequestBackgroundInApp).toBe(false);
  });

  test("does not allow in-app background escalation for iOS when scope is whenInUse", async () => {
    foregroundPermission = createPermissionResponse({
      status: "granted",
      granted: true,
      ios: {
        scope: "whenInUse",
        accuracy: "full",
      },
    });

    const permissionState = await getLocationPermissionState();

    expect(permissionState.missing).toEqual(["background"]);
    expect(permissionState.canRequestBackgroundInApp).toBe(false);
  });

  test("does not allow in-app background escalation when background is already granted", async () => {
    foregroundPermission = createPermissionResponse({
      status: "granted",
      granted: true,
      ios: {
        scope: "always",
        accuracy: "full",
      },
    });
    backgroundPermission = createPermissionResponse({
      status: "granted",
      granted: true,
      ios: {
        scope: "always",
        accuracy: "full",
      },
    });

    const permissionState = await getLocationPermissionState();

    expect(permissionState.missing).toEqual([]);
    expect(permissionState.canRequestBackgroundInApp).toBe(false);
  });

  test("asks again when only approximate location is allowed", async () => {
    foregroundPermission = createPermissionResponse({
      status: "granted",
      granted: true,
      android: { accuracy: "coarse" },
    });

    await requestForegroundLocationPermissions();

    expect(foregroundRequests).toBe(1);
  });

  test("does not ask again on iOS when only reduced accuracy is allowed", async () => {
    foregroundPermission = createPermissionResponse({
      status: "granted",
      granted: true,
      ios: { scope: "whenInUse", accuracy: "reduced" },
    });

    await requestForegroundLocationPermissions();

    expect(foregroundRequests).toBe(0);
  });

  test("does not ask again when precise location is already allowed", async () => {
    foregroundPermission = createPermissionResponse({
      status: "granted",
      granted: true,
      android: { accuracy: "fine" },
    });

    await requestForegroundLocationPermissions();

    expect(foregroundRequests).toBe(0);
  });

  test("asks when location is not allowed yet", async () => {
    await requestForegroundLocationPermissions();

    expect(foregroundRequests).toBe(1);
  });

  test("formats a precise-only warning", () => {
    expect(
      getLocationPermissionWarningTitle({ locationServicesOn: true, missing: ["precise"] }),
    ).toBe("Precise location is off");
    expect(
      getLocationPermissionWarningDescription(
        { locationServicesOn: true, missing: ["precise"] },
        { crashAlertsOn: true },
      ),
    ).toBe(
      "OpenBeacon doesn’t share your location at all while precise location is off. Turn it on to start sharing.",
    );
  });

  test("formats no warning when nothing is missing", () => {
    expect(getLocationPermissionWarningTitle({ locationServicesOn: true, missing: [] })).toBe("");
    expect(
      getLocationPermissionWarningDescription(
        { locationServicesOn: true, missing: [] },
        { crashAlertsOn: true },
      ),
    ).toBe("");
  });

  test("formats a foreground-only warning", () => {
    expect(
      getLocationPermissionWarningTitle({ locationServicesOn: true, missing: ["foreground"] }),
    ).toBe("Location is off");
    expect(
      getLocationPermissionWarningDescription(
        { locationServicesOn: true, missing: ["foreground"] },
        { crashAlertsOn: true },
      ),
    ).toBe(
      "OpenBeacon doesn’t share your location until you allow location all the time, with precise location on.",
    );
  });

  test("formats a background-only warning", () => {
    expect(
      getLocationPermissionWarningTitle({ locationServicesOn: true, missing: ["background"] }),
    ).toBe("Background location is off");
    expect(
      getLocationPermissionWarningDescription(
        { locationServicesOn: true, missing: ["background"] },
        { crashAlertsOn: true },
      ),
    ).toBe(
      "OpenBeacon doesn’t share your location at all, even while the app is open, until you allow location all the time.",
    );
  });

  test("formats a combined precise and background warning", () => {
    expect(
      getLocationPermissionWarningTitle({
        locationServicesOn: true,
        missing: ["precise", "background"],
      }),
    ).toBe("Precise location and Background location are off");
    expect(
      getLocationPermissionWarningDescription(
        { locationServicesOn: true, missing: ["precise", "background"] },
        { crashAlertsOn: true },
      ),
    ).toBe(
      "OpenBeacon doesn’t share your location until you allow location all the time, with precise location on.",
    );
  });

  test("formats a combined foreground and background warning", () => {
    expect(
      getLocationPermissionWarningTitle({
        locationServicesOn: true,
        missing: ["foreground", "background"],
      }),
    ).toBe("Location access and Background location are off");
    expect(
      getLocationPermissionWarningDescription(
        { locationServicesOn: true, missing: ["foreground", "background"] },
        { crashAlertsOn: true },
      ),
    ).toBe(
      "OpenBeacon doesn’t share your location until you allow location all the time, with precise location on.",
    );
  });

  const grantEverything = () => {
    foregroundPermission = createPermissionResponse({
      status: "granted",
      granted: true,
      android: { accuracy: "fine" },
    });
    backgroundPermission = createPermissionResponse({ status: "granted", granted: true });
  };

  test("warns when the phone's location is switched off without calling a permission missing", async () => {
    grantEverything();
    servicesOn = async () => false;
    const state = await getLocationPermissionState();

    expect(state).toMatchObject({
      locationServicesOn: false,
      missing: [],
      isReadyForSharing: true,
      shouldShowAccountWarning: true,
    });
    expect(getLocationPermissionWarningTitle(state)).toBe("Location is switched off");
    expect(getLocationPermissionWarningDescription(state, { crashAlertsOn: true })).toBe(
      "Your groups can’t see where you are until you turn it back on, and Crash alerts may not work.",
    );
    expect(getLocationPermissionWarningDescription(state, { crashAlertsOn: false })).toBe(
      "Your groups can’t see where you are until you turn it back on.",
    );
  });

  test("the switched-off warning comes before missing permissions", async () => {
    servicesOn = async () => false;
    const state = await getLocationPermissionState();
    expect(state.missing).toEqual(["foreground"]);
    expect(getLocationPermissionWarningTitle(state)).toBe("Location is switched off");
  });

  test("doesn't warn when the phone can't say whether location is on", async () => {
    grantEverything();
    servicesOn = async () => {
      throw new Error("Unavailable");
    };
    expect((await getLocationPermissionState()).shouldShowAccountWarning).toBe(false);
  });

  test("opens Android's location settings, or the app's settings when they can't open", async () => {
    await openLocationServicesSettings();
    expect(openedSettings).toEqual(["android.settings.LOCATION_SOURCE_SETTINGS"]);

    reactNative.Linking["sendIntent"] = async () => {
      throw new Error("No activity found");
    };
    await openLocationServicesSettings();
    expect(openedSettings.at(-1)).toBe("app");
  });

  test("opens the app's page in Settings on iOS", async () => {
    reactNative.Platform.OS = "ios";
    await openLocationServicesSettings();
    expect(openedSettings).toEqual(["app"]);
  });
});
