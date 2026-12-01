import { useEffect, useRef } from "react";

const closers: { current: () => void }[] = [];

const closeTopmost = (event: KeyboardEvent) => {
  if (event.key !== "Escape" || event.defaultPrevented) return;
  const topmost = closers.at(-1);
  if (!topmost) return;
  event.preventDefault();
  topmost.current();
};

export const useEscape = (open: boolean, close: () => void) => {
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    if (!open) return;
    const closer = { current: () => closeRef.current() };
    if (closers.length === 0) addEventListener("keydown", closeTopmost, true);
    closers.push(closer);
    return () => {
      closers.splice(closers.indexOf(closer), 1);
      if (closers.length === 0) removeEventListener("keydown", closeTopmost, true);
    };
  }, [open]);
};
