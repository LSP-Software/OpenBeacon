export type SetupChecklistItem = {
  id: "notifications" | "group" | "invite" | "place" | "recovery";
  done: boolean;
};

export const findManagedGroup = <
  Group extends {
    members: readonly { userId: string; role: "OWNER" | "ADMIN" | "MEMBER" }[];
  },
>(
  groups: readonly Group[] | undefined,
  userId: string,
) =>
  groups?.find((group) =>
    group.members.some((member) => member.userId === userId && member.role !== "MEMBER"),
  );

export const setupChecklist = ({
  groups,
  hasPlace,
  hasRecoveryPhrase,
  notificationsEnabled,
  userId,
}: {
  groups:
    | readonly {
        members: readonly {
          userId: string;
          role: "OWNER" | "ADMIN" | "MEMBER";
        }[];
      }[]
    | undefined;
  hasPlace: boolean | undefined;
  hasRecoveryPhrase: boolean | undefined;
  notificationsEnabled: boolean | null;
  userId: string;
}): SetupChecklistItem[] | null => {
  if (
    !groups ||
    hasPlace === undefined ||
    hasRecoveryPhrase === undefined ||
    notificationsEnabled === null
  ) {
    return null;
  }
  const managedGroup = findManagedGroup(groups, userId);
  return [
    ...(notificationsEnabled ? [] : [{ id: "notifications" as const, done: false }]),
    ...(groups.length === 0
      ? [{ id: "group" as const, done: false }]
      : managedGroup
        ? [
            {
              id: "invite" as const,
              done: managedGroup.members.some((member) => member.userId !== userId),
            },
            { id: "place" as const, done: hasPlace },
          ]
        : []),
    { id: "recovery", done: hasRecoveryPhrase },
  ];
};
