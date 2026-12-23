import { useRef } from "react";
import type { BoardBlock } from "../boardBlocks.ts";
import type { BoardWindow } from "../boardWindow.ts";

export const BoardOverview = ({
  day,
  rows,
  time,
  view,
}: {
  day: { end: number; start: number };
  rows: readonly { blocks: readonly BoardBlock[]; color: string; userId: string }[];
  time: number;
  view: BoardWindow;
}) => {
  const grabbedRef = useRef<number | null>(null);
  const length = day.end - day.start;
  const span = view.window.end - view.window.start;
  const percent = (from: number, to: number) => `${((to - from) / length) * 100}%`;

  const timeAt = (event: React.PointerEvent) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return day.start + ((event.clientX - rect.left) / rect.width) * length;
  };

  const onPointerDown = (event: React.PointerEvent) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const at = timeAt(event);
    const inFrame = at >= view.window.start && at <= view.window.end;
    grabbedRef.current = inFrame ? at - view.window.start : span / 2;
    if (!inFrame) view.panTo(at - span / 2);
  };

  const onPointerMove = (event: React.PointerEvent) => {
    if (grabbedRef.current !== null) view.panTo(timeAt(event) - grabbedRef.current);
  };

  const endDrag = () => {
    grabbedRef.current = null;
  };

  return (
    <div className="pr-(--end) pb-2.5 pl-(--lead)">
      <div
        aria-hidden="true"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        className="relative cursor-grab touch-none py-2 active:cursor-grabbing"
      >
        <div className="flex flex-col gap-0.5">
          {rows.map((row) => (
            <div
              key={row.userId}
              className={`relative overflow-hidden rounded-xs bg-container ${rows.length > 5 ? "h-0.5" : "h-1"}`}
            >
              {row.blocks.map((block) =>
                block.kind === "moving" || block.kind === "flight" || block.kind === "stay" ? (
                  <i
                    key={`${block.kind}:${block.start}`}
                    className={`absolute inset-y-0 min-w-px ${block.kind === "stay" ? "opacity-[0.32]" : ""}`}
                    style={{
                      backgroundColor: row.color,
                      left: percent(day.start, block.start),
                      width: percent(block.start, block.end),
                    }}
                  />
                ) : null,
              )}
            </div>
          ))}
        </div>
        <span
          className="absolute inset-y-1 -ml-px w-0.5 bg-foreground"
          style={{ left: percent(day.start, time) }}
        />
        <span
          className="absolute inset-y-0.5 min-w-3 rounded-md border-2 border-foreground"
          style={{ left: percent(day.start, view.window.start), width: percent(0, span) }}
        />
      </div>
    </div>
  );
};
