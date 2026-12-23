import type { ReactNode } from "react";
import { useWindowDimensions, View } from "react-native";
import { BottomSheet } from "../ui/BottomSheet.tsx";
import { Button } from "../ui/Button.tsx";
import { SegmentedControl } from "../ui/SegmentedControl.tsx";
import { Text } from "../ui/Text.tsx";

export type TimelineDetailsTab = "day" | "drives" | "week";

export const TimelineDetailsSheet = ({
  children,
  onClose,
  onTab,
  tab,
  title,
  visible,
}: {
  children: ReactNode;
  onClose: () => void;
  onTab: (tab: TimelineDetailsTab) => void;
  tab: TimelineDetailsTab;
  title: string;
  visible: boolean;
}) => {
  const { height } = useWindowDimensions();
  return (
    <BottomSheet scrolls visible={visible} onClose={onClose}>
      <View className="flex-row items-center justify-between gap-3">
        <Text
          accessibilityRole="header"
          className="flex-1 text-xl font-semibold text-foreground"
          numberOfLines={2}
        >
          {title}
        </Text>
        <Button size="sm" variant="ghost" onPress={onClose}>
          <Text>Close</Text>
        </Button>
      </View>
      <SegmentedControl
        accessibilityLabel="Timeline details"
        options={[
          { label: "Day", value: "day" as const },
          { label: "Drives", value: "drives" as const },
          { label: "Week", value: "week" as const },
        ]}
        selected={tab}
        onChange={onTab}
      />
      <View className="-mx-5" style={{ height: Math.min(height * 0.58, 560) }}>
        {children}
      </View>
    </BottomSheet>
  );
};
