import { Portal } from "@rn-primitives/portal";
import { HistoryIcon, LayersIcon, LocateFixedIcon, ScanIcon } from "lucide-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Button } from "../ui/Button.tsx";
import { Icon } from "../ui/Icon.tsx";
import { Text } from "../ui/Text.tsx";

export const MapTour = ({
  controls,
  hasTimeline,
  onEnd,
  tabBarTop,
  trayTop,
}: {
  controls: { top: number; bottom: number };
  hasTimeline: boolean;
  onEnd: () => void;
  tabBarTop: number;
  trayTop: number | null;
}) => {
  const insets = useSafeAreaInsets();
  const [step, setStep] = useState<0 | 1 | 2>(0);
  const [screen, setScreen] = useState<{
    width: number;
    height: number;
  } | null>(null);
  const spotlight = !screen
    ? null
    : step === 0
      ? trayTop === null
        ? null
        : {
            left: 0,
            top: trayTop,
            width: screen.width,
            height: tabBarTop - trayTop,
          }
      : step === 1
        ? {
            left: screen.width - 68,
            top: controls.top - 8,
            width: 68,
            height: controls.bottom - controls.top + 16,
          }
        : {
            left: (screen.width * 2) / 3,
            top: tabBarTop,
            width: screen.width / 3,
            height: screen.height - tabBarTop,
          };

  return (
    <Portal name="map-tour">
      <View
        className="absolute inset-0"
        collapsable={false}
        accessibilityViewIsModal
        onLayout={(event) => {
          const { width, height } = event.nativeEvent.layout;
          setScreen({ width, height });
        }}
      >
        {!screen ? null : spotlight ? (
          <>
            <View
              className="absolute left-0 right-0 top-0 bg-black/60"
              style={{ height: spotlight.top }}
            />
            <View
              className="absolute left-0 bg-black/60"
              style={{
                top: spotlight.top,
                width: spotlight.left,
                height: spotlight.height,
              }}
            />
            <View
              className="absolute right-0 bg-black/60"
              style={{
                top: spotlight.top,
                left: spotlight.left + spotlight.width,
                height: spotlight.height,
              }}
            />
            <View
              className="absolute bottom-0 left-0 right-0 bg-black/60"
              style={{ top: spotlight.top + spotlight.height }}
            />
          </>
        ) : (
          <View className="absolute inset-0 bg-black/60" />
        )}
        <Pressable
          accessibilityRole="button"
          onPress={onEnd}
          hitSlop={8}
          className="absolute left-3 min-h-11 justify-center rounded-full bg-black px-5 active:opacity-70"
          style={{ top: insets.top + 8 }}
        >
          <Text className="text-sm font-semibold text-white">Skip tour</Text>
        </Pressable>
        {screen ? (
          <View
            accessibilityLiveRegion="polite"
            className="absolute left-4 gap-3 rounded-3xl bg-card p-4"
            style={
              step === 1
                ? { top: controls.top + 48, right: 80 }
                : {
                    bottom:
                      screen.height - (step === 0 && trayTop !== null ? trayTop : tabBarTop) + 12,
                    right: 16,
                  }
            }
          >
            <Text accessibilityRole="header" className="text-foreground text-base font-bold">
              {["Your people", "Map controls", "Pause any time"][step]}
            </Text>
            {step === 0 ? (
              <Text className="text-secondary text-sm">
                Everyone who shares with you appears here, with how recent their location is. Tap
                someone to open their card.
              </Text>
            ) : step === 1 ? (
              <View className="gap-3">
                {[
                  {
                    icon: LayersIcon,
                    text: "Show or hide map names and symbols",
                  },
                  ...(hasTimeline
                    ? [
                        {
                          icon: HistoryIcon,
                          text: "Timeline: play back where people have been",
                        },
                      ]
                    : []),
                  { icon: ScanIcon, text: "Show everyone at once" },
                  {
                    icon: LocateFixedIcon,
                    text: "Go to your current location",
                  },
                ].map(({ icon, text }) => (
                  <View key={text} className="flex-row items-center gap-3">
                    <Icon as={icon} size={20} className="text-primary-text" />
                    <Text className="text-secondary flex-1 text-sm">{text}</Text>
                  </View>
                ))}
              </View>
            ) : (
              <Text className="text-secondary text-sm">
                Account is where you pause sharing, see who can see you and replay this tour.
              </Text>
            )}
            <View className="flex-row items-center gap-2">
              <Text className="text-tertiary flex-1 text-xs">{step + 1} of 3</Text>
              {step > 0 ? (
                <Button size="sm" variant="ghost" onPress={() => setStep(step === 2 ? 1 : 0)}>
                  <Text>Back</Text>
                </Button>
              ) : null}
              <Button
                size="sm"
                onPress={() => (step === 2 ? onEnd() : setStep(step === 0 ? 1 : 2))}
              >
                <Text>{step === 2 ? "Done" : "Next"}</Text>
              </Button>
            </View>
          </View>
        ) : null}
      </View>
    </Portal>
  );
};
