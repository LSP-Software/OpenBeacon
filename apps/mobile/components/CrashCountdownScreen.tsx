import { useEffect, useState } from "react";
import { Modal, Pressable, ScrollView, StatusBar, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useUses24HourClock } from "../hooks/useUses24HourClock.ts";
import {
  answerCrashCountdown,
  crashCountdownView,
  hideCrashCountdown,
  useCrashCountdown,
} from "../lib/crashCountdown.ts";
import { formatTimelineClock } from "@openbeacon/client-core/timelineClock.ts";
import { thisDeviceNoun } from "../lib/thisDeviceNoun.ts";
import { cn } from "../lib/cn.ts";
import { Text } from "./ui/Text.tsx";

export const CrashCountdownScreen = () => {
  const { state, hidden } = useCrashCountdown();
  const [now, setNow] = useState(Date.now);
  const [failed, setFailed] = useState(false);
  const [appliedLightIcons, setAppliedLightIcons] = useState<boolean | null>(null);
  const uses24HourClock = useUses24HourClock();
  const visible = Boolean(state) && !hidden;
  const lightIcons = state ? crashCountdownView(state, now).screen !== "testFinished" : true;

  useEffect(() => {
    if (!visible) {
      setAppliedLightIcons(null);
      return;
    }
    const entry = StatusBar.pushStackEntry({
      barStyle: lightIcons ? "light-content" : "dark-content",
      animated: false,
    });
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => setAppliedLightIcons(lightIcons));
    });
    return () => {
      cancelAnimationFrame(frame);
      StatusBar.popStackEntry(entry);
    };
  }, [visible, lightIcons]);

  useEffect(() => {
    setNow(Date.now());
    if (state?.phase !== "counting") return;
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [state]);

  if (!state) return null;

  const view = crashCountdownView(state, now);
  const noun = thisDeviceNoun();
  const time = (at: number) => formatTimelineClock(at, uses24HourClock);
  const groups = capitalise(state.groups);
  const callLabel = `Call ${state.emergencyNumber}`;
  const answer = async (choice: Parameters<typeof answerCrashCountdown>[0]) => {
    setFailed(!(await answerCrashCountdown(choice)));
  };
  const mayHelp = (
    <Text className="mt-5 text-base leading-6 text-[#231A1B]">
      {`Crash alerts may help, but they can miss a crash or go off when nothing happened. OpenBeacon never contacts emergency services. It doesn’t replace calling ${state.emergencyNumber}.`}
    </Text>
  );
  const failure = failed ? (
    <Text accessibilityLiveRegion="polite" className="mt-3 text-base text-[#B3261E]">
      Couldn’t reach the countdown. Try again.
    </Text>
  ) : null;

  return (
    <Modal
      key={String(lightIcons)}
      visible={!hidden && appliedLightIcons === lightIcons}
      animationType="none"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={() => {
        if (view.screen === "sent" || view.screen === "waiting") hideCrashCountdown();
        if (view.screen === "testFinished") void answer("close");
      }}
    >
      <SafeAreaView edges={["bottom"]} className="flex-1 bg-[#FCF7F7]">
        <ScrollView className="flex-1 bg-[#FCF7F7]" contentContainerClassName="flex-grow">
          {view.screen === "counting" ? (
            <>
              {state.test ? (
                <SafeAreaView edges={["top"]} className="bg-[#4B5961]">
                  <Text className="px-4 py-2.5 text-center text-sm font-bold text-white">
                    Test: nobody will be alerted
                  </Text>
                </SafeAreaView>
              ) : null}
              <Header top={!state.test} title="Possible crash">
                <Text
                  className="text-[112px] font-bold leading-[120px] text-[#EDE7E7]"
                  style={{ fontVariant: ["tabular-nums"] }}
                  accessibilityLabel={`${view.secondsLeft} seconds left`}
                >
                  {view.secondsLeft}
                </Text>
                <Text className="text-lg text-white">
                  {state.test
                    ? `This is a test. In a real crash, ${state.groups} would get a Crash alert when the timer ends.`
                    : `seconds until ${state.groups} ${state.groupCount === 1 ? "gets" : "get"} a Crash alert`}
                </Text>
              </Header>
              <Sheet>
                <Text className="pb-2.5 pl-1 text-[15px] font-bold text-[#231A1B]">{`${groups} will see`}</Text>
                <Card
                  rows={[
                    ["Time", time(state.crashAt)],
                    ["Where", state.place ?? "Where you are"],
                    ["Speed before", state.speedBefore ?? "How fast you were going"],
                  ]}
                />
                <ChoiceButton
                  title="I’m OK"
                  tone="green"
                  large
                  className="mt-5"
                  onPress={() => void answer("imOk")}
                />
                {failure}
                <View className="mt-3 flex-row gap-3">
                  <ChoiceButton
                    title="Send now"
                    tone="tonal"
                    className="flex-1"
                    onPress={() => void answer("sendNow")}
                  />
                  {state.test ? null : (
                    <ChoiceButton
                      title={callLabel}
                      tone="tonal"
                      className="flex-1"
                      onPress={() => void answer("call")}
                    />
                  )}
                </View>
                {state.test ? null : (
                  <ChoiceButton
                    title="Text someone"
                    tone="outlined"
                    className="mt-3"
                    onPress={() => void answer("text")}
                  />
                )}
                {mayHelp}
              </Sheet>
            </>
          ) : null}
          {view.screen === "waiting" ? (
            <>
              <Header top title="Not sent yet">
                <Text className="text-lg text-white">{`It sends as soon as this ${noun} connects.`}</Text>
              </Header>
              <Sheet>
                <Text className="pb-2.5 pl-1 text-[15px] font-bold text-[#231A1B]">Waiting</Text>
                <Card
                  rows={[
                    ...state.alertGroups.map((group): [string, string] => [
                      group,
                      "Waiting for signal",
                    ]),
                    ["Gives up at", time(state.crashAt + 2 * 60 * 60_000)],
                  ]}
                />
                <ChoiceButton
                  title={callLabel}
                  tone="red"
                  large
                  className="mt-5"
                  onPress={() => void answer("call")}
                />
                <Text className="mt-1.5 text-center text-sm text-[#231A1B]">
                  Emergency calls can work without signal
                </Text>
                {failure}
                <View className="mt-3 flex-row gap-3">
                  <ChoiceButton
                    title="I’m OK"
                    tone="tonal"
                    className="flex-1"
                    onPress={() => void answer("imOk")}
                  />
                  <ChoiceButton
                    title="Text someone"
                    tone="tonal"
                    className="flex-1"
                    onPress={() => void answer("text")}
                  />
                </View>
                {mayHelp}
              </Sheet>
            </>
          ) : null}
          {view.screen === "sent" ? (
            <>
              <Header top title="Crash alert sent">
                {state.sharingUntil !== null && state.sharingUntil > now ? (
                  <Text className="text-lg text-white">
                    {`Sharing your location every 10 seconds until ${time(state.sharingUntil)}`}
                  </Text>
                ) : null}
              </Header>
              <Sheet>
                <Text className="pb-2.5 pl-1 text-[15px] font-bold text-[#231A1B]">Sent</Text>
                <Card
                  rows={(state.deliveries ?? []).map(({ group, sentAt }): [string, string] => [
                    group,
                    sentAt === null ? "Waiting for signal" : time(sentAt),
                  ])}
                />
                <ChoiceButton
                  title="I’m OK, tell them"
                  tone="green"
                  large
                  className="mt-5"
                  onPress={() => void answer("imOk")}
                />
                <Text className="mt-1.5 text-center text-sm text-[#231A1B]">
                  {`${groups} will see that you’re OK`}
                </Text>
                {failure}
                <View className="mt-3 flex-row gap-3">
                  <ChoiceButton
                    title={callLabel}
                    tone="tonal"
                    className="flex-1"
                    onPress={() => void answer("call")}
                  />
                  <ChoiceButton
                    title="Text someone"
                    tone="tonal"
                    className="flex-1"
                    onPress={() => void answer("text")}
                  />
                </View>
                {mayHelp}
              </Sheet>
            </>
          ) : null}
          {view.screen === "testFinished" ? (
            <SafeAreaView edges={["top"]} className="flex-1 items-center px-6 pt-24">
              <View className="h-[72px] w-[72px] items-center justify-center rounded-full bg-[#E3EFE6]">
                <Text className="text-4xl font-bold text-[#1E6B3A]">✓</Text>
              </View>
              <Text
                accessibilityRole="header"
                className="mt-4 text-center text-2xl font-bold text-[#231A1B]"
              >
                Test finished
              </Text>
              <Text className="mt-3 text-center text-base leading-6 text-[#231A1B]">
                {`In a real crash, ${state.groups} would have got a Crash alert now, and this ${noun} would share its location every 10 seconds for 15 minutes. Nobody was alerted.`}
              </Text>
              {failure}
              <ChoiceButton
                title="Done"
                tone="green"
                className="mt-6 self-stretch"
                onPress={() => void answer("close")}
              />
            </SafeAreaView>
          ) : null}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
};

const Header = ({
  top,
  title,
  children,
}: {
  top: boolean;
  title: string;
  children: React.ReactNode;
}) => {
  const content = (
    <View className="px-6 pb-10 pt-5">
      <Text className="text-base text-[#F2B8B5]">OpenBeacon</Text>
      <Text accessibilityRole="header" className="pb-2 pt-3 text-3xl font-bold text-white">
        {title}
      </Text>
      {children}
    </View>
  );
  return top ? (
    <SafeAreaView edges={["top"]} className="bg-[#2A0A0C]">
      {content}
    </SafeAreaView>
  ) : (
    <View className="bg-[#2A0A0C]">{content}</View>
  );
};

const Sheet = ({ children }: { children: React.ReactNode }) => (
  <View className="-mt-6 flex-1 rounded-t-[28px] bg-[#FCF7F7] px-5 pb-6 pt-5">{children}</View>
);

const Card = ({ rows }: { rows: [string, string][] }) => (
  <View className="rounded-2xl bg-white px-4 py-1">
    {rows.map(([name, value], index) => (
      <View
        key={`${name}:${value}`}
        className={cn(
          "flex-row items-center gap-3 py-3.5",
          index > 0 && "border-t border-[#EDE3E3]",
        )}
      >
        <Text className="flex-1 text-[17px] text-[#231A1B]">{name}</Text>
        <Text className="shrink text-right text-[15px] text-[#5D4F50]">{value}</Text>
      </View>
    ))}
  </View>
);

const ChoiceButton = ({
  title,
  tone,
  large = false,
  className,
  onPress,
}: {
  title: string;
  tone: "green" | "red" | "tonal" | "outlined";
  large?: boolean;
  className?: string;
  onPress: () => void;
}) => (
  <Pressable
    accessibilityRole="button"
    onPress={onPress}
    className={cn(
      "items-center justify-center rounded-full px-4 active:opacity-80",
      large ? "min-h-[72px]" : "min-h-[56px]",
      {
        green: "bg-[#1E6B3A]",
        red: "bg-[#B3261E]",
        tonal: "bg-[#F1E4E3]",
        outlined: "border border-[#5D4F50] bg-[#FCF7F7]",
      }[tone],
      className,
    )}
  >
    <Text
      className={cn(
        "text-center font-bold",
        large ? "text-2xl" : "text-[17px]",
        tone === "green" || tone === "red" ? "text-white" : "text-[#231A1B]",
      )}
    >
      {title}
    </Text>
  </Pressable>
);

const capitalise = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);
