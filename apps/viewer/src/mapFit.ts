export const fitPadding = ({
  bottomInset,
  height,
  right,
  width,
}: {
  bottomInset: number;
  height: number;
  right: number;
  width: number;
}) => {
  const top = Math.min(96, height / 4);
  return {
    top,
    bottom: Math.max(0, Math.min(bottomInset + 72, height - top - 88)),
    left: Math.min(64, width / 6),
    right: Math.min(right, width / 3),
  };
};
