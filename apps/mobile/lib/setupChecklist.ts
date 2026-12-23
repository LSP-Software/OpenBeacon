export type SetupChecklistItem = {
  id: "notifications" | "group" | "invite" | "place" | "recovery";
  done: boolean;
};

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
  const managesGroup = groups.some((group) =>
    group.members.some((member) => member.userId === userId && member.role !== "MEMBER"),
  );
  const hasCompany = groups.some((group) =>
    group.members.some((member) => member.userId !== userId),
  );
  return [
    ...(notificationsEnabled ? [] : [{ id: "notifications" as const, done: false }]),
    ...(groups.length === 0
      ? [{ id: "group" as const, done: false }]
      : managesGroup
        ? [
            { id: "invite" as const, done: hasCompany },
            { id: "place" as const, done: hasPlace },
          ]
        : []),
    { id: "recovery", done: hasRecoveryPhrase },
  ];
};
