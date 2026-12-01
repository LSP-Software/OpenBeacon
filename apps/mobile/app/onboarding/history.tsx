import { historyShareAmount, historyShareLabel } from "@openbeacon/client-core/historyShare.ts";
import { type HistoryShare, historyShareHours } from "@openbeacon/shared";
import { useState } from "react";
import { ActivityIndicator, Platform, View } from "react-native";
import { HistoryShareChoices } from "../../components/HistoryShareChoices.tsx";
import {
  OnboardingNote,
  OnboardingScreen,
  useAdvanceOnboardingOnce,
} from "../../components/onboarding/OnboardingScreen.tsx";
import { Text } from "../../components/ui/Text.tsx";
import { useHistoryShare } from "../../hooks/useHistoryShare.ts";
import { cn } from "../../lib/cn.ts";
import { historyStepAction } from "../../lib/historyStepAction.ts";

const barHeights = Array.from(
  { length: 56 },
  (_, index) => 50 + Math.round(35 * Math.sin(index * 1.9)),
);

const HistoryReach = ({ share }: { share: HistoryShare }) => {
  const lit = (historyShareHours[share] ?? 14 * 24) / 6;
  const amount = historyShareAmount(share);
  return (
    <View
      className="rounded-3xl bg-card p-4"
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
    >
      <Text className="text-foreground mb-3 text-xl font-medium">
        {share === "LAST_LOCATION"
          ? historyShareLabel(share)
          : `${amount.charAt(0).toUpperCase()}${amount.slice(1)}`}
      </Text>
      <View className="h-16 flex-row items-end gap-px">
        {barHeights.map((height, index) => (
          <View
            // biome-ignore lint/suspicious/noArrayIndexKey: bars are positional and never reorder
            key={index}
            className={cn(
              "flex-1 rounded-sm",
              index >= barHeights.length - lit ? "bg-foreground" : "bg-muted/40",
            )}
            style={{ height: `${height}%` }}
          />
        ))}
      </View>
      <View className="mt-2 flex-row flex-wrap justify-between gap-x-3">
        <Text className="text-tertiary text-xs">14 days ago</Text>
        <Text className="text-tertiary text-xs">Now</Text>
      </View>
    </View>
  );
};

const HistoryStepScreen = () => {
  const advance = useAdvanceOnboardingOnce();
  const { change, query, saving, setting } = useHistoryShare();
  const [picked, setPicked] = useState<HistoryShare | null>(null);
  const loading = query.isPending && query.fetchStatus === "fetching";
  const share = setting ? (picked ?? setting.account) : null;

  const save = async () => {
    const action = historyStepAction({ picked, saved: setting?.account ?? null });
    if (action === "wait") return;
    if (action === "advance") {
      advance("history");
      return;
    }
    if (picked && (await change({ account: picked }))) advance("history");
  };

  return (
    <OnboardingScreen
      step="history"
      illustration={share ? <HistoryReach share={share} /> : undefined}
      title="Share your history"
      description="Your groups can play back where you’ve been in Timeline, from when they joined. They can always see where you are now while you’re sharing."
      primary={
        share || loading
          ? { label: "Continue", onPress: save, loading: saving, disabled: !share }
          : { label: "Try again", onPress: () => void query.refetch() }
      }
      secondary={
        share || loading ? undefined : { label: "Skip for now", onPress: () => advance("history") }
      }
    >
      {share ? (
        <>
          <HistoryShareChoices
            value={share}
            disabled={saving}
            onChange={(next) => {
              if (next) setPicked(next);
            }}
          />
          <OnboardingNote
            text={
              Platform.OS === "android"
                ? "This also limits how far back your groups can see your drives. It’s the default for all your groups, and you can choose more or less for any group in that group’s settings."
                : "This is the default for all your groups, and you can choose more or less for any group in that group’s settings."
            }
          />
        </>
      ) : loading ? (
        <ActivityIndicator size="large" className="text-primary py-8" />
      ) : (
        <Text className="text-tertiary text-center">
          We couldn’t load your history setting. Check your connection and try again. If you skip
          for now, your groups can see up to 14 days of your history until you change it in Account
          → Location history.
        </Text>
      )}
    </OnboardingScreen>
  );
};

export default HistoryStepScreen;
