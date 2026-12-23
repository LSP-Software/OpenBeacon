export const whoCanSeeYou = ({
  groups,
  hasPendingInvite,
  locationReady,
  noun,
  userId,
}: {
  groups: readonly { name: string; members: readonly { userId: string }[] }[];
  hasPendingInvite: boolean;
  locationReady: boolean;
  noun: string;
  userId: string;
}) => {
  if (groups.length === 0) {
    return hasPendingInvite
      ? "Nobody yet. Next, you’ll check your invite before you join."
      : "Nobody. You’re not in a group yet.";
  }
  const [onlyGroup] = groups;
  const groupName = groups.length === 1 && onlyGroup ? onlyGroup.name : "your groups";
  const people = new Set(groups.flatMap((group) => group.members.map((member) => member.userId)));
  people.delete(userId);
  if (people.size === 0) return `Nobody yet. People will see you once they join ${groupName}.`;
  if (!locationReady) {
    return `This ${noun} isn’t sharing yet. Turn on location so ${groupName} can see you.`;
  }
  return `${people.size} ${people.size === 1 ? "person" : "people"} in ${groupName}, while this ${noun} is sharing.`;
};
