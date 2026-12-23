import { CheckIcon } from "lucide-react-native";
import type { ComponentProps } from "react";
import { ScrollView, useWindowDimensions, View } from "react-native";
import { getGroupColor } from "../../lib/groupColor.ts";
import { BottomSheet } from "../ui/BottomSheet.tsx";
import { Button } from "../ui/Button.tsx";
import { Icon } from "../ui/Icon.tsx";
import { ListRow, ListSection } from "../ui/List.tsx";
import { Text } from "../ui/Text.tsx";
import { TimelinePeopleList } from "./TimelinePeopleList.tsx";

export const TimelinePeopleSheet = ({
  groupId,
  groups,
  onClose,
  onPick,
  onSwitchGroup,
  people,
  selectedId,
  timeLabel,
  visible,
}: Pick<ComponentProps<typeof TimelinePeopleList>, "onPick" | "people" | "selectedId"> & {
  groupId: string;
  groups: ReadonlyArray<{ id: string; name: string }>;
  onClose: () => void;
  onSwitchGroup: (groupId: string) => void;
  timeLabel: string | null;
  visible: boolean;
}) => {
  const { height } = useWindowDimensions();
  return (
    <BottomSheet scrolls visible={visible} onClose={onClose}>
      <View className="flex-row items-center justify-between gap-3">
        <View className="flex-1 gap-1">
          <Text accessibilityRole="header" className="text-xl font-semibold text-foreground">
            Who to show
          </Text>
          {timeLabel ? (
            <Text className="text-sm text-secondary">Where each person was at {timeLabel}</Text>
          ) : null}
        </View>
        <Button size="sm" variant="ghost" onPress={onClose}>
          <Text>Close</Text>
        </Button>
      </View>
      <ScrollView
        nestedScrollEnabled
        style={{ maxHeight: height * 0.6 }}
        contentContainerClassName="gap-4"
      >
        <TimelinePeopleList
          everyone
          people={people}
          selectedId={selectedId}
          onPick={(userId) => {
            onClose();
            onPick(userId);
          }}
        />
        {groups.length > 1 ? (
          <ListSection title="Group">
            {groups.map((group) => (
              <ListRow
                key={group.id}
                title={group.name}
                leading={
                  <View className="size-8 items-center justify-center">
                    <View
                      className="size-3 rounded-full"
                      style={{ backgroundColor: getGroupColor(group.id) }}
                    />
                  </View>
                }
                trailing={
                  group.id === groupId ? (
                    <Icon as={CheckIcon} size={20} className="text-primary-text" />
                  ) : undefined
                }
                accessibilityState={{ checked: group.id === groupId }}
                onPress={() => {
                  onClose();
                  if (group.id !== groupId) onSwitchGroup(group.id);
                }}
              />
            ))}
          </ListSection>
        ) : null}
      </ScrollView>
    </BottomSheet>
  );
};
