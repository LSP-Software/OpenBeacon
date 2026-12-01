import { formatTimelineClock } from "@openbeacon/client-core/timelineClock.ts";
import { formatDistance, formatSpeed } from "@openbeacon/client-core/units.ts";
import { BellOffIcon, CarIcon, SirenIcon } from "lucide-react-native";
import { Pressable, View } from "react-native";
import {
  OnboardingNote,
  OnboardingScreen,
  useAdvanceOnboardingOnce,
} from "../../components/onboarding/OnboardingScreen.tsx";
import { DriveScoreBadge, DrivingEventIcon } from "../../components/timeline/DriveBadges.tsx";
import { Icon } from "../../components/ui/Icon.tsx";
import { ListRow, ListSection } from "../../components/ui/List.tsx";
import { Switch } from "../../components/ui/Switch.tsx";
import { Text } from "../../components/ui/Text.tsx";
import { useUnits } from "../../hooks/useUnits.ts";
import { useUses24HourClock } from "../../hooks/useUses24HourClock.ts";
import { authClient } from "../../lib/auth-client.ts";
import { setCrashAlerts, useCrashAlerts, useCrashCountdownNotices } from "../../lib/crashAlerts.ts";
import { setDriveDetection, useDriveDetection } from "../../lib/driveDetection.ts";
import { thisDeviceNoun } from "../../lib/thisDeviceNoun.ts";

const ExampleDrive = ({ faded }: { faded: boolean }) => {
  const units = useUnits();
  const uses24HourClock = useUses24HourClock();
  const at = (hours: number, minutes: number) =>
    formatTimelineClock(new Date().setHours(hours, minutes, 0, 0), uses24HourClock);
  return (
    <View
      className="gap-3 rounded-3xl bg-card p-4"
      style={{ opacity: faded ? 0.4 : 1 }}
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
    >
      <Text className="text-tertiary text-xs">Example</Text>
      <View className="flex-row items-center gap-3">
        <Icon as={CarIcon} size={24} className="text-foreground" />
        <View className="flex-1">
          <Text className="text-foreground text-base font-semibold">Home to Work</Text>
          <Text className="text-secondary text-sm">{`Today, ${at(8, 12)} to ${at(8, 38)}`}</Text>
        </View>
        <DriveScoreBadge score={86} />
      </View>
      <View className="flex-row flex-wrap gap-x-5 gap-y-2">
        {[
          [formatDistance(18_200, units.distance), "distance"],
          ["26 min", "duration"],
          [formatSpeed(20, units.speed), "top speed"],
        ].map(([value, label]) => (
          <View key={label}>
            <Text className="text-foreground text-lg font-medium">{value}</Text>
            <Text className="text-secondary text-sm">{label}</Text>
          </View>
        ))}
      </View>
      <View className="flex-row gap-2">
        <DrivingEventIcon type="SPEEDING" size={28} />
        <DrivingEventIcon type="HARD_BRAKING" size={28} />
      </View>
    </View>
  );
};

const DrivesStepScreen = () => {
  const noun = thisDeviceNoun();
  const advance = useAdvanceOnboardingOnce();
  const { data: session } = authClient.useSession();
  const on = useDriveDetection();
  const crashAlerts = useCrashAlerts();
  const crashOn = on && crashAlerts;
  const crashCountdownNotices = useCrashCountdownNotices();
  const changeDrives = (next: boolean) => void setDriveDetection(next, session?.user.id);
  const changeCrashAlerts = (next: boolean) => void setCrashAlerts(next);

  return (
    <OnboardingScreen
      step="drives"
      illustration={<ExampleDrive faded={!on} />}
      title="Record your drives"
      description={`When this ${noun} is in a moving vehicle, OpenBeacon records the drive. Your groups see where it started and ended, how far and how fast you went, a Driving score, and possible hard braking, rapid acceleration, phone use and speeding. Drives are end-to-end encrypted, like your location.`}
      primary={{ label: "Continue", onPress: () => advance("drives") }}
    >
      <ListSection>
        <ListRow
          title="Drive detection"
          icon={CarIcon}
          iconColor="teal"
          subtitle={
            on
              ? `On for this ${noun}`
              : `Off on this ${noun}. Your groups see that Drive detection is off.`
          }
          accessibilityRole="switch"
          accessibilityState={{ checked: on }}
          onPress={() => changeDrives(!on)}
          trailing={
            <Switch accessibilityLabel="Drive detection" value={on} onValueChange={changeDrives} />
          }
        />
        <ListRow
          title="Crash alerts"
          icon={SirenIcon}
          iconColor="red"
          subtitle={
            on
              ? `If this ${noun} suspects a crash and nobody taps I’m OK within 60 s, your groups get an alert with the time, place and speed`
              : "Needs Drive detection"
          }
          disabled={!on}
          accessibilityRole="switch"
          accessibilityState={{ checked: crashOn }}
          onPress={on ? () => changeCrashAlerts(!crashAlerts) : undefined}
          trailing={
            <Switch
              accessibilityLabel="Crash alerts"
              value={crashOn}
              disabled={!on}
              onValueChange={changeCrashAlerts}
            />
          }
        />
      </ListSection>
      {crashOn && crashCountdownNotices.canShow === false ? (
        <View className="gap-2 rounded-2xl border border-warning-border bg-warning p-4">
          <View className="flex-row gap-3">
            <Icon as={BellOffIcon} size={20} className="mt-0.5 text-warning-text" />
            <Text className="flex-1 text-warning-text">
              {`Crash countdown notifications are off. If this ${noun} suspects a crash, the alarm sounds, but you can only tap I’m OK by opening OpenBeacon. If you don’t, your groups get a Crash alert after 60 s.`}
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            disabled={crashCountdownNotices.turningOn}
            onPress={crashCountdownNotices.turnOn}
            className="pl-8"
          >
            <Text className="font-semibold text-warning-text">Turn on notifications</Text>
          </Pressable>
        </View>
      ) : null}
      <OnboardingNote
        text={
          on
            ? "Crash alerts can miss a crash or go off when nothing happened. OpenBeacon never contacts emergency services. If you were a passenger, you can mark the drive so it has no Driving score or Driving events. Change this any time in Account → Drive detection."
            : `This ${noun} won’t record drives. You can turn this on any time in Account → Drive detection.`
        }
      />
    </OnboardingScreen>
  );
};

export default DrivesStepScreen;
