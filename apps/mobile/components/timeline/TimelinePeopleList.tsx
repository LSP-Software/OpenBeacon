import { CheckIcon, UsersIcon } from "lucide-react-native";
import { View } from "react-native";
import { Icon } from "../ui/Icon.tsx";
import { ListRow, ListSection } from "../ui/List.tsx";
import { TimelineAvatar } from "./TimelineAvatar.tsx";

export const TimelinePeopleList = ({
  everyone = false,
  onPick,
  people,
  selectedId,
}: {
  everyone?: boolean;
  onPick: (userId: string | null) => void;
  people: ReadonlyArray<{
    color: string;
    detail: string | undefined;
    image: string | null;
    initials: string;
    name: string;
    userId: string;
  }>;
  selectedId: string | null;
}) => {
  const check = <Icon as={CheckIcon} size={20} className="text-primary-text" />;
  return (
    <ListSection>
      {everyone ? (
        <ListRow
          title="Everyone"
          leading={
            <View className="size-8 items-center justify-center">
              <Icon as={UsersIcon} size={22} className="text-foreground" />
            </View>
          }
          trailing={selectedId === null ? check : undefined}
          accessibilityState={{ checked: selectedId === null }}
          onPress={() => onPick(null)}
        />
      ) : null}
      {people.map((person) => (
        <ListRow
          key={person.userId}
          title={person.name}
          subtitle={person.detail}
          leading={<TimelineAvatar person={person} size={32} />}
          trailing={selectedId === person.userId ? check : undefined}
          accessibilityState={{ checked: selectedId === person.userId }}
          onPress={() => onPick(person.userId)}
        />
      ))}
    </ListSection>
  );
};
