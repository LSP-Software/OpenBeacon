import type { HistoryShare } from "@openbeacon/shared";

export const historyStepAction = ({
  picked,
  saved,
}: {
  picked: HistoryShare | null;
  saved: HistoryShare | null;
}): "wait" | "advance" | "save" => {
  if (saved === null) return "wait";
  if (picked === null || picked === saved) return "advance";
  return "save";
};
