export const GROUP_COLOR_PALETTE = [
  "#FF1464",
  "#E85D4C",
  "#2A9D8F",
  "#457B9D",
  "#E9C46A",
  "#9B5DE5",
  "#00BBF9",
  "#F15BB5",
  "#00F5D4",
] as const;

export type GroupColor = (typeof GROUP_COLOR_PALETTE)[number];

export const GROUP_COLOR_NAMES: Record<GroupColor, string> = {
  "#FF1464": "Pink",
  "#E85D4C": "Coral",
  "#2A9D8F": "Teal",
  "#457B9D": "Steel blue",
  "#E9C46A": "Yellow",
  "#9B5DE5": "Purple",
  "#00BBF9": "Sky blue",
  "#F15BB5": "Rose",
  "#00F5D4": "Aqua",
};

export const isGroupColor = (value: string | undefined): value is GroupColor => {
  return GROUP_COLOR_PALETTE.some((color) => color === value);
};
